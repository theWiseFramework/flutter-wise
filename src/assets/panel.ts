import * as fs from "node:fs/promises";
import * as path from "node:path";
import * as vscode from "vscode";
import { detectFramework, findFlutterRoots } from "../launch/project";
import { addAssetEntries } from "../pubspec/edit";
import { createNonce } from "../sidebar/shared/webview";
import {
  extensionOf,
  folderEntry,
  isDeclared,
  isLottie,
  kindOf,
  readPubspec,
  snippetsFor,
  variantOf,
  type AssetKind,
  type PubspecFlutter,
} from "./catalog";
import { getAssetsHtml } from "./html";

export const CMD_ASSETS_OPEN = "flutterWise.assets.open";

const MAX_FILES = 4000;
const TEXT_PREVIEW = new Set(["data", "shader"]);
/** Build output and tool folders: never assets, and often huge. */
const SKIP = new Set(["build", "node_modules", "Pods", "DerivedData"]);

type PageMessage =
  | { type: "ready" | "refresh" }
  | { type: "reveal" | "open" | "trash"; path: string }
  | { type: "copy"; text: string }
  | { type: "openRef"; file: string; line: number }
  | { type: "declare"; entries: string[] };

type Ref = { file: string; line: number; text: string };

type AssetItem = {
  path: string;
  folder: string;
  name: string;
  ext: string;
  kind: AssetKind;
  size: number;
  modified: number;
  uri: string;
  variants: { scale: number; path: string; uri: string; size: number }[];
  declared: boolean;
  usage: "used" | "name" | "unused";
  refs: Ref[];
  snippets: { label: string; code: string }[];
  font?: { family?: string; weight?: number; style?: string };
  lottie?: { fps: number; frames: number; width: number; height: number; layers: number; dotLottie?: boolean };
  preview?: string;
};

async function projectRootOf(start: string): Promise<string | undefined> {
  let dir = start;
  for (let i = 0; i < 8; i++) {
    if (await fs.stat(path.join(dir, "pubspec.yaml")).catch(() => undefined)) {
      return dir;
    }
    const parent = path.dirname(dir);
    if (parent === dir) {
      return undefined;
    }
    dir = parent;
  }
  return undefined;
}

async function walk(dir: string, out: string[]): Promise<void> {
  if (out.length >= MAX_FILES) {
    return;
  }
  for (const entry of await fs.readdir(dir, { withFileTypes: true }).catch(() => [])) {
    if (entry.name.startsWith(".") || SKIP.has(entry.name)) {
      continue;
    }
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      await walk(full, out);
    } else if (entry.isFile()) {
      out.push(full);
    }
  }
}

const toPosix = (p: string) => p.split(path.sep).join("/");

function lineOf(text: string, index: number): number {
  let line = 0;
  for (let i = 0; i < index; i++) {
    if (text.charCodeAt(i) === 10) {
      line++;
    }
  }
  return line;
}

/** One project folder's assets, shown as a gallery. One page per folder. */
class AssetsPanel implements vscode.Disposable {
  private readonly disposables: vscode.Disposable[] = [];
  private scanTimer?: ReturnType<typeof setTimeout>;
  private scanning?: Promise<void>;

  constructor(
    extensionUri: vscode.Uri,
    private readonly root: string,
    private readonly folder: string,
    private readonly panel: vscode.WebviewPanel,
    onDispose: () => void,
  ) {
    const media = vscode.Uri.joinPath(extensionUri, "media");
    const vendor = vscode.Uri.joinPath(extensionUri, "dist", "vendor");
    panel.webview.options = {
      enableScripts: true,
      localResourceRoots: [media, vendor, vscode.Uri.file(folder)],
    };
    panel.iconPath = vscode.Uri.joinPath(extensionUri, "assets", "product", "logo.png");
    const uri = (root: vscode.Uri, file: string) => panel.webview.asWebviewUri(vscode.Uri.joinPath(root, file)).toString();
    panel.webview.html = getAssetsHtml({
      nonce: createNonce(),
      cspSource: panel.webview.cspSource,
      styleUri: uri(media, "assets.css"),
      scriptUri: uri(media, "assets.js"),
      lottieUri: uri(vendor, "lottie_light.min.js"),
    });

    const watcher = vscode.workspace.createFileSystemWatcher(new vscode.RelativePattern(vscode.Uri.file(folder), "**/*"));
    const pubspec = vscode.workspace.createFileSystemWatcher(new vscode.RelativePattern(vscode.Uri.file(root), "pubspec.yaml"));
    const later = () => this.scheduleScan();
    this.disposables.push(
      watcher,
      pubspec,
      watcher.onDidCreate(later),
      watcher.onDidDelete(later),
      watcher.onDidChange(later),
      pubspec.onDidChange(later),
      panel.webview.onDidReceiveMessage((message: PageMessage) =>
        this.onMessage(message).catch((error) =>
          vscode.window.showErrorMessage(error instanceof Error ? error.message : String(error)),
        ),
      ),
      panel.onDidDispose(() => {
        this.dispose();
        onDispose();
      }),
    );
  }

