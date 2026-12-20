import * as fs from "node:fs/promises";
import * as path from "node:path";
import * as vscode from "vscode";
import { parse as parseJsonc } from "jsonc-parser";
import { CMD_ASSETS_OPEN } from "../assets/panel";
import { isDeclared, readPubspec } from "../assets/catalog";
import { CMD_BUILDS_OPEN } from "../builds/panel";
import { KIND_LABELS } from "../builds/artifacts";
import { scanBuilds } from "../builds/scan";
import { ENV_EDITOR_VIEW_TYPE } from "../env/editor";
import { compareEnvNames } from "../env/envFile";
import { CMD_IDENTITY_OPEN } from "../identity/panel";
import { readGradle, xcodeFlavors } from "../identity/native";
import { CMD_LAUNCH_CONFIGURE, LAUNCH_EDITOR_VIEW_TYPE } from "../launch/editor";
import { findFlutterRoots } from "../launch/project";
import type { ToggleSetting } from "../sidebar/settings/types";
import { parseL10nYaml } from "../translations/arb";
import { TRANSLATIONS_VIEW_TYPE } from "../translations/editor";

export const PROJECT_VIEW_ID = "flutterWise.project";
const SETTING_SECTION = "flutterWise";
const SETTING_KEY = "projectView.enabled";

/** Folders shown as plain file trees, in this order, when they exist. */
const SOURCE_FOLDERS = ["lib", "test", "integration_test", "bin", "tool", "packages"];
const PLATFORM_FOLDERS = ["android", "ios", "web", "macos", "windows", "linux"];
/** Never worth showing in a file tree. */
const HIDDEN = new Set([
  ".dart_tool",
  ".idea",
  ".git",
  "build",
  ".gradle",
  "Pods",
  ".symlinks",
  "ephemeral",
  ".DS_Store",
  ".flutter-plugins",
  ".flutter-plugins-dependencies",
]);

type Node =
  | { kind: "app"; root: string; name: string }
  | { kind: "section"; root: string; section: Section }
  | { kind: "assetFolder"; root: string; dir: string; files: number; undeclared: number }
  | { kind: "env"; root: string; file: string }
  | { kind: "group"; root: string; label: string; folders: string[] }
  | { kind: "files"; root: string; label: string }
  | { kind: "entry"; root: string; file: string; dir: boolean };

type Section = "builds" | "assets" | "translations" | "env" | "launch" | "pubspec" | "identity";

async function exists(file: string): Promise<boolean> {
  return Boolean(await fs.stat(file).catch(() => undefined));
}

async function readText(file: string): Promise<string | undefined> {
  return fs.readFile(file, "utf8").catch(() => undefined);
}

function plural(n: number, one: string, many = `${one}s`): string {
  return `${n} ${n === 1 ? one : many}`;
}

function ago(ms: number): string {
  const minutes = Math.round((Date.now() - ms) / 60000);
  if (minutes < 1) {
    return "just now";
  }
  if (minutes < 60) {
    return `${minutes}m ago`;
  }
  const hours = Math.round(minutes / 60);
  return hours < 48 ? `${hours}h ago` : `${Math.round(hours / 24)}d ago`;
}

async function walkFiles(dir: string, base: string, out: string[] = []): Promise<string[]> {
  for (const entry of await fs.readdir(dir, { withFileTypes: true }).catch(() => [])) {
    if (entry.name.startsWith(".")) {
      continue;
    }
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      await walkFiles(full, base, out);
    } else if (entry.isFile()) {
      out.push(path.relative(base, full).split(path.sep).join("/"));
    }
    if (out.length > 5000) {
      break;
    }
  }
  return out;
}

function openWith(file: string, viewType: string, title: string): vscode.Command {
  return { command: "vscode.openWith", title, arguments: [vscode.Uri.file(file), viewType] };
}

