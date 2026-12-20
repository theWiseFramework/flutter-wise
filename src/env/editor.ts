import * as path from "node:path";
import * as vscode from "vscode";
import { resolveFlutterPath } from "../core/flutterPath";
import { createNonce } from "../sidebar/shared/webview";
import {
  coerceValue,
  compareEnvNames,
  deleteKey,
  formatValue,
  looksSecret,
  parseEnv,
  renameKey,
  setValue,
  stringifyEnv,
  unionKeys,
  type EnvValues,
} from "./envFile";
import { getEnvHtml } from "./html";

export const ENV_EDITOR_VIEW_TYPE = "flutterWise.envEditor";
export const CMD_ENV_OPEN_VIEW = "flutterWise.env.openView";

type PageMessage =
  | { type: "ready" }
  | { type: "set"; file: string; key: string; raw: string }
  | { type: "addKey"; key: string }
  | { type: "deleteKey"; key: string }
  | { type: "renameKey"; from: string; to: string }
  | { type: "addEnv" }
  | { type: "openJson"; file: string }
  | { type: "openEnv"; file: string }
  | { type: "run"; file: string };

type ValueKind = "string" | "number" | "boolean" | "null" | "json";

/** One env file as the page shows it. */
type PageFile = {
  file: string;
  name: string;
  error?: string;
  values: Record<string, string>;
  kinds: Record<string, ValueKind>;
};

type LoadedFile = {
  uri: vscode.Uri;
  name: string;
  values?: EnvValues;
  error?: string;
};

function kindOf(value: unknown): ValueKind {
  if (value === null) {
    return "null";
  }
  switch (typeof value) {
    case "string":
    case "number":
    case "boolean":
      return typeof value as ValueKind;
    default:
      return "json";
  }
}

function envName(uri: vscode.Uri): string {
  return path.posix.basename(uri.path, ".json");
}

function quoteArg(arg: string): string {
  return /^[\w./:=@-]+$/.test(arg) ? arg : `"${arg.replace(/(["\\$`])/g, "\\$1")}"`;
}

/**
 * Opens every env/*.json file as a page that shows all the files in that
 * folder side by side, with the opened one highlighted. Edits are written to
 * the JSON files and saved straight away, so files that are not open in a tab
 * are never left with unsaved changes.
 */
class EnvEditorProvider implements vscode.CustomTextEditorProvider {
  constructor(private readonly extensionUri: vscode.Uri) {}

  resolveCustomTextEditor(
    document: vscode.TextDocument,
    panel: vscode.WebviewPanel,
  ): void {
    const session = new EnvSession(this.extensionUri, document, panel);
    panel.onDidDispose(() => session.dispose());
  }
}

class EnvSession implements vscode.Disposable {
  private readonly folder: vscode.Uri;
  private readonly disposables: vscode.Disposable[] = [];
  private files: LoadedFile[] = [];
  private refreshTimer?: ReturnType<typeof setTimeout>;
  // Edits run one at a time, each on the result of the last.
  private queue: Promise<void> = Promise.resolve();

  constructor(
    extensionUri: vscode.Uri,
    private readonly document: vscode.TextDocument,
    private readonly panel: vscode.WebviewPanel,
  ) {
    this.folder = vscode.Uri.joinPath(document.uri, "..");

    const media = vscode.Uri.joinPath(extensionUri, "media");
    panel.webview.options = { enableScripts: true, localResourceRoots: [media] };
    const uri = (file: string) =>
      panel.webview.asWebviewUri(vscode.Uri.joinPath(media, file)).toString();
    panel.webview.html = getEnvHtml({
      nonce: createNonce(),
      cspSource: panel.webview.cspSource,
      styleUri: uri("env.css"),
      scriptUri: uri("env.js"),
    });

    this.disposables.push(
      panel.webview.onDidReceiveMessage((message: PageMessage) =>
        this.onMessage(message).catch((error) => this.showError(error)),
      ),
      vscode.workspace.onDidChangeTextDocument((event) => {
        if (this.inFolder(event.document.uri)) {
          this.scheduleRefresh();
        }
      }),
    );

    if (this.folder.scheme === "file") {
      const watcher = vscode.workspace.createFileSystemWatcher(
        new vscode.RelativePattern(this.folder, "*.json"),
      );
      this.disposables.push(
        watcher,
        watcher.onDidCreate(() => this.scheduleRefresh()),
        watcher.onDidDelete(() => this.scheduleRefresh()),
        watcher.onDidChange(() => this.scheduleRefresh()),
      );
    }
  }

