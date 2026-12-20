import * as fs from "node:fs/promises";
import * as path from "node:path";
import * as vscode from "vscode";
import { detectFramework, findFlutterRoots } from "../launch/project";
import { createNonce } from "../sidebar/shared/webview";
import { getIdentityHtml } from "./html";
import {
  addGradleFlavor,
  addPermission,
  addPodfileFlavor,
  addXcodeFlavor,
  BASE_CONFIGS,
  CAPABILITIES,
  flavorScheme,
  readGradle,
  readManifest,
  readPlist,
  readPodfilePlatform,
  readStringResource,
  readXcode,
  removePermission,
  removePlistKey,
  setBundleId,
  setDeploymentTarget,
  setGradleDefault,
  setManifestLabel,
  setPlistString,
  setPodfilePlatform,
  setStringResource,
  xcodeFlavors,
} from "./native";

export const CMD_IDENTITY_OPEN = "flutterWise.identity.open";

type Platform = "android" | "ios";

type PageMessage =
  | { type: "ready" | "refresh" | "launchSetup" }
  | { type: "setName"; platforms: Platform[]; value: string }
  | { type: "setAppId"; platform: Platform; value: string }
  | { type: "setSdk"; key: "minSdk" | "targetSdk"; value: string }
  | { type: "setIosTarget"; value: string }
  | { type: "permission"; id: string; platform: Platform; on: boolean; description?: string }
  | { type: "usage"; key: string; value: string }
  | { type: "removeAndroidPermission"; name: string }
  | { type: "addFlavor"; name: string; android: boolean; ios: boolean; androidSuffix: string; iosSuffix: string; env: boolean }
  | { type: "open"; file: string };

const FLAVOR_NAME = /^[a-z][a-zA-Z0-9]*$/;
const ANDROID_ID = /^[a-zA-Z][a-zA-Z0-9_]*(\.[a-zA-Z][a-zA-Z0-9_]*)+$/;
const IOS_ID = /^[a-zA-Z0-9-]+(\.[a-zA-Z0-9-]+)+$/;

async function read(file: string): Promise<string | undefined> {
  // An open document may hold edits that aren't on disk yet.
  const open = vscode.workspace.textDocuments.find((d) => d.uri.fsPath === file);
  if (open) {
    return open.getText();
  }
  return fs.readFile(file, "utf8").catch(() => undefined);
}

async function exists(file: string): Promise<boolean> {
  return Boolean(await fs.stat(file).catch(() => undefined));
}

class IdentityPanel implements vscode.Disposable {
  private readonly disposables: vscode.Disposable[] = [];
  private readonly files: Record<string, string>;
  private refreshTimer?: ReturnType<typeof setTimeout>;
  private writing: Promise<unknown> = Promise.resolve();

  constructor(
    private readonly panel: vscode.WebviewPanel,
    extensionUri: vscode.Uri,
    private readonly root: string,
  ) {
    const r = (...p: string[]) => path.join(root, ...p);
    this.files = {
      gradleKts: r("android", "app", "build.gradle.kts"),
      gradle: r("android", "app", "build.gradle"),
      manifest: r("android", "app", "src", "main", "AndroidManifest.xml"),
      strings: r("android", "app", "src", "main", "res", "values", "strings.xml"),
      plist: r("ios", "Runner", "Info.plist"),
      pbxproj: r("ios", "Runner.xcodeproj", "project.pbxproj"),
      schemes: r("ios", "Runner.xcodeproj", "xcshareddata", "xcschemes"),
      podfile: r("ios", "Podfile"),
    };
    const media = vscode.Uri.joinPath(extensionUri, "media");
    panel.webview.options = {
      enableScripts: true,
      localResourceRoots: [media, vscode.Uri.file(r("android")), vscode.Uri.file(r("ios"))],
    };
    const uri = (file: string) => panel.webview.asWebviewUri(vscode.Uri.joinPath(media, file)).toString();
    panel.webview.html = getIdentityHtml({
      nonce: createNonce(),
      cspSource: panel.webview.cspSource,
      styleUri: uri("identity.css"),
      scriptUri: uri("identity.js"),
    });

    const watch = (glob: string) => {
      const watcher = vscode.workspace.createFileSystemWatcher(new vscode.RelativePattern(vscode.Uri.file(root), glob));
      this.disposables.push(
        watcher,
        watcher.onDidChange(() => this.scheduleRefresh()),
        watcher.onDidCreate(() => this.scheduleRefresh()),
        watcher.onDidDelete(() => this.scheduleRefresh()),
      );
    };
    watch("android/app/{build.gradle,build.gradle.kts,src/main/AndroidManifest.xml,src/main/res/values/strings.xml}");
    watch("ios/{Podfile,Runner/Info.plist,Runner.xcodeproj/project.pbxproj,Runner.xcodeproj/xcshareddata/xcschemes/*.xcscheme}");
    watch("{env,envs}/*.json");

    this.disposables.push(
      panel.webview.onDidReceiveMessage((message: PageMessage) => {
        this.writing = this.writing
          .then(() => this.onMessage(message))
          .catch((error) => {
            vscode.window.showErrorMessage(error instanceof Error ? error.message : String(error));
            void this.refresh();
          });
      }),
    );
  }

