import * as path from "node:path";
import * as vscode from "vscode";
import { resolveFlutterPath } from "../core/flutterPath";
import { detectIndent, stringifyEnv } from "../env/envFile";
import { quoteArg } from "../launch/flutterConfig";
import { createNonce } from "../sidebar/shared/webview";
import {
  deleteMessage,
  descriptionOf,
  localeOf,
  messageKeys,
  parseL10nYaml,
  placeholderProblems,
  placeholdersOf,
  renameMessage,
  setDescription,
  setMessage,
  validKey,
  type ArbValues,
} from "./arb";
import { getTranslationsHtml } from "./html";

export const TRANSLATIONS_VIEW_TYPE = "flutterWise.translationsEditor";

type PageMessage =
  | { type: "ready" }
  | { type: "set"; file: string; key: string; value: string }
  | { type: "describe"; key: string; value: string }
  | { type: "addKey"; key: string; value: string }
  | { type: "deleteKey"; key: string }
  | { type: "renameKey"; from: string; to: string }
  | { type: "addLocale" }
  | { type: "openJson"; file: string }
  | { type: "generate" };

type LoadedFile = { uri: vscode.Uri; name: string; values?: ArbValues; error?: string };

async function readText(uri: vscode.Uri): Promise<string | undefined> {
  const open = vscode.workspace.textDocuments.find((doc) => doc.uri.toString() === uri.toString());
  if (open) {
    return open.getText();
  }
  try {
    return new TextDecoder().decode(await vscode.workspace.fs.readFile(uri));
  } catch {
    return undefined;
  }
}

function parseArb(text: string): { values?: ArbValues; error?: string } {
  try {
    const value = text.trim() ? JSON.parse(text) : {};
    if (typeof value !== "object" || value === null || Array.isArray(value)) {
      return { error: "The file must contain a JSON object." };
    }
    return { values: value };
  } catch (error) {
    return { error: error instanceof Error ? error.message : String(error) };
  }
}

/** The nearest folder above `start` with a pubspec.yaml. */
async function projectRoot(start: vscode.Uri): Promise<vscode.Uri | undefined> {
  let dir = start;
  for (let i = 0; i < 8; i++) {
    try {
      await vscode.workspace.fs.stat(vscode.Uri.joinPath(dir, "pubspec.yaml"));
      return dir;
    } catch {
      const parent = vscode.Uri.joinPath(dir, "..");
      if (parent.path === dir.path) {
        return undefined;
      }
      dir = parent;
    }
  }
  return undefined;
}

class TranslationsProvider implements vscode.CustomTextEditorProvider {
  constructor(private readonly extensionUri: vscode.Uri) {}

  resolveCustomTextEditor(document: vscode.TextDocument, panel: vscode.WebviewPanel): void {
    const session = new TranslationsSession(this.extensionUri, document, panel);
    panel.onDidDispose(() => session.dispose());
  }
}

/**
 * Shows every ARB file in the opened file's folder as one table: messages as
 * rows, languages as columns, the template first. Edits are saved at once.
 */
class TranslationsSession implements vscode.Disposable {
  private readonly folder: vscode.Uri;
  private readonly disposables: vscode.Disposable[] = [];
  private files: LoadedFile[] = [];
  private template?: LoadedFile;
  private root?: vscode.Uri;
  private refreshTimer?: ReturnType<typeof setTimeout>;
  private queue: Promise<void> = Promise.resolve();