class ProjectTree implements vscode.TreeDataProvider<Node>, vscode.Disposable {
  private readonly changed = new vscode.EventEmitter<Node | undefined>();
  readonly onDidChangeTreeData = this.changed.event;
  private watchers: vscode.Disposable[] = [];
  private refreshTimer?: ReturnType<typeof setTimeout>;
  private enabled = false;

  setEnabled(on: boolean): void {
    if (on === this.enabled) {
      return;
    }
    this.enabled = on;
    for (const w of this.watchers) {
      w.dispose();
    }
    this.watchers = [];
    if (on) {
      // One watcher for everything, filtered: build/ churns during a build,
      // so only its output folders count.
      const watcher = vscode.workspace.createFileSystemWatcher("**/*");
      const onEvent = (uri: vscode.Uri) => {
        const p = uri.fsPath.split(path.sep).join("/");
        if (/\/\.(dart_tool|git|gradle|idea)\//.test(p)) {
          return;
        }
        if (/\/build\//.test(p) && !/\/build\/(app\/outputs|ios\/(ipa|archive|iphoneos|iphonesimulator|Release|Debug|Profile)|web\/index\.html|macos\/Build\/Products)/.test(p)) {
          return;
        }
        this.refresh(1000);
      };
      this.watchers.push(watcher, watcher.onDidCreate(onEvent), watcher.onDidDelete(onEvent), watcher.onDidChange((uri) => {
        // Content changes only matter for the files summaries are read from.
        if (/(pubspec\.yaml|launch\.json|l10n\.yaml|\.arb|[\\/]envs?[\\/][^\\/]+\.json|build\.gradle(\.kts)?|project\.pbxproj)$/.test(uri.fsPath)) {
          onEvent(uri);
        }
      }));
      this.watchers.push(vscode.workspace.onDidChangeWorkspaceFolders(() => this.refresh()));
    }
    this.refresh(0);
  }

  refresh(delay = 300): void {
    clearTimeout(this.refreshTimer);
    this.refreshTimer = setTimeout(() => this.changed.fire(undefined), delay);
  }

  dispose(): void {
    clearTimeout(this.refreshTimer);
    for (const w of this.watchers) {
      w.dispose();
    }
    this.changed.dispose();
  }

  async getChildren(node?: Node): Promise<Node[]> {
    if (!this.enabled) {
      return [];
    }
    if (!node) {
      const roots = await findFlutterRoots();
      if (roots.length === 1) {
        return this.appChildren(roots[0].fsPath);
      }
      return Promise.all(
        roots.map(async (r) => {
          const pubspec = (await readText(path.join(r.fsPath, "pubspec.yaml"))) ?? "";
          return { kind: "app" as const, root: r.fsPath, name: /^name:\s*(\S+)/m.exec(pubspec)?.[1] ?? path.basename(r.fsPath) };
        }),
      );
    }
    switch (node.kind) {
      case "app":
        return this.appChildren(node.root);
      case "section":
        return this.sectionChildren(node.root, node.section);
      case "group":
        return node.folders.map((f) => ({ kind: "entry" as const, root: node.root, file: path.join(node.root, f), dir: true }));
      case "files":
        return (await this.listDir(node.root)).filter((e) => e.kind === "entry" && !e.dir);
      case "entry":
        return node.dir ? this.listDir(node.file) : [];
      default:
        return [];
    }
  }

