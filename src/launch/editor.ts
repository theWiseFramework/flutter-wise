import * as vscode from "vscode";
import { applyEdits, modify, parse, type JSONPath, type ParseError } from "jsonc-parser";
import type { DeviceService } from "../devices/service";
import { detectIndent } from "../env/envFile";
import { createNonce } from "../sidebar/shared/webview";
import {
  EMPTY_LAUNCH,
  flutterCommand,
  fromForm,
  isFlutterConfig,
  quickSetupConfigs,
  toForm,
  type FlutterForm,
  type LaunchConfig,
  type QuickSetup,
} from "./flutterConfig";
import { getLaunchHtml } from "./html";
import {
  detectFramework,
  findFlutterRoots,
  scanProject,
  updateFlutterContext,
  type ProjectInfo,
} from "./project";

export const LAUNCH_EDITOR_VIEW_TYPE = "flutterWise.launchEditor";
export const CMD_LAUNCH_OPEN_VIEW = "flutterWise.launch.openView";
export const CMD_LAUNCH_CONFIGURE = "flutterWise.launch.configure";

type PageMessage =
  | { type: "ready" }
  | { type: "rescan" }
  | { type: "update"; index: number; form: FlutterForm }
  | { type: "add" }
  | { type: "duplicate"; index: number }
  | { type: "delete"; index: number }
  | { type: "move"; index: number; to: number }
  | { type: "quickSetup"; setup: QuickSetup }
  | { type: "previewSetup"; setup: QuickSetup }
  | { type: "run"; index: number; debug: boolean }
  | { type: "openJson" }
  | { type: "openFile"; path: string };

/** The order new properties are written in, so configs read naturally. */
const PROPERTY_ORDER = ["name", "type", "request", "program", "cwd", "deviceId", "flutterMode", "toolArgs", "args"];

type Device = { id: string; name: string; detail: string };

function hostDesktop(): Device | undefined {
  switch (process.platform) {
    case "darwin":
      return { id: "macos", name: "macOS", detail: "desktop" };
    case "win32":
      return { id: "windows", name: "Windows", detail: "desktop" };
    case "linux":
      return { id: "linux", name: "Linux", detail: "desktop" };
    default:
      return undefined;
  }
}

class LaunchEditorProvider implements vscode.CustomTextEditorProvider {
  constructor(
    private readonly extensionUri: vscode.Uri,
    private readonly devices: DeviceService,
  ) {}

  async resolveCustomTextEditor(
    document: vscode.TextDocument,
    panel: vscode.WebviewPanel,
  ): Promise<void> {
    // Only Flutter projects get the view for now: anything else goes
    // straight back to the text editor.
    const root = vscode.Uri.joinPath(document.uri, "..", "..");
    if (!(await detectFramework(root))) {
      await vscode.commands.executeCommand(
        "vscode.openWith",
        document.uri,
        "default",
        panel.viewColumn,
      );
      panel.dispose();
      return;
    }
    const session = new LaunchSession(this.extensionUri, this.devices, document, panel);
    panel.onDidDispose(() => session.dispose());
  }
}

class LaunchSession implements vscode.Disposable {
  /** The project folder: the one holding .vscode/launch.json. */
  private readonly root: vscode.Uri;
  private readonly disposables: vscode.Disposable[] = [];
  private project?: ProjectInfo;
  private refreshTimer?: ReturnType<typeof setTimeout>;
  private queue: Promise<void> = Promise.resolve();