  reveal(): void {
    this.panel.reveal();
  }

  dispose(): void {
    clearTimeout(this.scanTimer);
    for (const disposable of this.disposables) {
      disposable.dispose();
    }
  }

  private scheduleScan(): void {
    clearTimeout(this.scanTimer);
    this.scanTimer = setTimeout(() => void this.scan(), 600);
  }

  private abs(rel: string): string {
    return path.join(this.root, ...rel.split("/"));
  }

  private async onMessage(message: PageMessage): Promise<void> {
    switch (message.type) {
      case "ready":
      case "refresh":
        await this.scan();
        break;
      case "reveal":
        await vscode.commands.executeCommand("revealFileInOS", vscode.Uri.file(this.abs(message.path)));
        break;
      case "open":
        await vscode.commands.executeCommand("vscode.open", vscode.Uri.file(this.abs(message.path)));
        break;
      case "copy":
        await vscode.env.clipboard.writeText(message.text);
        vscode.window.setStatusBarMessage("Copied", 1500);
        break;
      case "openRef": {
        const doc = await vscode.workspace.openTextDocument(vscode.Uri.file(this.abs(message.file)));
        const position = new vscode.Position(message.line, 0);
        await vscode.window.showTextDocument(doc, { selection: new vscode.Range(position, position), preview: true });
        break;
      }
      case "declare":
        await this.declare(message.entries);
        break;
      case "trash": {
        const choice = await vscode.window.showWarningMessage(
          `Move ${path.basename(message.path)} to the trash?`,
          { modal: true },
          "Move to Trash",
        );
        if (choice) {
          await vscode.workspace.fs.delete(vscode.Uri.file(this.abs(message.path)), { useTrash: true });
          await this.scan();
        }
        break;
      }
    }
  }

  private async declare(entries: string[]): Promise<void> {
    const uri = vscode.Uri.file(path.join(this.root, "pubspec.yaml"));
    const doc = await vscode.workspace.openTextDocument(uri);
    const text = doc.getText();
    const next = addAssetEntries(text, entries);
    if (next !== text) {
      const edit = new vscode.WorkspaceEdit();
      edit.replace(uri, new vscode.Range(doc.positionAt(0), doc.positionAt(text.length)), next);
      await vscode.workspace.applyEdit(edit);
      await doc.save();
    }
    vscode.window.showInformationMessage(
      `Added ${entries.length === 1 ? entries[0] : `${entries.length} folders`} to pubspec.yaml. Restart the app (not hot reload) to load ${entries.length === 1 ? "it" : "them"}.`,
    );
    await this.scan();
  }

  private async dartSources(): Promise<{ file: string; text: string }[]> {
    const files: string[] = [];
    await walk(path.join(this.root, "lib"), files);
    const dart = files.filter((f) => f.endsWith(".dart"));
    return Promise.all(
      dart.map(async (file) => ({ file: toPosix(path.relative(this.root, file)), text: await fs.readFile(file, "utf8").catch(() => "") })),
    );
  }

  private findRefs(sources: { file: string; text: string }[], needles: string[]): Ref[] {
    const refs: Ref[] = [];
    for (const { file, text } of sources) {
      for (const needle of needles) {
        let at = text.indexOf(needle);
        while (at !== -1 && refs.length < 12) {
          const line = lineOf(text, at);
          refs.push({ file, line, text: text.split("\n")[line].trim().slice(0, 140) });
          at = text.indexOf(needle, at + needle.length);
        }
      }
    }
    return refs;
  }

  private scan(): Promise<void> {
    this.scanning = (this.scanning ?? Promise.resolve()).then(() => this.doScan());
    return this.scanning;
  }

