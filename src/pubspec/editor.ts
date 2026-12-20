import * as fs from "node:fs/promises";
import * as path from "node:path";
import * as vscode from "vscode";
import { execCmd } from "../core/exec";
import { resolveFlutterPath } from "../core/flutterPath";
import { CMD_ASSETS_OPEN } from "../assets/panel";
import { createNonce } from "../sidebar/shared/webview";
import {
  bumpVersion,
  compareVersions,
  importedPackages,
  isBreaking,
  isVersion,
  moveDependency,
  NO_IMPORT_NEEDED,
  readLock,
  readModel,
  readOutdated,
  setConstraint,
  setSdk,
  setVersion,
  type BumpPart,
  type Outdated,
  type Section,
} from "./model";
import { getPubspecHtml } from "./html";

export const PUBSPEC_VIEW_TYPE = "flutterWise.pubspecEditor";

type PageMessage =
  | { type: "ready" | "checkUpdates" | "openYaml" | "showAssets" }
  | { type: "bump"; part: BumpPart }
  | { type: "setVersion"; version: string }
  | { type: "setSdk"; key: "sdk" | "flutter"; value: string }
  | { type: "setConstraint"; section: Section; name: string; constraint: string }
  | { type: "upgrade"; section: Section; name: string; to: string }
  | { type: "upgradeAll"; major: boolean }
  | { type: "move"; name: string; from: Section; to: Section }
  | { type: "remove"; name: string }
  | { type: "pub"; command: "get" | "upgrade" }
  | { type: "openPubDev"; name: string };

async function dartSources(root: string, folders: string[]): Promise<string[]> {
  const out: string[] = [];
  const walk = async (dir: string) => {
    for (const entry of await fs.readdir(dir, { withFileTypes: true }).catch(() => [])) {
      const full = path.join(dir, entry.name);
      if (entry.isDirectory() && !entry.name.startsWith(".")) {
        await walk(full);
      } else if (entry.isFile() && entry.name.endsWith(".dart")) {
        out.push(await fs.readFile(full, "utf8").catch(() => ""));
      }
    }
  };
  for (const folder of folders) {
    await walk(path.join(root, folder));
  }
  return out;
}

class PubspecProvider implements vscode.CustomTextEditorProvider {
  /** pub outdated results, kept per project while VS Code runs: it takes seconds. */
  readonly outdated = new Map<string, { at: number; packages: Map<string, Outdated> }>();
  readonly output = vscode.window.createOutputChannel("Flutter Wise: pub");

  constructor(private readonly extensionUri: vscode.Uri) {}

  resolveCustomTextEditor(document: vscode.TextDocument, panel: vscode.WebviewPanel): void {
    const session = new PubspecSession(this, this.extensionUri, document, panel);
    panel.onDidDispose(() => session.dispose());
  }
}

class PubspecSession implements vscode.Disposable {
  private readonly root: string;
  private readonly disposables: vscode.Disposable[] = [];
  private refreshTimer?: ReturnType<typeof setTimeout>;
  private checking = false;
  private busy = "";

  constructor(
    private readonly provider: PubspecProvider,
    extensionUri: vscode.Uri,
    private readonly document: vscode.TextDocument,
    private readonly panel: vscode.WebviewPanel,
  ) {
    this.root = path.dirname(document.uri.fsPath);
    const media = vscode.Uri.joinPath(extensionUri, "media");
    panel.webview.options = { enableScripts: true, localResourceRoots: [media] };
    const uri = (file: string) => panel.webview.asWebviewUri(vscode.Uri.joinPath(media, file)).toString();
    panel.webview.html = getPubspecHtml({
      nonce: createNonce(),
      cspSource: panel.webview.cspSource,
      styleUri: uri("pubspec.css"),
      scriptUri: uri("pubspec.js"),
    });

    const lock = vscode.workspace.createFileSystemWatcher(new vscode.RelativePattern(vscode.Uri.file(this.root), "pubspec.lock"));
    this.disposables.push(
      lock,
      lock.onDidChange(() => this.scheduleRefresh()),
      lock.onDidCreate(() => this.scheduleRefresh()),
      vscode.workspace.onDidChangeTextDocument((event) => {
        if (event.document === this.document) {
          this.scheduleRefresh();
        }
      }),
      panel.webview.onDidReceiveMessage((message: PageMessage) =>
        this.onMessage(message).catch((error) => {
          vscode.window.showErrorMessage(error instanceof Error ? error.message : String(error));
          this.setBusy("");
        }),
      ),
    );
  }

  dispose(): void {
    clearTimeout(this.refreshTimer);
    for (const disposable of this.disposables) {
      disposable.dispose();
    }
  }

  private post(message: object): void {
    void this.panel.webview.postMessage(message);
  }

  private scheduleRefresh(): void {
    clearTimeout(this.refreshTimer);
    this.refreshTimer = setTimeout(() => void this.refresh().catch(() => undefined), 120);
  }