  reveal(): void {
    this.panel.reveal();
  }

  dispose(): void {
    clearTimeout(this.refreshTimer);
    for (const disposable of this.disposables) {
      disposable.dispose();
    }
  }

  private scheduleRefresh(): void {
    clearTimeout(this.refreshTimer);
    this.refreshTimer = setTimeout(() => void this.refresh().catch(() => undefined), 200);
  }

  private async gradleFile(): Promise<{ file: string; kts: boolean } | undefined> {
    if (await exists(this.files.gradleKts)) {
      return { file: this.files.gradleKts, kts: true };
    }
    if (await exists(this.files.gradle)) {
      return { file: this.files.gradle, kts: false };
    }
    return undefined;
  }

  /** Writes through an open document when there is one, so editors and undo stay in step. */
  private async write(file: string, text: string): Promise<void> {
    const open = vscode.workspace.textDocuments.find((d) => d.uri.fsPath === file);
    if (open) {
      if (open.getText() === text) {
        return;
      }
      const edit = new vscode.WorkspaceEdit();
      edit.replace(open.uri, new vscode.Range(open.positionAt(0), open.positionAt(open.getText().length)), text);
      await vscode.workspace.applyEdit(edit);
      await open.save();
      return;
    }
    await fs.mkdir(path.dirname(file), { recursive: true });
    await fs.writeFile(file, text, "utf8");
  }

  private async change(file: string, edit: (text: string) => string): Promise<void> {
    const text = await read(file);
    if (text === undefined) {
      throw new Error(`${path.relative(this.root, file)} doesn't exist.`);
    }
    await this.write(file, edit(text));
  }

  private async onMessage(message: PageMessage): Promise<void> {
    switch (message.type) {
      case "ready":
      case "refresh":
        break;
      case "launchSetup":
        await vscode.commands.executeCommand("flutterWise.launch.configure");
        return;
      case "open": {
        const file = message.file in this.files ? this.files[message.file] : undefined;
        const target = message.file === "gradle" ? (await this.gradleFile())?.file : file;
        if (target) {
          await vscode.window.showTextDocument(vscode.Uri.file(target), { viewColumn: vscode.ViewColumn.Beside });
        }
        return;
      }
      case "setName":
        await this.setName(message.platforms, message.value.trim());
        break;
      case "setAppId":
        await this.setAppId(message.platform, message.value.trim());
        break;
      case "setSdk": {
        const gradle = await this.gradleFile();
        if (gradle && /^\d+$/.test(message.value.trim())) {
          await this.change(gradle.file, (t) => setGradleDefault(t, message.key, message.value.trim(), gradle.kts));
        }
        break;
      }
      case "setIosTarget": {
        const value = message.value.trim();
        if (!/^\d+(\.\d+){0,2}$/.test(value)) {
          vscode.window.showErrorMessage(`"${value}" isn't an iOS version like 15.0.`);
          break;
        }
        await this.change(this.files.pbxproj, (t) => setDeploymentTarget(t, value));
        if (await exists(this.files.podfile)) {
          await this.change(this.files.podfile, (t) => setPodfilePlatform(t, value));
        }
        break;
      }
      case "permission":
        await this.setPermission(message.id, message.platform, message.on, message.description);
        break;
      case "usage":
        await this.change(this.files.plist, (t) => setPlistString(t, message.key, message.value));
        break;
      case "removeAndroidPermission":
        await this.change(this.files.manifest, (t) => removePermission(t, message.name));
        break;
      case "addFlavor":
        await this.addFlavor(message);
        break;
    }
    await this.refresh();
  }