  private async appChildren(root: string): Promise<Node[]> {
    const section = (s: Section): Node => ({ kind: "section", root, section: s });
    const nodes: Node[] = [section("builds")];
    if (await exists(path.join(root, "assets"))) {
      nodes.push(section("assets"));
    }
    if ((await this.arbFiles(root)).files.length) {
      nodes.push(section("translations"));
    }
    if ((await this.envFiles(root)).length) {
      nodes.push(section("env"));
    }
    nodes.push(section("launch"), section("pubspec"));
    if ((await exists(path.join(root, "android"))) || (await exists(path.join(root, "ios")))) {
      nodes.push(section("identity"));
    }
    for (const folder of SOURCE_FOLDERS) {
      if (await exists(path.join(root, folder))) {
        nodes.push({ kind: "entry", root, file: path.join(root, folder), dir: true });
      }
    }
    const platforms = [];
    for (const folder of PLATFORM_FOLDERS) {
      if (await exists(path.join(root, folder))) {
        platforms.push(folder);
      }
    }
    if (platforms.length) {
      nodes.push({ kind: "group", root, label: "Platforms", folders: platforms });
    }
    nodes.push({ kind: "files", root, label: "Project files" });
    return nodes;
  }

  private async sectionChildren(root: string, section: Section): Promise<Node[]> {
    if (section === "env") {
      return (await this.envFiles(root)).map((file) => ({ kind: "env" as const, root, file }));
    }
    if (section === "assets") {
      const assets = path.join(root, "assets");
      const { byFolder } = await this.assetSummary(root);
      const out: Node[] = [];
      for (const entry of await fs.readdir(assets, { withFileTypes: true }).catch(() => [])) {
        if (entry.isDirectory() && !entry.name.startsWith(".")) {
          const dir = path.join(assets, entry.name);
          const prefix = `assets/${entry.name}/`;
          let files = 0;
          let undeclared = 0;
          for (const [folder, counts] of byFolder) {
            if (folder.startsWith(prefix) || folder === prefix) {
              files += counts.files;
              undeclared += counts.undeclared;
            }
          }
          out.push({ kind: "assetFolder", root, dir, files, undeclared });
        }
      }
      out.sort((a, b) => ((a as { dir: string }).dir < (b as { dir: string }).dir ? -1 : 1));
      return out;
    }
    return [];
  }

  private async listDir(dir: string): Promise<Extract<Node, { kind: "entry" }>[]> {
    const entries = await fs.readdir(dir, { withFileTypes: true }).catch(() => []);
    const root = dir;
    return entries
      .filter((e) => !HIDDEN.has(e.name) && !(e.name.startsWith(".") && e.isDirectory()))
      .map((e) => ({ kind: "entry" as const, root, file: path.join(dir, e.name), dir: e.isDirectory() }))
      .sort((a, b) => (a.dir !== b.dir ? (a.dir ? -1 : 1) : path.basename(a.file).localeCompare(path.basename(b.file))));
  }

  private async envFiles(root: string): Promise<string[]> {
    const out: string[] = [];
    for (const dir of ["env", "envs"]) {
      for (const f of await fs.readdir(path.join(root, dir)).catch(() => [] as string[])) {
        if (f.endsWith(".json")) {
          out.push(path.join(root, dir, f));
        }
      }
    }
    return out.sort((a, b) => compareEnvNames(path.basename(a, ".json"), path.basename(b, ".json")));
  }

  private async arbFiles(root: string): Promise<{ dir: string; files: string[]; template?: string }> {
    const l10n = await readText(path.join(root, "l10n.yaml"));
    const config = parseL10nYaml(l10n ?? "");
    const dir = path.join(root, config.arbDir);
    const files = (await fs.readdir(dir).catch(() => [] as string[])).filter((f) => f.endsWith(".arb")).sort();
    const template = files.includes(config.templateFile) ? config.templateFile : (files.find((f) => /_en\.arb$/.test(f)) ?? files[0]);
    return { dir, files, template };
  }

  private async assetSummary(root: string) {
    const pubspec = readPubspec((await readText(path.join(root, "pubspec.yaml"))) ?? "");
    const files = await walkFiles(path.join(root, "assets"), root);
    const byFolder = new Map<string, { files: number; undeclared: number }>();
    let undeclared = 0;
    for (const file of files) {
      const folder = file.slice(0, file.lastIndexOf("/") + 1);
      const counts = byFolder.get(folder) ?? { files: 0, undeclared: 0 };
      counts.files++;
      if (!isDeclared(file, pubspec)) {
        counts.undeclared++;
        undeclared++;
      }
      byFolder.set(folder, counts);
    }
    return { total: files.length, undeclared, byFolder };
  }