  private setBusy(text: string): void {
    this.busy = text;
    this.post({ type: "busy", text });
  }

  private async onMessage(message: PageMessage): Promise<void> {
    switch (message.type) {
      case "ready":
        await this.refresh();
        if (!this.provider.outdated.has(this.root)) {
          void this.checkUpdates();
        }
        break;
      case "checkUpdates":
        await this.checkUpdates();
        break;
      case "openYaml":
        await vscode.commands.executeCommand("vscode.openWith", this.document.uri, "default");
        break;
      case "showAssets": {
        const assets = path.join(this.root, "assets");
        await vscode.commands.executeCommand(
          CMD_ASSETS_OPEN,
          (await fs.stat(assets).catch(() => undefined)) ? vscode.Uri.file(assets) : undefined,
        );
        break;
      }
      case "bump": {
        const version = readModel(this.document.getText()).version || "1.0.0+1";
        await this.edit((text) => setVersion(text, bumpVersion(version, message.part)));
        break;
      }
      case "setVersion":
        if (!isVersion(message.version)) {
          vscode.window.showErrorMessage(`"${message.version}" isn't a version like 1.2.3+4.`);
          await this.refresh();
          return;
        }
        await this.edit((text) => setVersion(text, message.version.trim()));
        break;
      case "setSdk":
        await this.edit((text) => setSdk(text, message.key, message.value.trim()));
        break;
      case "setConstraint":
        await this.edit((text) => setConstraint(text, message.section, message.name, message.constraint.trim() || "any"));
        await this.pub(["get"], "Getting packages…");
        break;
      case "upgrade":
        await this.edit((text) => setConstraint(text, message.section, message.name, `^${message.to}`));
        await this.pub(["get"], `Upgrading ${message.name}…`);
        await this.checkUpdates();
        break;
      case "upgradeAll":
        await this.upgradeAll(message.major);
        break;
      case "move":
        await this.edit((text) => moveDependency(text, message.name, message.from, message.to));
        await this.pub(["get"], "Getting packages…");
        break;
      case "remove": {
        const choice = await vscode.window.showWarningMessage(`Remove ${message.name}?`, { modal: true }, "Remove");
        if (choice) {
          await this.pub(["remove", message.name], `Removing ${message.name}…`);
        }
        break;
      }
      case "pub":
        await this.pub([message.command], message.command === "get" ? "Getting packages…" : "Upgrading within constraints…");
        if (message.command === "upgrade") {
          await this.checkUpdates();
        }
        break;
      case "openPubDev":
        await vscode.env.openExternal(vscode.Uri.parse(`https://pub.dev/packages/${encodeURIComponent(message.name)}`));
        break;
    }
  }

  private async edit(change: (text: string) => string): Promise<void> {
    const text = this.document.getText();
    const next = change(text);
    if (next !== text) {
      const edit = new vscode.WorkspaceEdit();
      edit.replace(this.document.uri, new vscode.Range(this.document.positionAt(0), this.document.positionAt(text.length)), next);
      await vscode.workspace.applyEdit(edit);
    }
    if (this.document.isDirty) {
      await this.document.save();
    }
  }

  private async tool(): Promise<string> {
    const isFlutter = readModel(this.document.getText()).isFlutter;
    return isFlutter ? resolveFlutterPath() : "dart";
  }

  /** Runs `flutter pub …` (or `dart pub …`) with progress; shows the output if it fails. */
  private async pub(args: string[], label: string): Promise<boolean> {
    this.setBusy(label);
    const tool = await this.tool();
    const result = await execCmd(tool, ["pub", ...args], this.root, 5 * 60_000);
    this.setBusy("");
    this.provider.output.appendLine(`$ ${path.basename(tool)} pub ${args.join(" ")}`);
    this.provider.output.appendLine((result.stdout + result.stderr).trim());
    if (result.code !== 0) {
      this.provider.output.show(true);
      const last = (result.stderr || result.stdout).trim().split("\n").filter(Boolean).pop() ?? "";
      vscode.window.showErrorMessage(`pub ${args[0]} failed: ${last}`);
      return false;
    }
    await this.refresh();
    return true;
  }

  private async checkUpdates(): Promise<void> {
    if (this.checking) {
      return;
    }
    this.checking = true;
    this.post({ type: "checking", on: true });
    try {
      const tool = await this.tool();
      const result = await execCmd(tool, ["pub", "outdated", "--json", "--show-all"], this.root, 3 * 60_000);
      if (result.code === 0 || result.stdout.includes("{")) {
        this.provider.outdated.set(this.root, { at: Date.now(), packages: readOutdated(result.stdout) });
      } else {
        this.provider.output.appendLine(result.stderr);
        this.post({ type: "checkFailed", text: result.stderr.trim().split("\n").pop() ?? "pub outdated failed" });
      }
    } catch (error) {
      this.post({ type: "checkFailed", text: error instanceof Error ? error.message : String(error) });
    } finally {
      this.checking = false;
      this.post({ type: "checking", on: false });
      await this.refresh();
    }
  }

