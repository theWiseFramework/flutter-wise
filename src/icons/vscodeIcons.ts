import * as fs from "node:fs/promises";
import * as path from "node:path";
import * as vscode from "vscode";
import {
  defaultIconParentDir,
  fileAssociations,
  folderAssociations,
  iconCopies,
  isOurAssociation,
  isOurIconFile,
  mergeAssociations,
  withoutOurs,
  type VsiconsAssociation,
} from "./associations";
import type { ToggleSetting } from "../sidebar/settings/types";

const VSCODE_ICONS_ID = "vscode-icons-team.vscode-icons";
const VSCODE_ICONS_THEME = "vscode-icons";
const CUSTOM_ICONS_DIR = "vsicons-custom-icons";
const FILES_KEY = "associations.files";
const FOLDERS_KEY = "associations.folders";

const CMD_APPLY = "flutterWise.icons.apply";
const CMD_REMOVE = "flutterWise.icons.remove";

const STATE_VERSION = "icons.appliedVersion";

function readGlobal(key: string): VsiconsAssociation[] {
  const value = vscode.workspace
    .getConfiguration("vsicons")
    .inspect<VsiconsAssociation[]>(key)?.globalValue;
  return Array.isArray(value) ? value : [];
}

async function writeGlobal(
  key: string,
  value: VsiconsAssociation[],
): Promise<void> {
  if (JSON.stringify(value) === JSON.stringify(readGlobal(key))) {
    return;
  }
  await vscode.workspace
    .getConfiguration("vsicons")
    .update(
      key,
      value.length > 0 ? value : undefined,
      vscode.ConfigurationTarget.Global,
    );
}

function isApplied(): boolean {
  return [FILES_KEY, FOLDERS_KEY].some((key) =>
    readGlobal(key).some(isOurAssociation),
  );
}