  async getTreeItem(node: Node): Promise<vscode.TreeItem> {
    switch (node.kind) {
      case "app": {
        const item = new vscode.TreeItem(node.name, vscode.TreeItemCollapsibleState.Expanded);
        item.id = `app:${node.root}`;
        item.iconPath = new vscode.ThemeIcon("device-mobile");
        item.description = vscode.workspace.asRelativePath(node.root, true);
        item.tooltip = node.root;
        return item;
      }
      case "section":
        return this.sectionItem(node.root, node.section);
      case "assetFolder": {
        const item = new vscode.TreeItem(`${path.basename(node.dir)}/`, vscode.TreeItemCollapsibleState.None);
        item.id = `assets:${node.dir}`;
        item.iconPath = new vscode.ThemeIcon(node.undeclared ? "warning" : "folder", node.undeclared ? new vscode.ThemeColor("list.warningForeground") : undefined);
        item.description = node.undeclared ? `${node.files} · ${node.undeclared} not in pubspec` : String(node.files);
        item.tooltip = node.undeclared
          ? `${plural(node.undeclared, "file")} here aren't listed in pubspec.yaml, so they won't load.`
          : `${plural(node.files, "file")}`;
        item.command = { command: CMD_ASSETS_OPEN, title: "Open gallery", arguments: [vscode.Uri.file(node.dir)] };
        return item;
      }
      case "env": {
        const name = path.basename(node.file, ".json");
        const item = new vscode.TreeItem(name, vscode.TreeItemCollapsibleState.None);
        item.id = `env:${node.file}`;
        item.resourceUri = vscode.Uri.file(node.file);
        item.iconPath = new vscode.ThemeIcon("symbol-key");
        item.description = path.relative(node.root, node.file);
        item.contextValue = "flutterWise.envFile";
        item.command = openWith(node.file, ENV_EDITOR_VIEW_TYPE, "Open environments");
        return item;
      }
      case "group": {
        const item = new vscode.TreeItem(node.label, vscode.TreeItemCollapsibleState.Collapsed);
        item.id = `group:${node.root}:${node.label}`;
        item.iconPath = new vscode.ThemeIcon("layers");
        item.description = node.folders.join(" · ");
        return item;
      }
      case "files": {
        const item = new vscode.TreeItem(node.label, vscode.TreeItemCollapsibleState.Collapsed);
        item.id = `files:${node.root}`;
        item.iconPath = new vscode.ThemeIcon("files");
        return item;
      }
      case "entry": {
        const uri = vscode.Uri.file(node.file);
        const item = new vscode.TreeItem(uri, node.dir ? vscode.TreeItemCollapsibleState.Collapsed : vscode.TreeItemCollapsibleState.None);
        item.id = `entry:${node.file}`;
        item.contextValue = node.dir ? "flutterWise.folder" : "flutterWise.file";
        if (!node.dir) {
          item.command = { command: "vscode.open", title: "Open", arguments: [uri] };
        }
        return item;
      }
    }
  }