  constructor(
    extensionUri: vscode.Uri,
    private readonly devices: DeviceService,
    private readonly document: vscode.TextDocument,
    private readonly panel: vscode.WebviewPanel,
  ) {
    this.root = vscode.Uri.joinPath(document.uri, "..", "..");

    const media = vscode.Uri.joinPath(extensionUri, "media");
    panel.webview.options = { enableScripts: true, localResourceRoots: [media] };
    const uri = (file: string) =>
      panel.webview.asWebviewUri(vscode.Uri.joinPath(media, file)).toString();
    panel.webview.html = getLaunchHtml({
      nonce: createNonce(),
      cspSource: panel.webview.cspSource,
      styleUri: uri("launch.css"),
      scriptUri: uri("launch.js"),
    });

    this.disposables.push(
      panel.webview.onDidReceiveMessage((message: PageMessage) =>
        this.onMessage(message).catch((error) => this.showError(error)),
      ),
      vscode.workspace.onDidChangeTextDocument((event) => {
        if (event.document === this.document) {
          this.scheduleRefresh();
        }
      }),
      devices.onDidChange(() => this.scheduleRefresh()),
    );

    if (this.root.scheme === "file") {
      // Flavors, entry points and env files can change while the page is open.
      const watcher = vscode.workspace.createFileSystemWatcher(
        new vscode.RelativePattern(
          this.root,
          "{pubspec.yaml,lib/**/main*.dart,env/*.json,envs/*.json,android/app/build.gradle*,ios/Runner.xcodeproj/xcshareddata/xcschemes/*,macos/Runner.xcodeproj/xcshareddata/xcschemes/*}",
        ),
      );
      const rescan = () => {
        this.project = undefined;
        this.scheduleRefresh();
      };
      this.disposables.push(watcher, watcher.onDidCreate(rescan), watcher.onDidDelete(rescan), watcher.onDidChange(rescan));
    }
  }

  dispose(): void {
    clearTimeout(this.refreshTimer);
    for (const disposable of this.disposables) {
      disposable.dispose();
    }
  }

  private scheduleRefresh(): void {
    clearTimeout(this.refreshTimer);
    this.refreshTimer = setTimeout(() => {
      this.refresh().catch((error) => this.showError(error));
    }, 80);
  }

  private async onMessage(message: PageMessage): Promise<void> {
    switch (message.type) {
      case "ready":
        void this.devices.refresh();
        await this.refresh();
        break;
      case "rescan":
        this.project = undefined;
        void this.devices.refresh();
        await this.refresh();
        break;
      case "update":
        await this.updateConfig(message.index, message.form);
        break;
      case "add":
        await this.addConfigs([
          {
            name: this.uniqueName("Flutter"),
            type: "dart",
            request: "launch",
            ...(this.project?.entryPoints[0] ? { program: this.project.entryPoints[0] } : {}),
          },
        ]);
        break;
      case "duplicate": {
        const config = this.read().configs[message.index];
        if (config) {
          await this.addConfigs(
            [{ ...config, name: this.uniqueName(`${String(config.name ?? "Flutter")} copy`) }],
            message.index + 1,
          );
        }
        break;
      }
      case "delete":
        await this.deleteConfig(message.index);
        break;
      case "move":
        await this.moveConfig(message.index, message.to);
        break;
      case "quickSetup":
        await this.quickSetup(message.setup);
        break;
      case "previewSetup": {
        const existing = new Set(this.read().configs.map((c) => c.name));
        void this.panel.webview.postMessage({
          type: "setupPreview",
          configs: quickSetupConfigs(message.setup, this.project?.envFiles ?? []).map((config) => ({
            name: config.name,
            exists: existing.has(config.name),
            command: flutterCommand(toForm(config)),
          })),
        });
        break;
      }
      case "run":
        await this.run(message.index, message.debug);
        break;
      case "openJson":
        await vscode.commands.executeCommand("vscode.openWith", this.document.uri, "default");
        break;
      case "openFile":
        await vscode.commands.executeCommand("vscode.open", vscode.Uri.joinPath(this.root, message.path));
        break;
    }
  }

  private read(): { configs: LaunchConfig[]; error?: string } {
    const text = this.document.getText();
    if (!text.trim()) {
      return { configs: [] };
    }
    const errors: ParseError[] = [];
    const value = parse(text, errors, { allowTrailingComma: true, disallowComments: false });
    if (errors.length || typeof value !== "object" || value === null || Array.isArray(value)) {
      const first = errors[0];
      const where = first ? ` (at line ${this.document.positionAt(first.offset).line + 1})` : "";
      return { configs: [], error: `launch.json can't be read${where}. Fix it in the text editor.` };
    }
    const configs = (value as { configurations?: unknown }).configurations;
    return {
      configs: Array.isArray(configs)
        ? configs.map((c) => (typeof c === "object" && c !== null ? (c as LaunchConfig) : {}))
        : [],
    };
  }

