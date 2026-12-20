import * as fs from "node:fs/promises";
import * as os from "node:os";
import * as path from "node:path";
import * as vscode from "vscode";

function sdkRoots(): string[] {
  const home = os.homedir();
  const setting = (section: string) =>
    vscode.workspace.getConfiguration(section).get<string>("androidSdkPath");
  const defaults: Partial<Record<NodeJS.Platform, string>> = {
    darwin: path.join(home, "Library", "Android", "sdk"),
    linux: path.join(home, "Android", "Sdk"),
    win32: path.join(
      process.env.LOCALAPPDATA ?? path.join(home, "AppData", "Local"),
      "Android",
      "Sdk",
    ),
  };

  return [
    process.env.ANDROID_SDK_ROOT,
    process.env.ANDROID_HOME,
    setting("android"),
    setting("flutter"),
    defaults[process.platform],
  ].filter((root): root is string => Boolean(root));
}

/** Finds an SDK tool in the known SDK folders, then in PATH. */
async function resolveSdkTool(
  folder: string,
  name: string,
): Promise<string | undefined> {
  const file = process.platform === "win32" ? `${name}.exe` : name;
  const candidates = [
    ...sdkRoots().map((root) => path.join(root, folder, file)),
    ...(process.env.PATH ?? "")
      .split(path.delimiter)
      .filter(Boolean)
      .map((dir) => path.join(dir, file)),
  ];

  for (const candidate of candidates) {
    const stat = await fs.stat(candidate).catch(() => undefined);
    if (stat?.isFile()) {
      return candidate;
    }
  }
  return undefined;
}

export const resolveAdbPath = () => resolveSdkTool("platform-tools", "adb");
export const resolveEmulatorPath = () => resolveSdkTool("emulator", "emulator");