  private async upgradeAll(major: boolean): Promise<void> {
    const outdated = this.provider.outdated.get(this.root)?.packages;
    const model = readModel(this.document.getText());
    const targets = model.dependencies.flatMap((dep) => {
      const info = outdated?.get(dep.name);
      if (dep.source !== "hosted" || dep.section === "dependency_overrides" || !info) {
        return [];
      }
      const to = major ? info.latest : info.resolvable;
      return to && info.current && compareVersions(to, info.current) > 0 ? [{ dep, to }] : [];
    });
    if (!targets.length) {
      vscode.window.showInformationMessage("Everything is up to date.");
      return;
    }
    const breaking = targets.filter((t) => {
      const current = outdated?.get(t.dep.name)?.current;
      return current !== undefined && isBreaking(current, t.to);
    });
    const choice = await vscode.window.showWarningMessage(
      `Upgrade ${targets.length} ${targets.length === 1 ? "package" : "packages"}?${breaking.length ? ` ${breaking.length} ${breaking.length === 1 ? "is a major version" : "are major versions"} and may need code changes: ${breaking.map((b) => b.dep.name).join(", ")}.` : ""}`,
      { modal: true },
      "Upgrade",
    );
    if (!choice) {
      return;
    }
    await this.edit((text) =>
      targets.reduce((current, { dep, to }) => setConstraint(current, dep.section, dep.name, `^${to}`), text),
    );
    if (await this.pub(["get"], "Upgrading…")) {
      await this.checkUpdates();
    }
  }

  private async refresh(): Promise<void> {
    let model;
    try {
      model = readModel(this.document.getText());
    } catch (error) {
      this.post({ type: "error", text: error instanceof Error ? error.message : String(error) });
      return;
    }
    const lockText = await fs.readFile(path.join(this.root, "pubspec.lock"), "utf8").catch(async () => {
      // A workspace member's lock lives at the workspace root.
      return fs.readFile(path.join(this.root, "..", "..", "pubspec.lock"), "utf8").catch(() => "");
    });
    const locked = readLock(lockText);
    const outdated = this.provider.outdated.get(this.root);
    const imports = importedPackages(await dartSources(this.root, ["lib", "bin"]));
    const testImports = importedPackages(await dartSources(this.root, ["test", "integration_test", "tool"]));

    const packages = model.dependencies.map((dep) => {
      const info = outdated?.packages.get(dep.name);
      const lock = locked.get(dep.name);
      const current = dep.source === "sdk" ? undefined : (info?.current ?? lock?.version);
      const issues: string[] = [];
      if (dep.section === "dependencies" && dep.source !== "sdk" && !NO_IMPORT_NEEDED.has(dep.name) && !imports.has(dep.name)) {
        issues.push("unused");
      }
      if (dep.section === "dev_dependencies" && imports.has(dep.name)) {
        issues.push("devInLib");
      }
      return {
        ...dep,
        current,
        upgradable: info?.upgradable,
        resolvable: info?.resolvable,
        latest: info?.latest,
        discontinued: info?.discontinued ?? false,
        advisory: info?.advisory ?? false,
        retracted: info?.retracted ?? false,
        usedInTests: testImports.has(dep.name),
        issues,
      };
    });

    this.post({
      type: "state",
      model,
      packages,
      transitive: [...locked.values()].filter((l) => l.kind === "transitive").length,
      checkedAt: outdated?.at,
      busy: this.busy,
      tool: model.isFlutter ? "flutter" : "dart",
    });
  }
}

export function registerPubspec(context: vscode.ExtensionContext): vscode.Disposable[] {
  const provider = new PubspecProvider(context.extensionUri);
  return [
    vscode.window.registerCustomEditorProvider(PUBSPEC_VIEW_TYPE, provider),
    provider.output,
    vscode.commands.registerCommand("flutterWise.pubspec.openView", async (uri?: vscode.Uri) => {
      let target = uri ?? vscode.window.activeTextEditor?.document.uri;
      if (!target || path.basename(target.fsPath) !== "pubspec.yaml") {
        const found = await vscode.workspace.findFiles("**/pubspec.yaml", "**/{build,.dart_tool,ios,android,macos,linux,windows}/**", 20);
        if (!found.length) {
          vscode.window.showInformationMessage("No pubspec.yaml in this workspace.");
          return;
        }
        if (found.length === 1) {
          target = found[0];
        } else {
          const pick = await vscode.window.showQuickPick(
            found.map((f) => ({ label: vscode.workspace.asRelativePath(f), uri: f })),
            { placeHolder: "Which pubspec.yaml?" },
          );
          target = pick?.uri;
        }
      }
      if (target) {
        await vscode.commands.executeCommand("vscode.openWith", target, PUBSPEC_VIEW_TYPE);
      }
    }),
  ];
}