  private async setName(platforms: Platform[], value: string): Promise<void> {
    if (!value) {
      return;
    }
    if (platforms.includes("android")) {
      const manifest = readManifest((await read(this.files.manifest)) ?? "");
      if (manifest.labelRef && (await exists(this.files.strings))) {
        await this.change(this.files.strings, (t) => setStringResource(t, manifest.labelRef!, value));
      } else {
        await this.change(this.files.manifest, (t) => setManifestLabel(t, value));
      }
    }
    if (platforms.includes("ios")) {
      await this.change(this.files.plist, (t) => setPlistString(t, "CFBundleDisplayName", value));
    }
  }

  private async setAppId(platform: Platform, value: string): Promise<void> {
    if (platform === "android") {
      if (!ANDROID_ID.test(value)) {
        vscode.window.showErrorMessage(`"${value}" isn't a valid Android application ID: use letters, digits and _ in at least two dot-separated parts, like com.example.app.`);
        return;
      }
    } else if (!IOS_ID.test(value)) {
      vscode.window.showErrorMessage(`"${value}" isn't a valid bundle ID: use letters, digits and - in dot-separated parts, like com.example.app.`);
      return;
    }
    const choice = await vscode.window.showWarningMessage(
      `Change the ${platform === "android" ? "Android application ID" : "iOS bundle ID"} to ${value}?`,
      {
        modal: true,
        detail:
          "Stores treat a new ID as a different app: a published app can't change it. Signing, Firebase config files (google-services.json, GoogleService-Info.plist) and deep links may need the new ID too.",
      },
      "Change",
    );
    if (!choice) {
      return;
    }
    if (platform === "android") {
      const gradle = await this.gradleFile();
      if (!gradle) {
        throw new Error("No android/app/build.gradle.");
      }
      await this.change(gradle.file, (t) => setGradleDefault(t, "applicationId", value, gradle.kts));
    } else {
      const current = readXcode((await read(this.files.pbxproj)) ?? "").bundleId;
      if (!current) {
        throw new Error("Couldn't find the app's bundle ID in project.pbxproj.");
      }
      await this.change(this.files.pbxproj, (t) => setBundleId(t, current, value));
    }
  }

  private async setPermission(id: string, platform: Platform, on: boolean, description?: string): Promise<void> {
    const capability = CAPABILITIES.find((c) => c.id === id);
    if (!capability) {
      return;
    }
    if (platform === "android") {
      await this.change(this.files.manifest, (text) =>
        capability.android.reduce((t, name) => (on ? addPermission(t, name) : removePermission(t, name)), text),
      );
    } else if (capability.ios) {
      const key = capability.ios;
      await this.change(this.files.plist, (t) =>
        on ? setPlistString(t, key, description?.trim() ?? "") : removePlistKey(t, key),
      );
    }
  }