  private async sectionItem(root: string, section: Section): Promise<vscode.TreeItem> {
    const item = new vscode.TreeItem("", vscode.TreeItemCollapsibleState.None);
    item.id = `${section}:${root}`;
    const rootUri = vscode.Uri.file(root);
    switch (section) {
      case "builds": {
        item.label = "Builds";
        item.iconPath = new vscode.ThemeIcon("package");
        const builds = await scanBuilds(path.join(root, "build")).catch(() => []);
        if (builds.length) {
          const kinds = [...new Set(builds.map((b) => KIND_LABELS[b.kind]))];
          item.description = `${kinds.join(" · ")} · ${ago(builds[0].modified)}`;
          item.tooltip = `${plural(builds.length, "build")}; the newest is from ${new Date(builds[0].modified).toLocaleString()}.`;
        } else {
          item.description = "none yet";
        }
        item.command = { command: CMD_BUILDS_OPEN, title: "Open builds", arguments: [rootUri] };
        return item;
      }
      case "assets": {
        item.label = "Assets";
        item.collapsibleState = vscode.TreeItemCollapsibleState.Collapsed;
        const summary = await this.assetSummary(root);
        item.description = summary.undeclared
          ? `${plural(summary.total, "file")} · ${summary.undeclared} not in pubspec`
          : plural(summary.total, "file");
        item.iconPath = summary.undeclared
          ? new vscode.ThemeIcon("file-media", new vscode.ThemeColor("list.warningForeground"))
          : new vscode.ThemeIcon("file-media");
        item.command = { command: CMD_ASSETS_OPEN, title: "Open gallery", arguments: [vscode.Uri.file(path.join(root, "assets"))] };
        return item;
      }
      case "translations": {
        item.label = "Translations";
        item.iconPath = new vscode.ThemeIcon("globe");
        const { dir, files, template } = await this.arbFiles(root);
        const locales = files.map((f) => /_([A-Za-z]{2,3}(?:[_-][A-Za-z0-9]+)?)\.arb$/.exec(f)?.[1] ?? f.replace(/\.arb$/, ""));
        item.description = locales.join(" · ");
        item.tooltip = `${plural(files.length, "language")} in ${path.relative(root, dir)}`;
        if (template) {
          item.command = openWith(path.join(dir, template), TRANSLATIONS_VIEW_TYPE, "Open translations");
        }
        return item;
      }
      case "env": {
        item.label = "Environments";
        item.collapsibleState = vscode.TreeItemCollapsibleState.Collapsed;
        item.iconPath = new vscode.ThemeIcon("key");
        const files = await this.envFiles(root);
        item.description = files.map((f) => path.basename(f, ".json")).join(" · ");
        if (files[0]) {
          item.command = openWith(files[0], ENV_EDITOR_VIEW_TYPE, "Open environments");
        }
        return item;
      }
      case "launch": {
        item.label = "Launch";
        item.iconPath = new vscode.ThemeIcon("rocket");
        const file = path.join(root, ".vscode", "launch.json");
        const text = await readText(file);
        if (text === undefined) {
          item.description = "not set up";
          item.command = { command: CMD_LAUNCH_CONFIGURE, title: "Set up launch configurations" };
        } else {
          const configs = (parseJsonc(text) as { configurations?: unknown[] } | undefined)?.configurations ?? [];
          item.description = plural(configs.length, "configuration");
          item.command = openWith(file, LAUNCH_EDITOR_VIEW_TYPE, "Open launch configurations");
        }
        return item;
      }
      case "pubspec": {
        item.label = "pubspec.yaml";
        item.iconPath = new vscode.ThemeIcon("library");
        const text = (await readText(path.join(root, "pubspec.yaml"))) ?? "";
        const version = /^version:\s*(\S+)/m.exec(text)?.[1];
        const packages = readPubspec(text).packages.length;
        item.description = [version, plural(packages, "package")].filter(Boolean).join(" · ");
        item.command = openWith(path.join(root, "pubspec.yaml"), "flutterWise.pubspecEditor", "Open pubspec");
        return item;
      }
      case "identity": {
        item.label = "App identity";
        item.iconPath = new vscode.ThemeIcon("device-mobile");
        const kts = await readText(path.join(root, "android", "app", "build.gradle.kts"));
        const groovy = kts === undefined ? await readText(path.join(root, "android", "app", "build.gradle")) : undefined;
        const gradle = kts ?? groovy;
        const info = gradle !== undefined ? readGradle(gradle, kts !== undefined) : undefined;
        const appId = info?.applicationId?.value;
        const flavors = new Set(info?.flavors.map((f) => f.name) ?? []);
        const pbx = await readText(path.join(root, "ios", "Runner.xcodeproj", "project.pbxproj"));
        for (const f of pbx ? xcodeFlavors(pbx) : []) {
          flavors.add(f);
        }
        item.description = [appId, flavors.size ? plural(flavors.size, "flavor") : undefined].filter(Boolean).join(" · ");
        item.command = { command: CMD_IDENTITY_OPEN, title: "Open app identity", arguments: [rootUri] };
        return item;
      }
    }
  }
}