  dispose(): void {
    clearTimeout(this.refreshTimer);
    for (const disposable of this.disposables) {
      disposable.dispose();
    }
  }

  private inFolder(uri: vscode.Uri): boolean {
    return (
      uri.scheme === this.folder.scheme &&
      uri.path.endsWith(".json") &&
      path.posix.dirname(uri.path) === this.folder.path
    );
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
        await this.refresh();
        break;
      case "set":
        await this.setCell(message.file, message.key, message.raw);
        break;
      case "addKey":
        await this.addKey(message.key);
        break;
      case "deleteKey":
        await this.deleteKey(message.key);
        break;
      case "renameKey":
        await this.renameKey(message.from, message.to);
        break;
      case "addEnv":
        await this.addEnv();
        break;
      case "openJson":
        await vscode.commands.executeCommand(
          "vscode.openWith",
          vscode.Uri.parse(message.file),
          "default",
        );
        break;
      case "openEnv":
        await vscode.commands.executeCommand(
          "vscode.openWith",
          vscode.Uri.parse(message.file),
          ENV_EDITOR_VIEW_TYPE,
        );
        break;
      case "run":
        await this.run(vscode.Uri.parse(message.file));
        break;
    }
  }

  private async readText(uri: vscode.Uri): Promise<string> {
    // An open document may have unsaved changes: show those.
    const open = vscode.workspace.textDocuments.find(
      (doc) => doc.uri.toString() === uri.toString(),
    );
    if (open) {
      return open.getText();
    }
    return new TextDecoder().decode(await vscode.workspace.fs.readFile(uri));
  }

  private async load(): Promise<LoadedFile[]> {
    const entries = await vscode.workspace.fs.readDirectory(this.folder);
    const uris = entries
      .filter(([name, type]) => type === vscode.FileType.File && name.endsWith(".json"))
      .map(([name]) => vscode.Uri.joinPath(this.folder, name));
    const files = await Promise.all(
      uris.map(async (uri): Promise<LoadedFile> => {
        const parsed = parseEnv(await this.readText(uri));
        return parsed.ok
          ? { uri, name: envName(uri), values: parsed.values }
          : { uri, name: envName(uri), error: parsed.error };
      }),
    );
    return files.sort((a, b) => compareEnvNames(a.name, b.name));
  }

  private async refresh(): Promise<void> {
    this.files = await this.load();
    const valid = this.files.flatMap((file) => (file.values ? [file.values] : []));
    const keys = unionKeys(valid);
    const files: PageFile[] = this.files.map((file) => {
      const values: Record<string, string> = {};
      const kinds: Record<string, ValueKind> = {};
      for (const [key, value] of Object.entries(file.values ?? {})) {
        values[key] = formatValue(value);
        kinds[key] = kindOf(value);
      }
      return { file: file.uri.toString(), name: file.name, error: file.error, values, kinds };
    });
    const relative = vscode.workspace.asRelativePath(this.folder, true);
    void this.panel.webview.postMessage({
      type: "state",
      folder: relative === this.folder.fsPath ? path.basename(this.folder.fsPath) : relative,
      active: this.document.uri.toString(),
      canRun: this.folder.scheme === "file",
      keys,
      secrets: keys.filter(looksSecret),
      files,
    });
  }

  /** Rewrites one env file through its document, then saves it. */
  private edit(uri: vscode.Uri, change: (values: EnvValues) => EnvValues): Promise<void> {
    const task = this.queue.then(async () => {
      const doc = await vscode.workspace.openTextDocument(uri);
      const text = doc.getText();
      const parsed = parseEnv(text);
      if (!parsed.ok) {
        throw new Error(`${path.posix.basename(uri.path)} is not valid JSON: ${parsed.error}`);
      }
      const next = stringifyEnv(change(parsed.values), parsed.indent);
      if (next !== text) {
        const edit = new vscode.WorkspaceEdit();
        edit.replace(uri, new vscode.Range(doc.positionAt(0), doc.positionAt(text.length)), next);
        await vscode.workspace.applyEdit(edit);
      }
      if (doc.isDirty) {
        await doc.save();
      }
    });
    this.queue = task.catch(() => undefined);
    return task;
  }

  private validFiles(): (LoadedFile & { values: EnvValues })[] {
    return this.files.filter((file): file is LoadedFile & { values: EnvValues } =>
      Boolean(file.values),
    );
  }

  private async setCell(file: string, key: string, raw: string): Promise<void> {
    // When the key is missing here, keep the type it has in the other files.
    const like = [
      this.files.find((f) => f.uri.toString() === file)?.values?.[key],
      ...this.validFiles().map((f) => f.values[key]),
    ].find((value) => value !== undefined);
    await this.edit(vscode.Uri.parse(file), (values) =>
      setValue(values, key, coerceValue(raw, like)),
    );
  }

  private async addKey(key: string): Promise<void> {
    await Promise.all(
      this.validFiles()
        .filter((file) => !(key in file.values))
        .map((file) => this.edit(file.uri, (values) => setValue(values, key, ""))),
    );
  }

  private async deleteKey(key: string): Promise<void> {
    const holders = this.validFiles().filter((file) => key in file.values);
    const choice = await vscode.window.showWarningMessage(
      `Delete "${key}" from ${holders.map((f) => `${f.name}.json`).join(", ")}?`,
      { modal: true },
      "Delete",
    );
    if (choice !== "Delete") {
      return;
    }
    await Promise.all(holders.map((file) => this.edit(file.uri, (v) => deleteKey(v, key))));
  }

  private async renameKey(from: string, to: string): Promise<void> {
    if (!to || to === from) {
      return;
    }
    const holders = this.validFiles().filter((file) => from in file.values);
    const clash = holders.find((file) => to in file.values);
    if (clash) {
      vscode.window.showErrorMessage(`"${to}" already exists in ${clash.name}.json.`);
      await this.refresh();
      return;
    }
    await Promise.all(holders.map((file) => this.edit(file.uri, (v) => renameKey(v, from, to))));
  }

  private async addEnv(): Promise<void> {
    const current = envName(this.document.uri);
    const taken = new Set(this.files.map((file) => file.name.toLowerCase()));
    const name = await vscode.window.showInputBox({
      title: "New environment",
      prompt: `Creates a copy of ${current}.json in this folder.`,
      placeHolder: "staging",
      validateInput: (value) => {
        const trimmed = value.trim().replace(/\.json$/i, "");
        if (!trimmed) {
          return "Enter a name.";
        }
        if (/[\\/:*?"<>|]/.test(trimmed)) {
          return "Use a name without slashes or special characters.";
        }
        return taken.has(trimmed.toLowerCase()) ? `${trimmed}.json already exists.` : undefined;
      },
    });
    if (!name) {
      return;
    }
    const target = vscode.Uri.joinPath(this.folder, `${name.trim().replace(/\.json$/i, "")}.json`);
    const parsed = parseEnv(this.document.getText());
    const text = parsed.ok ? stringifyEnv(parsed.values, parsed.indent) : "{}\n";
    await vscode.workspace.fs.writeFile(target, new TextEncoder().encode(text));
    await this.refresh();
  }

  private async run(uri: vscode.Uri): Promise<void> {
    const root = vscode.Uri.joinPath(this.folder, "..");
    const flutter = await resolveFlutterPath();
    const file = path.relative(root.fsPath, uri.fsPath);
    const terminal = vscode.window.createTerminal({
      name: `Flutter (${envName(uri)})`,
      cwd: root,
    });
    terminal.show();
    terminal.sendText(`${quoteArg(flutter)} run --dart-define-from-file=${quoteArg(file)}`);
  }

  private showError(error: unknown): void {
    vscode.window.showErrorMessage(error instanceof Error ? error.message : String(error));
    void this.refresh().catch(() => undefined);
  }
}

export function registerEnvEditor(context: vscode.ExtensionContext): vscode.Disposable[] {
  return [
    vscode.window.registerCustomEditorProvider(
      ENV_EDITOR_VIEW_TYPE,
      new EnvEditorProvider(context.extensionUri),
      { webviewOptions: { retainContextWhenHidden: false } },
    ),
    vscode.commands.registerCommand(CMD_ENV_OPEN_VIEW, (uri?: vscode.Uri) => {
      const target = uri ?? vscode.window.activeTextEditor?.document.uri;
      if (target) {
        void vscode.commands.executeCommand("vscode.openWith", target, ENV_EDITOR_VIEW_TYPE);
      }
    }),
  ];
}