  private async addFlavor(message: Extract<PageMessage, { type: "addFlavor" }>): Promise<void> {
    const name = message.name.trim();
    if (!FLAVOR_NAME.test(name)) {
      vscode.window.showErrorMessage(`"${name}" can't be a flavor name: start with a lowercase letter and use only letters and digits, like dev or staging.`);
      return;
    }
    const steps: string[] = [];
    if (message.android) {
      steps.push(`Android: a "${name}" product flavor in build.gradle${message.androidSuffix ? ` (ID suffix ${message.androidSuffix})` : ""}`);
    }
    if (message.ios) {
      steps.push(`iOS: Debug-${name}, Release-${name} and Profile-${name} configurations and a "${name}" scheme in the Xcode project${message.iosSuffix ? ` (bundle ID suffix ${message.iosSuffix})` : ""}`);
    }
    if (message.env) {
      steps.push(`env/${name}.json, copied from an existing env file`);
    }
    const choice = await vscode.window.showWarningMessage(
      `Create the "${name}" flavor?`,
      { modal: true, detail: `This changes:\n• ${steps.join("\n• ")}\n\nCommit your work first so you can review the changes or undo them with git.` },
      "Create",
    );
    if (!choice) {
      return;
    }

    if (message.android) {
      const gradle = await this.gradleFile();
      if (!gradle) {
        throw new Error("No android/app/build.gradle.");
      }
      await this.change(gradle.file, (t) => addGradleFlavor(t, gradle.kts, name, message.androidSuffix.trim()));
    }
    if (message.ios) {
      await this.change(this.files.pbxproj, (t) => addXcodeFlavor(t, name, message.iosSuffix.trim()));
      const runner = await read(path.join(this.files.schemes, "Runner.xcscheme"));
      const target = path.join(this.files.schemes, `${name}.xcscheme`);
      if (runner && !(await exists(target))) {
        await this.write(target, flavorScheme(runner, name));
      }
      if (await exists(this.files.podfile)) {
        await this.change(this.files.podfile, (t) => addPodfileFlavor(t, name));
      }
    }
    if (message.env) {
      const envDir = (await exists(path.join(this.root, "envs"))) && !(await exists(path.join(this.root, "env"))) ? "envs" : "env";
      const target = path.join(this.root, envDir, `${name}.json`);
      if (!(await exists(target))) {
        const others = (await fs.readdir(path.join(this.root, envDir)).catch(() => [] as string[])).filter((f) => f.endsWith(".json")).sort();
        const source = others.find((f) => /^dev/.test(f)) ?? others[0];
        const text = source ? await fs.readFile(path.join(this.root, envDir, source), "utf8") : "{}\n";
        await this.write(target, text);
      }
    }

    const next = await vscode.window.showInformationMessage(
      `Created the "${name}" flavor. Run it with flutter run --flavor ${name}.`,
      "Add launch configurations",
    );
    if (next) {
      await vscode.commands.executeCommand("flutterWise.launch.configure");
    }
  }

  private async iconUri(...candidates: string[]): Promise<string | undefined> {
    for (const file of candidates) {
      const stat = await fs.stat(file).catch(() => undefined);
      if (stat?.isFile()) {
        return `${this.panel.webview.asWebviewUri(vscode.Uri.file(file)).toString()}?v=${stat.mtimeMs}`;
      }
    }
    return undefined;
  }

  private async iosIcon(): Promise<string | undefined> {
    const dir = path.join(this.root, "ios", "Runner", "Assets.xcassets", "AppIcon.appiconset");
    try {
      const contents = JSON.parse(await fs.readFile(path.join(dir, "Contents.json"), "utf8")) as {
        images?: { filename?: string; size?: string; scale?: string }[];
      };
      const sized = (contents.images ?? [])
        .filter((i) => i.filename)
        .map((i) => ({ file: i.filename!, px: parseFloat(i.size ?? "0") * parseFloat(i.scale ?? "1") }))
        .sort((a, b) => b.px - a.px);
      return this.iconUri(...sized.map((s) => path.join(dir, s.file)));
    } catch {
      return undefined;
    }
  }