  constructor(
    extensionUri: vscode.Uri,
    private readonly document: vscode.TextDocument,
    private readonly panel: vscode.WebviewPanel,
  ) {
    this.folder = vscode.Uri.joinPath(document.uri, "..");
    const media = vscode.Uri.joinPath(extensionUri, "media");
    panel.webview.options = { enableScripts: true, localResourceRoots: [media] };
    const uri = (file: string) => panel.webview.asWebviewUri(vscode.Uri.joinPath(media, file)).toString();
    panel.webview.html = getTranslationsHtml({
      nonce: createNonce(),
      cspSource: panel.webview.cspSource,
      styleUri: uri("translations.css"),
      scriptUri: uri("translations.js"),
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
      const watcher = vscode.workspace.createFileSystemWatcher(new vscode.RelativePattern(this.folder, "*.arb"));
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
    return uri.path.endsWith(".arb") && path.posix.dirname(uri.path) === this.folder.path;
  }

  private scheduleRefresh(): void {
    clearTimeout(this.refreshTimer);
    this.refreshTimer = setTimeout(() => this.refresh().catch((error) => this.showError(error)), 80);
  }

  private async onMessage(message: PageMessage): Promise<void> {
    switch (message.type) {
      case "ready":
        await this.refresh();
        break;
      case "set":
        await this.edit(vscode.Uri.parse(message.file), (values) =>
          setMessage(values, message.key, message.value, this.templateKeys()),
        );
        break;
      case "describe":
        if (this.template) {
          await this.edit(this.template.uri, (values) => setDescription(values, message.key, message.value.trim()));
        }
        break;
      case "addKey":
        await this.addKey(message.key.trim(), message.value);
        break;
      case "deleteKey":
        await this.deleteKey(message.key);
        break;
      case "renameKey":
        await this.renameKey(message.from, message.to.trim());
        break;
      case "addLocale":
        await this.addLocale();
        break;
      case "openJson":
        await vscode.commands.executeCommand("vscode.openWith", vscode.Uri.parse(message.file), "default");
        break;
      case "generate":
        await this.generate();
        break;
    }
  }

  private templateKeys(): string[] {
    return this.template?.values ? messageKeys(this.template.values) : [];
  }

  private async load(): Promise<void> {
    this.root ??= await projectRoot(this.folder);
    let templateName = "app_en.arb";
    if (this.root) {
      const yaml = await readText(vscode.Uri.joinPath(this.root, "l10n.yaml"));
      if (yaml !== undefined) {
        templateName = parseL10nYaml(yaml).templateFile;
      }
    }
    const entries = await vscode.workspace.fs.readDirectory(this.folder);
    const files = await Promise.all(
      entries
        .filter(([name, type]) => type === vscode.FileType.File && name.endsWith(".arb"))
        .map(async ([name]): Promise<LoadedFile> => {
          const uri = vscode.Uri.joinPath(this.folder, name);
          return { uri, name, ...parseArb((await readText(uri)) ?? "") };
        }),
    );
    // The template, else an English file, else the first.
    this.template =
      files.find((f) => f.name === templateName) ??
      files.find((f) => f.values && /^en([_-]|$)/.test(localeOf(f.name, f.values))) ??
      files[0];
    const localeName = (f: LoadedFile) => localeOf(f.name, f.values ?? {});
    this.files = files.sort((a, b) =>
      a === this.template ? -1 : b === this.template ? 1 : localeName(a).localeCompare(localeName(b)),
    );
  }

  private async refresh(): Promise<void> {
    await this.load();
    const template = this.template?.values ?? {};
    const keys = [...messageKeys(template)];
    for (const file of this.files) {
      for (const key of messageKeys(file.values ?? {})) {
        if (!keys.includes(key)) {
          keys.push(key);
        }
      }
    }
    const descriptions: Record<string, string> = {};
    const placeholders: Record<string, string[]> = {};
    for (const key of keys) {
      descriptions[key] = descriptionOf(template, key);
      const message = template[key];
      placeholders[key] = typeof message === "string" ? placeholdersOf(message) : [];
    }

    void this.panel.webview.postMessage({
      type: "state",
      folder: vscode.workspace.asRelativePath(this.folder, true),
      active: this.document.uri.toString(),
      canGenerate: Boolean(this.root) && this.folder.scheme === "file",
      keys,
      descriptions,
      placeholders,
      files: this.files.map((file) => {
        const values: Record<string, string> = {};
        const problems: Record<string, { missing: string[]; extra: string[] }> = {};
        for (const key of messageKeys(file.values ?? {})) {
          const value = file.values![key];
          values[key] = typeof value === "string" ? value : JSON.stringify(value);
          const source = template[key];
          if (file !== this.template && typeof source === "string" && typeof value === "string" && value) {
            const problem = placeholderProblems(source, value);
            if (problem.missing.length || problem.extra.length) {
              problems[key] = problem;
            }
          }
        }
        return {
          file: file.uri.toString(),
          name: file.name,
          locale: localeOf(file.name, file.values ?? {}),
          template: file === this.template,
          error: file.error,
          values,
          problems,
        };
      }),
    });
  }

  private edit(uri: vscode.Uri, change: (values: ArbValues) => ArbValues): Promise<void> {
    const task = this.queue.then(async () => {
      const doc = await vscode.workspace.openTextDocument(uri);
      const text = doc.getText();
      const parsed = parseArb(text);
      if (!parsed.values) {
        throw new Error(`${path.posix.basename(uri.path)} is not valid JSON: ${parsed.error}`);
      }
      const next = stringifyEnv(change(parsed.values), text.trim() ? detectIndent(text) : 2);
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

  private valid(): (LoadedFile & { values: ArbValues })[] {
    return this.files.filter((f): f is LoadedFile & { values: ArbValues } => Boolean(f.values));
  }

  private async addKey(key: string, value: string): Promise<void> {
    if (!validKey(key)) {
      vscode.window.showErrorMessage(`"${key}" can't be a message name: start with a lowercase letter, then letters, digits or _.`);
      return;
    }
    if (!this.template?.values) {
      return;
    }
    if (key in this.template.values) {
      vscode.window.showErrorMessage(`"${key}" already exists.`);
      return;
    }
    await this.edit(this.template.uri, (values) => setMessage(values, key, value));
  }

  private async deleteKey(key: string): Promise<void> {
    const holders = this.valid().filter((f) => key in f.values);
    const choice = await vscode.window.showWarningMessage(
      `Delete "${key}" from ${holders.length} ${holders.length === 1 ? "language" : "languages"}?`,
      { modal: true },
      "Delete",
    );
    if (choice) {
      await Promise.all(holders.map((f) => this.edit(f.uri, (v) => deleteMessage(v, key))));
    }
  }

  private async renameKey(from: string, to: string): Promise<void> {
    if (!to || to === from) {
      return;
    }
    if (!validKey(to)) {
      vscode.window.showErrorMessage(`"${to}" can't be a message name: start with a lowercase letter, then letters, digits or _.`);
      await this.refresh();
      return;
    }
    const holders = this.valid().filter((f) => from in f.values);
    const clash = holders.find((f) => to in f.values);
    if (clash) {
      vscode.window.showErrorMessage(`"${to}" already exists in ${clash.name}.`);
      await this.refresh();
      return;
    }
    await Promise.all(holders.map((f) => this.edit(f.uri, (v) => renameMessage(v, from, to))));
    const choice = await vscode.window.showInformationMessage(
      `Renamed "${from}" to "${to}". Code that uses AppLocalizations.${from} needs updating too.`,
      "Find uses",
    );
    if (choice) {
      await vscode.commands.executeCommand("workbench.action.findInFiles", { query: `.${from}`, filesToInclude: "*.dart" });
    }
  }

  private async addLocale(): Promise<void> {
    const taken = new Set(this.files.map((f) => localeOf(f.name, f.values ?? {}).toLowerCase()));
    const locale = await vscode.window.showInputBox({
      title: "Add a language",
      prompt: "A locale code: fr, es, sw, pt_BR, zh_Hant…",
      placeHolder: "fr",
      validateInput: (value) => {
        const code = value.trim().replace(/-/g, "_");
        if (!/^[a-z]{2,3}(_[A-Za-z]{4})?(_[A-Z]{2}|_\d{3})?$/.test(code)) {
          return "Use a locale code like fr, pt_BR or zh_Hant.";
        }
        return taken.has(code.toLowerCase()) ? `${code} already exists.` : undefined;
      },
    });
    if (!locale) {
      return;
    }
    const code = locale.trim().replace(/-/g, "_");
    // app_en.arb → app_fr.arb
    const templateName = this.template?.name ?? "app_en.arb";
    const templateLocale = this.template?.values ? localeOf(templateName, this.template.values) : "en";
    const prefix = templateName.endsWith(`${templateLocale}.arb`)
      ? templateName.slice(0, -`${templateLocale}.arb`.length)
      : "app_";
    const target = vscode.Uri.joinPath(this.folder, `${prefix}${code}.arb`);
    await vscode.workspace.fs.writeFile(target, new TextEncoder().encode(stringifyEnv({ "@@locale": code }, 2)));
    await this.refresh();
  }

  private async generate(): Promise<void> {
    if (!this.root) {
      return;
    }
    const flutter = await resolveFlutterPath();
    const terminal = vscode.window.createTerminal({ name: "flutter gen-l10n", cwd: this.root });
    terminal.show();
    terminal.sendText(`${quoteArg(flutter)} gen-l10n`);
  }

  private showError(error: unknown): void {
    vscode.window.showErrorMessage(error instanceof Error ? error.message : String(error));
    void this.refresh().catch(() => undefined);
  }
}

export function registerTranslations(context: vscode.ExtensionContext): vscode.Disposable[] {
  return [
    vscode.window.registerCustomEditorProvider(TRANSLATIONS_VIEW_TYPE, new TranslationsProvider(context.extensionUri)),
  ];
}
