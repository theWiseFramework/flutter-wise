import * as fs from "node:fs/promises";
import * as path from "node:path";
import * as vscode from "vscode";
import { resolveAdbPath } from "../core/androidSdk";
import { execCmd } from "../core/exec";
import { resolveFlutterPath } from "../core/flutterPath";
import type { DeviceService } from "../devices/service";
import { quoteArg } from "../launch/flutterConfig";
import { detectFramework, findFlutterRoots, scanProject } from "../launch/project";
import { createNonce } from "../sidebar/shared/webview";
import { buildArgs, KIND_LABELS, type ArtifactKind, type BuildMode } from "./artifacts";
import { getBuildsHtml } from "./html";
import { scanBuilds, type FoundBuild } from "./scan";

export const CMD_BUILDS_OPEN = "flutterWise.builds.open";

type PageMessage =
  | { type: "ready" }
  | { type: "refresh" }
  | { type: "reveal" | "copyPath" | "install" | "open" | "delete" | "rebuild"; path: string }
  | { type: "newBuild" }
  | { type: "clean" };

type Target = { id: string; name: string; kind: "android" | "simulator" };

const PLATFORM_FOLDERS = ["android", "ios", "web", "macos", "windows", "linux"] as const;

const NEW_BUILD_TARGETS: { kind: ArtifactKind; label: string; detail: string; platform: string; os?: NodeJS.Platform }[] = [
  { kind: "apk", label: "APK", detail: "flutter build apk: install on any Android phone", platform: "android" },
  { kind: "aab", label: "App Bundle", detail: "flutter build appbundle: for Google Play", platform: "android" },
  { kind: "ipa", label: "IPA", detail: "flutter build ipa: for TestFlight and the App Store", platform: "ios", os: "darwin" },
  { kind: "ios-app", label: "iOS app", detail: "flutter build ios: for a connected iPhone", platform: "ios", os: "darwin" },
  { kind: "simulator-app", label: "Simulator app", detail: "flutter build ios --simulator", platform: "ios", os: "darwin" },
  { kind: "macos-app", label: "macOS app", detail: "flutter build macos", platform: "macos", os: "darwin" },
  { kind: "web", label: "Web", detail: "flutter build web", platform: "web" },
  { kind: "windows", label: "Windows app", detail: "flutter build windows", platform: "windows", os: "win32" },
  { kind: "linux", label: "Linux bundle", detail: "flutter build linux", platform: "linux", os: "linux" },
];

async function exists(p: string): Promise<boolean> {
  return Boolean(await fs.stat(p).catch(() => undefined));
}

async function folderSize(dir: string): Promise<number> {
  let total = 0;
  const stack = [dir];
  while (stack.length) {
    const current = stack.pop()!;
    for (const entry of await fs.readdir(current, { withFileTypes: true }).catch(() => [])) {
      const full = path.join(current, entry.name);
      if (entry.isDirectory()) {
        stack.push(full);
      } else if (entry.isFile()) {
        total += (await fs.stat(full).catch(() => undefined))?.size ?? 0;
      }
    }
  }
  return total;
}

function pubspecField(text: string, field: string): string | undefined {
  return new RegExp(`^${field}:\\s*["']?([^"'\\s#]+)`, "m").exec(text)?.[1];
}

/** "0.0.3+3" → "0.0.3 (3)", the form builds report. */
function pubspecVersion(text: string): string | undefined {
  const version = pubspecField(text, "version");
  if (!version) {
    return undefined;
  }
  const [name, build] = version.split("+");
  return build ? `${name} (${build})` : name;
}

/** The full-page list of one Flutter project's builds. One per project. */
class BuildsPanel implements vscode.Disposable {
  private readonly buildDir: string;
  private readonly disposables: vscode.Disposable[] = [];
  private builds: FoundBuild[] = [];
  private scanTimer?: ReturnType<typeof setTimeout>;
  private scanning?: Promise<void>;