  async refresh(): Promise<void> {
    const gradle = await this.gradleFile();
    const gradleText = gradle ? await read(gradle.file) : undefined;
    const manifestText = await read(this.files.manifest);
    const stringsText = await read(this.files.strings);
    const plistText = await read(this.files.plist);
    const pbxText = await read(this.files.pbxproj);
    const podfileText = await read(this.files.podfile);
    const pubspec = (await read(path.join(this.root, "pubspec.yaml"))) ?? "";

    let android;
    if (gradleText !== undefined || manifestText !== undefined) {
      const info = gradleText !== undefined ? readGradle(gradleText, gradle!.kts) : undefined;
      const manifest = readManifest(manifestText ?? "");
      const label = manifest.labelRef ? readStringResource(stringsText ?? "", manifest.labelRef) : manifest.label;
      const iconName = /android:icon="@(mipmap|drawable)\/([\w]+)"/.exec(manifestText ?? "");
      const res = path.join(this.root, "android", "app", "src", "main", "res");
      const icon = iconName
        ? await this.iconUri(
            ...["xxxhdpi", "xxhdpi", "xhdpi", "hdpi", "mdpi"].flatMap((d) =>
              ["png", "webp"].map((ext) => path.join(res, `${iconName[1]}-${d}`, `${iconName[2]}.${ext}`)),
            ),
          )
        : undefined;
      android = {
        gradleFile: gradle ? path.relative(this.root, gradle.file) : undefined,
        label,
        labelFrom: manifest.labelRef ? `strings.xml (@string/${manifest.labelRef})` : "AndroidManifest.xml",
        namespace: info?.namespace,
        applicationId: info?.applicationId,
        minSdk: info?.minSdk,
        targetSdk: info?.targetSdk,
        compileSdk: info?.compileSdk,
        permissions: manifest.permissions,
        flavors: info?.flavors ?? [],
        icon,
      };
    }

    let ios;
    if (pbxText !== undefined || plistText !== undefined) {
      const info = readXcode(pbxText ?? "");
      const plist = readPlist(plistText ?? "");
      const schemes = (await fs.readdir(this.files.schemes).catch(() => [] as string[]))
        .filter((f) => f.endsWith(".xcscheme"))
        .map((f) => f.slice(0, -".xcscheme".length));
      const display = plist.get("CFBundleDisplayName");
      ios = {
        displayName: display,
        bundleName: plist.get("CFBundleName"),
        bundleId: info.bundleId,
        deploymentTarget: info.deploymentTarget,
        podfilePlatform: podfileText !== undefined ? (readPodfilePlatform(podfileText) ?? null) : undefined,
        usage: Object.fromEntries(
          [...plist.entries()].filter(([key]) => /^NS\w+UsageDescription$/.test(key)).map(([key, value]) => [key, value ?? ""]),
        ),
        configs: info.configs,
        flavors: xcodeFlavors(pbxText ?? ""),
        schemes,
        icon: await this.iosIcon(),
        hasPodfile: podfileText !== undefined,
      };
    }

    const envFiles: string[] = [];
    for (const dir of ["env", "envs"]) {
      for (const f of await fs.readdir(path.join(this.root, dir)).catch(() => [] as string[])) {
        if (f.endsWith(".json")) {
          envFiles.push(`${dir}/${f}`);
        }
      }
    }

    void this.panel.webview.postMessage({
      type: "state",
      project: /^name:\s*(\S+)/m.exec(pubspec)?.[1] ?? path.basename(this.root),
      version: /^version:\s*(\S+)/m.exec(pubspec)?.[1],
      android,
      ios,
      capabilities: CAPABILITIES,
      envFiles,
      baseConfigs: BASE_CONFIGS,
    });
  }
}

export function registerIdentity(context: vscode.ExtensionContext): vscode.Disposable[] {
  const panels = new Map<string, IdentityPanel>();

  const open = async (uri?: vscode.Uri) => {
    let root: vscode.Uri | undefined;
    if (uri) {
      const base = path.basename(uri.fsPath);
      root = base === "android" || base === "ios" ? vscode.Uri.joinPath(uri, "..") : uri;
      if (!(await detectFramework(root))) {
        vscode.window.showInformationMessage("This folder isn't in a Flutter project.");
        return;
      }
    } else {
      const roots = await findFlutterRoots();
      root =
        roots.length > 1
          ? (
              await vscode.window.showQuickPick(
                roots.map((r) => ({ label: vscode.workspace.asRelativePath(r, true), uri: r })),
                { placeHolder: "Which app?" },
              )
            )?.uri
          : roots[0];
      if (!root) {
        if (!roots.length) {
          vscode.window.showInformationMessage("Open a Flutter project to see its app identity.");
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
    const panel = vscode.window.createWebviewPanel(
      "flutterWise.identity",
      `App identity · ${path.basename(root.fsPath)}`,
      vscode.ViewColumn.Active,
      { enableScripts: true, retainContextWhenHidden: true },
    );
    panel.iconPath = vscode.Uri.joinPath(context.extensionUri, "assets", "product", "logo.png");
    const view = new IdentityPanel(panel, context.extensionUri, root.fsPath);
    panels.set(key, view);
    panel.onDidDispose(() => {
      panels.delete(key);
      view.dispose();
    });
    await view.refresh();
  };

  return [vscode.commands.registerCommand(CMD_IDENTITY_OPEN, open)];
}