  private async doScan(): Promise<void> {
    void this.panel.webview.postMessage({ type: "scanning" });
    const pubspecText = await fs.readFile(path.join(this.root, "pubspec.yaml"), "utf8").catch(() => "");
    const pubspec: PubspecFlutter = readPubspec(pubspecText);
    const files: string[] = [];
    await walk(this.folder, files);
    const sources = await this.dartSources();
    const webviewUri = (abs: string) => this.panel.webview.asWebviewUri(vscode.Uri.file(abs)).toString();

    // Group resolution variants under their base image.
    const groups = new Map<string, { scale: number; abs: string; rel: string }[]>();
    for (const abs of files) {
      const rel = toPosix(path.relative(this.root, abs));
      const { base, scale } = variantOf(rel);
      const group = groups.get(base) ?? [];
      group.push({ scale, abs, rel });
      groups.set(base, group);
    }

    const items: AssetItem[] = [];
    for (const [base, group] of groups) {
      group.sort((a, b) => a.scale - b.scale);
      const main = group.find((g) => g.scale === 1) ?? group[0];
      const stat = await fs.stat(main.abs).catch(() => undefined);
      if (!stat) {
        continue;
      }
      let kind = kindOf(base);
      const ext = extensionOf(base);
      const item: AssetItem = {
        path: base,
        folder: base.includes("/") ? base.slice(0, base.lastIndexOf("/")) : "",
        name: base.split("/").pop()!,
        ext,
        kind,
        size: stat.size,
        modified: stat.mtimeMs,
        uri: webviewUri(main.abs),
        variants: [],
        declared: isDeclared(main.rel, pubspec),
        usage: "unused",
        refs: [],
        snippets: [],
      };
      if (group.length > 1 || main.scale !== 1) {
        item.variants = await Promise.all(
          group.map(async (g) => ({
            scale: g.scale,
            path: g.rel,
            uri: webviewUri(g.abs),
            size: (await fs.stat(g.abs).catch(() => undefined))?.size ?? 0,
          })),
        );
      }

      if (ext === "json" && stat.size < 8_000_000) {
        try {
          const json = JSON.parse(await fs.readFile(main.abs, "utf8"));
          if (isLottie(json)) {
            kind = item.kind = "lottie";
            item.lottie = {
              fps: json.fr,
              frames: Math.max(0, (json.op ?? 0) - (json.ip ?? 0)),
              width: json.w ?? 0,
              height: json.h ?? 0,
              layers: json.layers.length,
            };
          }
        } catch {
          // Not JSON after all: a text preview.
        }
      } else if (ext === "lottie") {
        item.lottie = { fps: 0, frames: 0, width: 0, height: 0, layers: 0, dotLottie: true };
      }
      if (TEXT_PREVIEW.has(kind) && stat.size < 2_000_000) {
        item.preview = (await fs.readFile(main.abs, "utf8").catch(() => "")).slice(0, 1200);
      }

      const font = pubspec.fonts.find((f) => f.asset === base);
      if (kind === "font") {
        item.font = { family: font?.family, weight: font?.weight, style: font?.style };
      }

      // Used: the full path appears in code. Name: only the file name does,
      // which covers paths built at runtime ('assets/audio/$name.wav').
      const needles = [base];
      if (base.startsWith("assets/")) {
        needles.push(base.slice("assets/".length));
      }
      if (font?.family) {
        needles.push(`'${font.family}'`, `"${font.family}"`);
      }
      item.refs = this.findRefs(sources, needles);
      if (item.refs.length) {
        item.usage = "used";
      } else {
        const stem = item.name.replace(/\.[^.]+$/, "");
        const nameRefs = stem.length > 2 ? this.findRefs(sources, [`'${stem}`, `"${stem}`, `/${stem}`]) : [];
        if (nameRefs.length) {
          item.usage = "name";
          item.refs = nameRefs;
        }
      }
      item.snippets = snippetsFor(base, kind, pubspec.packages, font?.family);
      items.push(item);
    }

    items.sort((a, b) => a.path.localeCompare(b.path));
    const undeclaredFolders = [
      ...new Set(items.filter((i) => !i.declared && i.kind !== "font").map((i) => folderEntry(i.variants[0]?.path ?? i.path))),
    ];
    void this.panel.webview.postMessage({
      type: "state",
      root: path.basename(this.root),
      folder: toPosix(path.relative(this.root, this.folder)) || ".",
      truncated: files.length >= MAX_FILES,
      items,
      undeclaredFolders,
      fonts: pubspec.fonts,
    });
  }
}

export function registerAssets(context: vscode.ExtensionContext): vscode.Disposable[] {
  const panels = new Map<string, AssetsPanel>();

  const open = async (uri?: vscode.Uri) => {
    let folder: string | undefined;
    let root: string | undefined;
    if (uri) {
      folder = uri.fsPath;
      root = await projectRootOf(folder);
    } else {
      const roots = await findFlutterRoots();
      root = roots[0]?.fsPath;
      if (roots.length > 1) {
        root = (
          await vscode.window.showQuickPick(
            roots.map((r) => ({ label: vscode.workspace.asRelativePath(r, true), root: r.fsPath })),
            { placeHolder: "Which project's assets?" },
          )
        )?.root;
      }
      if (root) {
        const assets = path.join(root, "assets");
        if (!(await fs.stat(assets).catch(() => undefined))) {
          vscode.window.showInformationMessage(
            "This project has no assets/ folder. Right-click the folder that holds your assets and pick Show Assets.",
          );
          return;
        }
        folder = assets;
      }
    }
    if (!folder || !root || !(await detectFramework(vscode.Uri.file(root)))) {
      vscode.window.showInformationMessage("Open a folder inside a Flutter project to see its assets.");
      return;
    }
    const existing = panels.get(folder);
    if (existing) {
      existing.reveal();
      return;
    }
    const panel = vscode.window.createWebviewPanel(
      "flutterWise.assets",
      `Assets · ${path.basename(folder)}`,
      vscode.ViewColumn.Active,
      { enableScripts: true },
    );
    const key = folder;
    panels.set(key, new AssetsPanel(context.extensionUri, root, folder, panel, () => panels.delete(key)));
  };

  return [
    vscode.commands.registerCommand(CMD_ASSETS_OPEN, open),
    { dispose: () => panels.forEach((p) => p.dispose()) },
  ];
}