/** Uses the folder the user configured for vscode-icons, or its default. */
function customIconsDir(): string {
  const configured = vscode.workspace
    .getConfiguration("vsicons")
    .get<string>("customIconFolderPath", "")
    .trim();

  if (configured && !path.isAbsolute(configured)) {
    throw new Error(
      '"vsicons.customIconFolderPath" is a relative path. Make it absolute or clear it, then try again.',
    );
  }

  return path.join(
    configured || defaultIconParentDir(vscode.env.appName),
    CUSTOM_ICONS_DIR,
  );
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

/**
 * vscode-icons doesn't finish activating until its welcome or "new version"
 * notification is closed, so never wait on it indefinitely.
 */
async function waitBriefly(task: Thenable<unknown> | undefined): Promise<void> {
  await Promise.race([task, sleep(3000)]);
}

async function regenerate(): Promise<void> {
  // vscode-icons also regenerates by itself when its settings change. Let that
  // finish first so that an older result can't overwrite the final one.
  await sleep(1000);
  await waitBriefly(
    vscode.commands.executeCommand("vscode-icons.regenerateIcons"),
  );
}

async function listOurIconFiles(dir: string): Promise<string[]> {
  try {
    return (await fs.readdir(dir)).filter(isOurIconFile);
  } catch {
    return [];
  }
}

async function applyIcons(context: vscode.ExtensionContext): Promise<void> {
  await waitBriefly(
    vscode.extensions.getExtension(VSCODE_ICONS_ID)?.activate(),
  );

  // Copy before changing settings, so the icons exist when vscode-icons looks.
  const dir = customIconsDir();
  await fs.mkdir(dir, { recursive: true });
  const copies = iconCopies();
  await Promise.all(
    copies.map(({ asset, target }) =>
      fs.copyFile(
        context.asAbsolutePath(path.join("assets", "icons", asset)),
        path.join(dir, target),
      ),
    ),
  );

  await writeGlobal(
    FILES_KEY,
    mergeAssociations(readGlobal(FILES_KEY), fileAssociations()),
  );
  await writeGlobal(
    FOLDERS_KEY,
    mergeAssociations(readGlobal(FOLDERS_KEY), folderAssociations()),
  );
  await regenerate();

  // Drop icons that an earlier version shipped and this one doesn't.
  const current = new Set(copies.map(({ target }) => target));
  const stale = (await listOurIconFiles(dir)).filter((f) => !current.has(f));
  await Promise.all(stale.map((f) => fs.rm(path.join(dir, f), { force: true })));

  await context.globalState.update(
    STATE_VERSION,
    context.extension.packageJSON.version,
  );
}

async function removeIcons(context: vscode.ExtensionContext): Promise<void> {
  const dir = customIconsDir();
  await writeGlobal(FILES_KEY, withoutOurs(readGlobal(FILES_KEY)));
  await writeGlobal(FOLDERS_KEY, withoutOurs(readGlobal(FOLDERS_KEY)));

  if (vscode.extensions.getExtension(VSCODE_ICONS_ID)) {
    await regenerate();
  }

  const files = await listOurIconFiles(dir);
  await Promise.all(files.map((f) => fs.rm(path.join(dir, f), { force: true })));
  await context.globalState.update(STATE_VERSION, undefined);
}

/** Returns true when vscode-icons is available in this window. */
function ensureVscodeIcons(): boolean {
  if (vscode.env.remoteName) {
    vscode.window.showWarningMessage(
      "Flutter Wise: run this command from a local window, where vscode-icons runs.",
    );
    return false;
  }
  if (vscode.extensions.getExtension(VSCODE_ICONS_ID)) {
    return true;
  }

  // Not awaited, so the switch goes back to off right away.
  void run(offerVscodeIcons);
  return false;
}

async function offerVscodeIcons(): Promise<void> {
  const choice = await vscode.window.showInformationMessage(
    "Flutter Wise icons are added to the vscode-icons theme, which isn't installed or enabled.",
    "Show vscode-icons",
  );
  if (choice) {
    await vscode.commands.executeCommand("extension.open", VSCODE_ICONS_ID);
  }
}

function currentIconTheme(): string | undefined {
  return vscode.workspace.getConfiguration("workbench").get<string>("iconTheme");
}

async function turnOn(context: vscode.ExtensionContext): Promise<void> {
  if (!ensureVscodeIcons()) {
    return;
  }
  await exclusive(() => applyIcons(context));

  if (currentIconTheme() !== VSCODE_ICONS_THEME) {
    // Not awaited: the icons are on, whatever the user answers.
    void run(offerVscodeIconsTheme);
  }
}

async function offerVscodeIconsTheme(): Promise<void> {
  const choice = await vscode.window.showInformationMessage(
    "Flutter Wise icons were added to vscode-icons, but it isn't your active icon theme.",
    "Use vscode-icons",
  );
  if (choice) {
    await vscode.workspace
      .getConfiguration("workbench")
      .update(
        "iconTheme",
        VSCODE_ICONS_THEME,
        vscode.ConfigurationTarget.Global,
      );
  }
}

/** Refreshes icons that are on after an update or settings sync. */
async function refreshOnStartup(
  context: vscode.ExtensionContext,
): Promise<void> {
  if (
    vscode.env.remoteName ||
    !vscode.extensions.getExtension(VSCODE_ICONS_ID) ||
    !isApplied()
  ) {
    return;
  }

  const present = new Set(await listOurIconFiles(customIconsDir()));
  const upToDate =
    context.globalState.get(STATE_VERSION) ===
      context.extension.packageJSON.version &&
    iconCopies().every(({ target }) => present.has(target));
  if (!upToDate) {
    await applyIcons(context);
  }
}

let pending: Promise<unknown> = Promise.resolve();

/** Runs one change at a time, so the startup refresh can't overlap a toggle. */
function exclusive(task: () => Promise<void>): Promise<void> {
  const result = pending.then(task);
  pending = result.catch(() => undefined);
  return result;
}

async function run(task: () => Promise<void>): Promise<void> {
  try {
    await task();
  } catch (error) {
    const reason = error instanceof Error ? error.message : String(error);
    vscode.window.showErrorMessage(`Flutter Wise icons: ${reason}`);
  }
}

export function registerIcons(context: vscode.ExtensionContext): ToggleSetting {
  const changed = new vscode.EventEmitter<void>();
  const setOn = (on: boolean) =>
    run(() =>
      on ? turnOn(context) : exclusive(() => removeIcons(context)),
    );

  context.subscriptions.push(
    changed,
    vscode.workspace.onDidChangeConfiguration((event) => {
      if (
        event.affectsConfiguration("vsicons.associations") ||
        event.affectsConfiguration("workbench.iconTheme")
      ) {
        changed.fire();
      }
    }),
    vscode.extensions.onDidChange(() => changed.fire()),
    vscode.commands.registerCommand(CMD_APPLY, () => setOn(true)),
    vscode.commands.registerCommand(CMD_REMOVE, () => setOn(false)),
  );
  void run(() => exclusive(() => refreshOnStartup(context)));

  return {
    id: "icons",
    label: "Flutter icons",
    description: "Add Flutter Wise icons to the vscode-icons theme.",
    isOn: isApplied,
    note: () => {
      if (
        !vscode.env.remoteName &&
        !vscode.extensions.getExtension(VSCODE_ICONS_ID)
      ) {
        return "Needs the vscode-icons extension.";
      }
      return isApplied() && currentIconTheme() !== VSCODE_ICONS_THEME
        ? "vscode-icons isn't your active icon theme."
        : undefined;
    },
    setOn,
    onDidChange: changed.event,
  };
}