  constructor(
    private readonly extensionUri: vscode.Uri,
    private readonly devices: DeviceService,
    private readonly root: vscode.Uri,
    private readonly panel: vscode.WebviewPanel,
    onDispose: () => void,
  ) {
    this.buildDir = path.join(root.fsPath, "build");
    const media = vscode.Uri.joinPath(extensionUri, "media");
    panel.webview.options = { enableScripts: true, localResourceRoots: [media] };
    panel.iconPath = vscode.Uri.joinPath(extensionUri, "assets", "product", "logo.png");
    const uri = (file: string) => panel.webview.asWebviewUri(vscode.Uri.joinPath(media, file)).toString();
    panel.webview.html = getBuildsHtml({
      nonce: createNonce(),
      cspSource: panel.webview.cspSource,
      styleUri: uri("builds.css"),
      scriptUri: uri("builds.js"),
    });

    const watcher = vscode.workspace.createFileSystemWatcher(new vscode.RelativePattern(root, "build/**"));
    const changed = (uri: vscode.Uri) => {
      // Builds churn through intermediates: only output folders matter.
      const rel = path.relative(this.buildDir, uri.fsPath).split(path.sep).join("/");
      if (/^(app\/outputs|ios|macos\/Build\/Products|web|windows|linux)(\/|$)/.test(rel) || rel === "") {
        this.scheduleScan();
      }
    };
    this.disposables.push(
      watcher,
      watcher.onDidCreate(changed),
      watcher.onDidChange(changed),
      watcher.onDidDelete(changed),
      devices.onDidChange(() => this.postDevices()),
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

  private post(message: object): void {
    void this.panel.webview.postMessage(message);
  }

  private scheduleScan(): void {
    clearTimeout(this.scanTimer);
    this.scanTimer = setTimeout(() => void this.scan(), 1500);
  }

  private async onMessage(message: PageMessage): Promise<void> {
    switch (message.type) {
      case "ready":
      case "refresh":
        void this.devices.refresh();
        await this.scan();
        break;
      case "reveal":
        await vscode.commands.executeCommand("revealFileInOS", this.uriOf(message.path));
        break;
      case "copyPath":
        await vscode.env.clipboard.writeText(this.uriOf(message.path).fsPath);
        vscode.window.setStatusBarMessage("Build path copied", 2000);
        break;
      case "open":
        await this.open(message.path);
        break;
      case "install":
        await this.install(message.path);
        break;
      case "delete":
        await this.delete(message.path);
        break;
      case "rebuild":
        await this.rebuild(message.path);
        break;
      case "newBuild":
        await this.newBuild();
        break;
      case "clean":
        await this.clean();
        break;
    }
  }

  private uriOf(buildPath: string): vscode.Uri {
    return vscode.Uri.file(path.join(this.buildDir, buildPath));
  }

  private find(buildPath: string): FoundBuild | undefined {
    return this.builds.find((b) => b.path === buildPath);
  }

  private scan(): Promise<void> {
    // One scan at a time; a change during a scan starts another after it.
    this.scanning = (this.scanning ?? Promise.resolve()).then(async () => {
      this.post({ type: "scanning" });
      const pubspec = await fs.readFile(path.join(this.root.fsPath, "pubspec.yaml"), "utf8").catch(() => "");
      const hasBuild = await exists(this.buildDir);
      this.builds = hasBuild ? await scanBuilds(this.buildDir) : [];
      this.post({
        type: "state",
        project: pubspecField(pubspec, "name") ?? path.basename(this.root.fsPath),
        folder: vscode.workspace.asRelativePath(vscode.Uri.file(this.buildDir), true),
        pubspecVersion: pubspecVersion(pubspec),
        hasBuild,
        builds: this.builds.map((build) => ({
          ...build,
          label: KIND_LABELS[build.kind],
          file: path.basename(build.path),
          installable: build.kind === "apk" || build.kind === "simulator-app",
          openable: build.kind === "macos-app" || build.kind === "web",
        })),
      });
      this.postDevices();
      if (hasBuild) {
        this.post({ type: "total", size: await folderSize(this.buildDir) });
      }
    });
    return this.scanning;
  }

  private targets(): Target[] {
    return this.devices.snapshot().active.flatMap((device): Target[] => {
      if (device.state !== "ready") {
        return [];
      }
      return [{ id: device.id, name: device.name, kind: device.kind === "simulator" ? "simulator" : "android" }];
    });
  }

  private postDevices(): void {
    this.post({ type: "devices", devices: this.targets() });
  }

  private async install(buildPath: string): Promise<void> {
    const build = this.find(buildPath);
    if (!build) {
      return;
    }
    const kind = build.kind === "apk" ? "android" : "simulator";
    const targets = this.targets().filter((t) => t.kind === kind);
    if (!targets.length) {
      const what = kind === "android" ? "Android phone or emulator" : "booted iOS simulator";
      const choice = await vscode.window.showWarningMessage(`No ${what} is connected.`, "Add Device");
      if (choice) {
        await vscode.commands.executeCommand("flutterWise.devices.add");
      }
      return;
    }
    const target =
      targets.length === 1
        ? targets[0]
        : (
            await vscode.window.showQuickPick(
              targets.map((t) => ({ label: t.name, description: t.id, target: t })),
              { placeHolder: `Install ${path.basename(buildPath)} on…` },
            )
          )?.target;
    if (!target) {
      return;
    }

    const file = this.uriOf(buildPath).fsPath;
    await vscode.window.withProgress(
      { location: vscode.ProgressLocation.Notification, title: `Installing on ${target.name}…` },
      async () => {
        if (kind === "android") {
          const adb = await resolveAdbPath();
          if (!adb) {
            throw new Error("adb wasn't found. Install the Android SDK platform tools.");
          }
          const result = await execCmd(adb, ["-s", target.id, "install", "-r", file], undefined, 5 * 60_000);
          if (result.code !== 0 || /Failure/.test(result.stdout)) {
            throw new Error(`Install failed: ${(result.stderr || result.stdout).trim().split("\n").pop()}`);
          }
          if (build.appId) {
            await execCmd(adb, ["-s", target.id, "shell", "monkey", "-p", build.appId, "-c", "android.intent.category.LAUNCHER", "1"]);
          }
        } else {
          const result = await execCmd("xcrun", ["simctl", "install", target.id, file], undefined, 5 * 60_000);
          if (result.code !== 0) {
            throw new Error(`Install failed: ${result.stderr.trim().split("\n").pop()}`);
          }
          if (build.appId) {
            await execCmd("xcrun", ["simctl", "launch", target.id, build.appId]);
          }
        }
      },
    );
    vscode.window.showInformationMessage(`Installed ${path.basename(buildPath)} on ${target.name}.`);
  }

  private async open(buildPath: string): Promise<void> {
    const build = this.find(buildPath);
    if (build?.kind === "macos-app") {
      await execCmd("open", [this.uriOf(buildPath).fsPath]);
    } else if (build?.kind === "web") {
      await vscode.env.openExternal(vscode.Uri.file(path.join(this.buildDir, buildPath, "index.html")));
    }
  }

  private async delete(buildPath: string): Promise<void> {
    const choice = await vscode.window.showWarningMessage(
      `Move ${path.basename(buildPath)} to the trash?`,
      { modal: true },
      "Move to Trash",
    );
    if (choice) {
      await vscode.workspace.fs.delete(this.uriOf(buildPath), { recursive: true, useTrash: true });
      await this.scan();
    }
  }

  private async pickEnvFile(envFiles: string[], placeHolder: string): Promise<string | undefined | null> {
    if (!envFiles.length) {
      return undefined;
    }
    const picked = await vscode.window.showQuickPick(
      [{ label: "None", file: undefined as string | undefined }, ...envFiles.map((file) => ({ label: file, file }))],
      { placeHolder },
    );
    return picked ? picked.file : null;
  }

  private async rebuild(buildPath: string): Promise<void> {
    const build = this.find(buildPath);
    if (!build) {
      return;
    }
    const project = await scanProject(this.root);
    const envFile = await this.pickEnvFile(project.envFiles, "Pass an env file to the build?");
    if (envFile === null) {
      return;
    }
    await this.runFlutter(buildArgs({ kind: build.kind, mode: build.mode, flavor: build.flavor, envFile }));
  }

  private async newBuild(): Promise<void> {
    const available = new Set<string>();
    for (const folder of PLATFORM_FOLDERS) {
      if (await exists(path.join(this.root.fsPath, folder))) {
        available.add(folder);
      }
    }
    const target = await vscode.window.showQuickPick(
      NEW_BUILD_TARGETS.filter((t) => available.has(t.platform) && (!t.os || t.os === process.platform)).map((t) => ({
        label: t.label,
        detail: t.detail,
        artifact: t.kind,
      })),
      { placeHolder: "What to build?" },
    );
    if (!target) {
      return;
    }
    let mode: BuildMode = "debug";
    if (target.artifact !== "simulator-app") {
      const picked = await vscode.window.showQuickPick(
        [
          { label: "Release", mode: "release" as BuildMode, detail: "Optimised, as users get it" },
          { label: "Profile", mode: "profile" as BuildMode, detail: "Optimised, with performance tracing" },
          { label: "Debug", mode: "debug" as BuildMode, detail: "Unoptimised, for testing" },
        ],
        { placeHolder: "Mode" },
      );
      if (!picked) {
        return;
      }
      mode = picked.mode;
    }
    const project = await scanProject(this.root);
    let flavor: string | undefined;
    if (project.flavors.length && ["apk", "aab", "ipa", "ios-app", "simulator-app", "macos-app"].includes(target.artifact)) {
      const picked = await vscode.window.showQuickPick(
        project.flavors.map((f) => ({ label: f.name, description: f.platforms.join(", ") })),
        { placeHolder: "Flavor" },
      );
      if (!picked) {
        return;
      }
      flavor = picked.label;
    }
    // Suggest the env file that matches the flavor first.
    const envFiles = [...project.envFiles].sort(
      (a, b) => Number(Boolean(flavor && b.includes(flavor))) - Number(Boolean(flavor && a.includes(flavor))),
    );
    const envFile = await this.pickEnvFile(envFiles, "Pass an env file to the build?");
    if (envFile === null) {
      return;
    }
    await this.runFlutter(buildArgs({ kind: target.artifact, mode, flavor, envFile }));
  }

  private async clean(): Promise<void> {
    const choice = await vscode.window.showWarningMessage(
      "Run flutter clean? It deletes the whole build folder, so every build here goes.",
      { modal: true },
      "Run flutter clean",
    );
    if (choice) {
      await this.runFlutter(["clean"]);
    }
  }

  private async runFlutter(args: string[]): Promise<void> {
    const flutter = await resolveFlutterPath();
    const terminal = vscode.window.createTerminal({
      name: `flutter ${args.slice(0, 2).join(" ")}`,
      cwd: this.root,
    });
    terminal.show();
    terminal.sendText([flutter, ...args].map(quoteArg).join(" "));
  }
}

export function registerBuilds(context: vscode.ExtensionContext, devices: DeviceService): vscode.Disposable[] {
  const panels = new Map<string, BuildsPanel>();

  const open = async (uri?: vscode.Uri) => {
    let root: vscode.Uri | undefined;
    if (uri) {
      // Right-clicked a build folder: its project is the folder above.
      root = path.basename(uri.fsPath) === "build" ? vscode.Uri.joinPath(uri, "..") : uri;
      if (!(await detectFramework(root))) {
        vscode.window.showInformationMessage("This build folder isn't in a Flutter project.");
        return;
      }
    } else {
      const roots = await findFlutterRoots();
      root =
        roots.length > 1
          ? (
              await vscode.window.showQuickPick(
                roots.map((r) => ({ label: vscode.workspace.asRelativePath(r, true), uri: r })),
                { placeHolder: "Which project's builds?" },
              )
            )?.uri
          : roots[0];
      if (!root) {
        if (!roots.length) {
          vscode.window.showInformationMessage("Open a Flutter project to see its builds.");
        }
        return;
      }
    }

    const key = root.toString();
    const existing = panels.get(key);
    if (existing) {
      existing.reveal();
      return;
    }
    const pubspec = await fs.readFile(path.join(root.fsPath, "pubspec.yaml"), "utf8").catch(() => "");
    const panel = vscode.window.createWebviewPanel(
      "flutterWise.builds",
      `Builds · ${pubspecField(pubspec, "name") ?? path.basename(root.fsPath)}`,
      vscode.ViewColumn.Active,
      { enableScripts: true, retainContextWhenHidden: false },
    );
    panels.set(key, new BuildsPanel(context.extensionUri, devices, root, panel, () => panels.delete(key)));
  };

  return [
    vscode.commands.registerCommand(CMD_BUILDS_OPEN, open),
    { dispose: () => panels.forEach((p) => p.dispose()) },
  ];
}