function isEnabled(): boolean {
  return vscode.workspace.getConfiguration(SETTING_SECTION).get<boolean>(SETTING_KEY, false);
}

/** Registers the view, and returns its switch for the sidebar's Settings section. */
export function registerProjectView(context: vscode.ExtensionContext): ToggleSetting {
  const tree = new ProjectTree();
  const view = vscode.window.createTreeView(PROJECT_VIEW_ID, { treeDataProvider: tree, showCollapseAll: true });
  const changed = new vscode.EventEmitter<void>();
  let hasFlutterProject = false;
  const checkProjects = async () => {
    hasFlutterProject = (await findFlutterRoots()).length > 0;
    changed.fire();
  };
  void checkProjects();
  tree.setEnabled(isEnabled());

  context.subscriptions.push(
    tree,
    view,
    changed,
    vscode.commands.registerCommand("flutterWise.project.refresh", () => tree.refresh(0)),
    // Right-click actions: the menu passes the tree node, so these turn it into
    // the file it stands for and hand it to VS Code's own commands.
    ...(
      [
        ["flutterWise.project.revealInExplorer", "revealInExplorer"],
        ["flutterWise.project.revealInOS", "revealFileInOS"],
        ["flutterWise.project.copyPath", "copyFilePath"],
        ["flutterWise.project.copyRelativePath", "copyRelativeFilePath"],
      ] as const
    ).map(([id, builtIn]) =>
      vscode.commands.registerCommand(id, (node?: Node) => {
        const file = node && "file" in node ? node.file : undefined;
        if (file) {
          void vscode.commands.executeCommand(builtIn, vscode.Uri.file(file));
        }
      }),
    ),
    vscode.workspace.onDidChangeWorkspaceFolders(() => void checkProjects()),
    vscode.workspace.onDidChangeConfiguration((event) => {
      if (event.affectsConfiguration(`${SETTING_SECTION}.${SETTING_KEY}`)) {
        tree.setEnabled(isEnabled());
        changed.fire();
      }
    }),
  );

  return {
    id: "projectView",
    label: "Project view",
    description: "A Flutter-focused file tree in the sidebar: builds, assets, translations, envs and more.",
    isOn: isEnabled,
    note: () => (isEnabled() && !hasFlutterProject ? "Shows when a Flutter project is open." : undefined),
    setOn: async (on) => {
      const config = vscode.workspace.getConfiguration(SETTING_SECTION);
      // Change it where it's set: a workspace value would override a user one.
      const inspect = config.inspect<boolean>(SETTING_KEY);
      const target =
        inspect?.workspaceFolderValue !== undefined
          ? vscode.ConfigurationTarget.WorkspaceFolder
          : inspect?.workspaceValue !== undefined
            ? vscode.ConfigurationTarget.Workspace
            : vscode.ConfigurationTarget.Global;
      try {
        await config.update(SETTING_KEY, on, target);
        if (on && hasFlutterProject) {
          // Bring the new view into sight; harmless if VS Code hasn't shown it yet.
          await Promise.resolve(vscode.commands.executeCommand(`${PROJECT_VIEW_ID}.focus`)).catch(() => undefined);
        }
      } catch (error) {
        vscode.window.showErrorMessage(`Flutter Wise: ${error instanceof Error ? error.message : String(error)}`);
      }
    },
    onDidChange: changed.event,
  };
}
