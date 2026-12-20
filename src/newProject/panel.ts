import * as fs from "node:fs/promises";
import * as os from "node:os";
import * as vscode from "vscode";
import { commandExists, execCmd } from "../core/exec";
import { resolveFlutterPath } from "../core/flutterPath";
import { createNonce } from "../sidebar/shared/webview";
import {
  buildCreateCommand,
  formatCommand,
  type CreateCommand,
  type FormErrors,
  type NewProjectForm,
} from "./createArgs";
import { getNewProjectHtml } from "./html";

export const CMD_NEW_PROJECT = "flutterWise.newProject.open";
const VIEW_ID = "flutterWiseNewProjectView";

type PageMessage =
  | { type: "ready" }
  | { type: "pickFolder"; folder: string }
  | { type: "change"; form: NewProjectForm }
  | { type: "create"; form: NewProjectForm };

type Status = { kind: "idle" | "busy" | "success" | "error"; text: string };

const IDLE: Status = { kind: "idle", text: "" };

/** The full-page New Flutter Project form. At most one is open. */
class NewProjectPanel implements vscode.Disposable {
  private panel?: vscode.WebviewPanel;
  // Kept here rather than in the page: the page is unloaded while its tab is
  // hidden, and a project can still be creating after the tab is closed.
  private status = IDLE;
  private readonly output = vscode.window.createOutputChannel(
    "Flutter Wise: New Project",
  );

  constructor(private readonly extensionUri: vscode.Uri) {}

  dispose(): void {
    this.panel?.dispose();
    this.output.dispose();
  }

  show(): void {
    if (this.panel) {
      this.panel.reveal();
      return;
    }

    const media = vscode.Uri.joinPath(this.extensionUri, "media");
    const icons = vscode.Uri.joinPath(this.extensionUri, "assets", "icons");
    const panel = vscode.window.createWebviewPanel(
      "flutterWise.newProject",
      "New Flutter Project",
      vscode.ViewColumn.Active,
      { enableScripts: true, localResourceRoots: [media, icons] },
    );
    this.panel = panel;
    panel.iconPath = vscode.Uri.joinPath(
      this.extensionUri,
      "assets",
      "product",
      "logo.png",
    );

    panel.onDidDispose(() => {
      this.panel = undefined;
      if (this.status.kind !== "busy") {
        this.status = IDLE;
      }
    });
    panel.webview.onDidReceiveMessage((message: PageMessage) =>
      this.onMessage(message),
    );

    const uri = (root: vscode.Uri, file: string) =>
      panel.webview.asWebviewUri(vscode.Uri.joinPath(root, file)).toString();
    panel.webview.html = getNewProjectHtml({
      nonce: createNonce(),
      cspSource: panel.webview.cspSource,
      styleUri: uri(media, "newProject.css"),
      scriptUri: uri(media, "newProject.js"),
      iconUri: (file) => uri(icons, file),
    });
  }

  private async onMessage(message: PageMessage): Promise<void> {
    switch (message.type) {
      case "ready":
        this.post({
          type: "init",
          defaultFolder:
            vscode.workspace.workspaceFolders?.[0]?.uri.fsPath ?? os.homedir(),
        });
        this.setStatus(this.status);
        break;
      case "pickFolder":
        await this.pickFolder(message.folder.trim());
        break;
      case "change":
        this.postPreview(buildCreateCommand(message.form));
        break;
      case "create":
        await this.create(message.form);
        break;
    }
  }

  private post(message: object): void {
    void this.panel?.webview.postMessage(message);
  }

  private postPreview(command: CreateCommand, submitted = false): void {
    this.post({
      type: "preview",
      command: formatCommand(command.args),
      errors: command.errors,
      submitted,
    });
  }

  private setStatus(status: Status): void {
    this.status = status;
    this.post({ type: "status", status });
  }

  private async pickFolder(current: string): Promise<void> {
    const selected = await vscode.window.showOpenDialog({
      canSelectFiles: false,
      canSelectFolders: true,
      canSelectMany: false,
      defaultUri: current ? vscode.Uri.file(current) : undefined,
      openLabel: "Select Parent Folder",
    });
    if (selected?.[0]) {
      this.post({ type: "setFolder", folder: selected[0].fsPath });
    }
  }

  private async create(form: NewProjectForm): Promise<void> {
    if (this.status.kind === "busy") {
      return;
    }
    // Set before the first await, so a double click can't start two.
    this.setStatus({ kind: "busy", text: "Creating project…" });

    try {
      const command = buildCreateCommand(form);
      const { errors, args, parentFolder, targetPath } = command;
      Object.assign(errors, await checkFolders(command));
      if (Object.keys(errors).length > 0) {
        this.setStatus(IDLE);
        this.postPreview(command, true);
        return;
      }

      const flutter = await resolveFlutterPath();
      if (!(await commandExists(flutter))) {
        this.fail(
          'Flutter SDK was not found. Ensure "flutter" is available in PATH or configured in VS Code settings.',
        );
        return;
      }

      this.output.clear();
      this.output.appendLine(`$ ${flutter} ${args.join(" ")}`);
      const result = await vscode.window.withProgress(
        {
          location: vscode.ProgressLocation.Notification,
          title: "Flutter Wise: Creating new Flutter project",
        },
        () => execCmd(flutter, args, parentFolder),
      );
      for (const text of [result.stdout.trim(), result.stderr.trim()]) {
        if (text) {
          this.output.appendLine(text);
        }
      }

      if (result.code !== 0) {
        this.output.show(true);
        this.fail(
          `Flutter create failed (exit code ${result.code}). Check the output for details.`,
        );
        return;
      }

      this.setStatus({
        kind: "success",
        text: `Project created at ${targetPath}`,
      });
      await vscode.commands.executeCommand(
        "vscode.openFolder",
        vscode.Uri.file(targetPath),
        true,
      );
    } catch (error) {
      this.fail(error instanceof Error ? error.message : String(error));
    }
  }

  private fail(text: string): void {
    this.setStatus({ kind: "error", text });
    // The tab may be hidden or closed by now.
    vscode.window.showErrorMessage(text);
  }
}

async function checkFolders(command: CreateCommand): Promise<FormErrors> {
  const { errors, parentFolder, targetPath } = command;
  if (errors.folder) {
    return {};
  }
  const parent = await fs.stat(parentFolder).catch(() => undefined);
  if (!parent?.isDirectory()) {
    return { folder: "This folder doesn't exist." };
  }
  if (!errors.folderName) {
    const target = await fs.stat(targetPath).catch(() => undefined);
    if (target) {
      return { folderName: "This folder already exists. Choose another name." };
    }
  }
  return {};
}

export function registerNewProject(
  context: vscode.ExtensionContext,
): vscode.Disposable[] {
  const panel = new NewProjectPanel(context.extensionUri);
  return [
    panel,
    vscode.commands.registerCommand(CMD_NEW_PROJECT, () => panel.show()),
    // Always empty, so VS Code shows the button from `viewsWelcome`.
    vscode.window.registerTreeDataProvider<never>(VIEW_ID, {
      getChildren: () => [],
      getTreeItem: (item) => item,
    }),
  ];
}