  private deviceList(): Device[] {
    const snapshot = this.devices.snapshot();
    const connected = snapshot.active
      .filter((device) => device.state === "ready")
      .map((device) => ({
        id: device.id,
        name: device.name,
        detail: device.kind === "simulator" ? "simulator" : device.kind === "emulator" ? "emulator" : device.kind === "wifi" ? "Wi-Fi" : "USB",
      }));
    const desktop = hostDesktop();
    return [
      ...connected,
      { id: "chrome", name: "Chrome", detail: "web" },
      { id: "web-server", name: "Web server", detail: "web" },
      ...(desktop ? [desktop] : []),
    ];
  }

  private async refresh(): Promise<void> {
    this.project ??= await scanProject(this.root);
    const { configs, error } = this.read();
    void this.panel.webview.postMessage({
      type: "state",
      framework: this.project.framework,
      error,
      project: this.project,
      devices: this.deviceList(),
      configs: configs.map((config, index) => {
        const flutter = isFlutterConfig(config);
        const form = flutter ? toForm(config) : undefined;
        return {
          index,
          flutter,
          name: typeof config.name === "string" ? config.name : `Configuration ${index + 1}`,
          type: typeof config.type === "string" ? config.type : "",
          form,
          command: form ? flutterCommand(form) : undefined,
        };
      }),
    });
  }

  /** Changes the document with jsonc-parser, which keeps comments, then saves. */
  private edit(changes: { path: JSONPath; value: unknown; insert?: boolean }[]): Promise<void> {
    const task = this.queue.then(async () => {
      const original = this.document.getText();
      let text = original.trim() ? original : EMPTY_LAUNCH;
      const indent = detectIndent(text);
      const formattingOptions = {
        insertSpaces: indent !== "\t",
        tabSize: typeof indent === "number" ? indent : 4,
        eol: text.includes("\r\n") ? "\r\n" : "\n",
      };
      for (const change of changes) {
        const edits = modify(text, change.path, change.value, {
          formattingOptions,
          isArrayInsertion: change.insert,
          getInsertionIndex: (properties) => {
            const key = change.path[change.path.length - 1];
            const rank = PROPERTY_ORDER.indexOf(String(key));
            if (rank === -1) {
              return properties.length;
            }
            const after = properties.findIndex((p) => {
              const r = PROPERTY_ORDER.indexOf(p);
              return r === -1 || r > rank;
            });
            return after === -1 ? properties.length : after;
          },
        });
        text = applyEdits(text, edits);
      }
      if (text !== original) {
        const edit = new vscode.WorkspaceEdit();
        edit.replace(
          this.document.uri,
          new vscode.Range(this.document.positionAt(0), this.document.positionAt(original.length)),
          text,
        );
        await vscode.workspace.applyEdit(edit);
      }
      if (this.document.isDirty) {
        await this.document.save();
      }
    });
    this.queue = task.catch(() => undefined);
    return task;
  }

  private ensureReadable(): LaunchConfig[] {
    const { configs, error } = this.read();
    if (error) {
      throw new Error(error);
    }
    return configs;
  }

  private uniqueName(base: string): string {
    const names = new Set(this.read().configs.map((c) => c.name));
    if (!names.has(base)) {
      return base;
    }
    for (let i = 2; ; i++) {
      if (!names.has(`${base} ${i}`)) {
        return `${base} ${i}`;
      }
    }
  }

  private async updateConfig(index: number, form: FlutterForm): Promise<void> {
    const config = this.ensureReadable()[index];
    if (!config) {
      return;
    }
    const changes = Object.entries(fromForm(form))
      .filter(([key, value]) => JSON.stringify(config[key]) !== JSON.stringify(value))
      .map(([key, value]) => ({ path: ["configurations", index, key], value }));
    if (changes.length) {
      await this.edit(changes);
    }
  }

  private async addConfigs(configs: LaunchConfig[], at?: number): Promise<void> {
    const existing = this.ensureReadable();
    const start = at ?? existing.length;
    if (!this.document.getText().trim() || !Array.isArray(this.configurationsValue())) {
      await this.edit([{ path: ["configurations"], value: [] }]);
    }
    await this.edit(
      configs.map((config, i) => ({ path: ["configurations", start + i], value: config, insert: true })),
    );
    void this.panel.webview.postMessage({ type: "select", index: start });
  }

  private configurationsValue(): unknown {
    const value = parse(this.document.getText(), [], { allowTrailingComma: true });
    return value?.configurations;
  }

  private async deleteConfig(index: number): Promise<void> {
    const config = this.ensureReadable()[index];
    if (!config) {
      return;
    }
    const choice = await vscode.window.showWarningMessage(
      `Delete the launch configuration "${String(config.name ?? "")}"?`,
      { modal: true },
      "Delete",
    );
    if (choice === "Delete") {
      await this.edit([{ path: ["configurations", index], value: undefined }]);
    }
  }

  private async moveConfig(index: number, to: number): Promise<void> {
    const configs = this.ensureReadable();
    if (to < 0 || to >= configs.length || index === to) {
      return;
    }
    await this.edit([
      { path: ["configurations", index], value: undefined },
      { path: ["configurations", to], value: configs[index], insert: true },
    ]);
    void this.panel.webview.postMessage({ type: "select", index: to });
  }

  private async quickSetup(setup: QuickSetup): Promise<void> {
    const existing = new Set(this.ensureReadable().map((c) => c.name));
    const configs = quickSetupConfigs(setup, this.project?.envFiles ?? []).filter(
      (config) => !existing.has(config.name),
    );
    if (!configs.length) {
      vscode.window.showInformationMessage("Those launch configurations already exist.");
      return;
    }
    await this.addConfigs(configs);
    vscode.window.showInformationMessage(
      `Added ${configs.length} launch configuration${configs.length === 1 ? "" : "s"}.`,
    );
  }

  private async run(index: number, debug: boolean): Promise<void> {
    const config = this.ensureReadable()[index];
    if (!config) {
      return;
    }
    const folder = vscode.workspace.getWorkspaceFolder(this.document.uri);
    await vscode.debug.startDebugging(folder, config as vscode.DebugConfiguration, {
      noDebug: !debug,
    });
  }

  private showError(error: unknown): void {
    vscode.window.showErrorMessage(error instanceof Error ? error.message : String(error));
    void this.refresh().catch(() => undefined);
  }
}

/** Finds a Flutter project, makes .vscode/launch.json if needed, and opens the view. */
async function configureLaunch(): Promise<void> {
  const roots = await findFlutterRoots();
  let root = roots[0];
  if (roots.length > 1) {
    const picked = await vscode.window.showQuickPick(
      roots.map((uri) => ({ label: vscode.workspace.asRelativePath(uri, true), uri })),
      { placeHolder: "Which project's launch configurations?" },
    );
    if (!picked) {
      return;
    }
    root = picked.uri;
  }
  if (!root) {
    vscode.window.showInformationMessage("Open a Flutter project to set up its launch configurations.");
    return;
  }
  const uri = vscode.Uri.joinPath(root, ".vscode", "launch.json");
  try {
    await vscode.workspace.fs.stat(uri);
  } catch {
    await vscode.workspace.fs.writeFile(uri, new TextEncoder().encode(EMPTY_LAUNCH));
  }
  await vscode.commands.executeCommand("vscode.openWith", uri, LAUNCH_EDITOR_VIEW_TYPE);
}

export function registerLaunchEditor(
  context: vscode.ExtensionContext,
  devices: DeviceService,
): vscode.Disposable[] {
  void updateFlutterContext();
  const pubspecs = vscode.workspace.createFileSystemWatcher("**/pubspec.yaml");
  const update = () => void updateFlutterContext();
  return [
    vscode.window.registerCustomEditorProvider(
      LAUNCH_EDITOR_VIEW_TYPE,
      new LaunchEditorProvider(context.extensionUri, devices),
    ),
    vscode.commands.registerCommand(CMD_LAUNCH_OPEN_VIEW, (uri?: vscode.Uri) => {
      const target = uri ?? vscode.window.activeTextEditor?.document.uri;
      if (target) {
        void vscode.commands.executeCommand("vscode.openWith", target, LAUNCH_EDITOR_VIEW_TYPE);
      } else {
        void configureLaunch();
      }
    }),
    vscode.commands.registerCommand(CMD_LAUNCH_CONFIGURE, configureLaunch),
    pubspecs,
    pubspecs.onDidCreate(update),
    pubspecs.onDidChange(update),
    pubspecs.onDidDelete(update),
    vscode.workspace.onDidChangeWorkspaceFolders(update),
  ];
}
