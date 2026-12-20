import * as fs from "node:fs/promises";
import * as path from "node:path";
import type { ExecResult } from "../core/exec";

/** The Android app in phone-helper/, which turns Wireless debugging on and off. */
const PACKAGE = "com.wiseframework.flutterhelper";
const TILE = `${PACKAGE}/.DebuggingTile`;
const PERMISSION = "android.permission.WRITE_SECURE_SETTINGS";

export type HelperStatus = "missing" | "outdated" | "installed";
/** Runs adb for one phone. */
type Adb = (...args: string[]) => Promise<ExecResult>;

export class HelperApp {
  /** Made by `npm run build:helper`. */
  constructor(private readonly folder: string) {}

  private get apk(): string {
    return path.join(this.folder, "helper.apk");
  }

  /** Undefined when this copy of the extension was built without the app. */
  private async bundledVersion(): Promise<number | undefined> {
    const info = path.join(this.folder, "helper.json");
    return fs
      .readFile(info, "utf8")
      .then((json) => (JSON.parse(json) as { versionCode: number }).versionCode)
      .catch(() => undefined);
  }

  async status(adb: Adb): Promise<HelperStatus | undefined> {
    const bundled = await this.bundledVersion();
    const result = await adb("shell", "dumpsys", "package", PACKAGE);
    if (!bundled || result.code !== 0) {
      return undefined;
    }
    return helperStatus(result.stdout, bundled);
  }

  /** Returns what went wrong, or undefined. */
  async install(adb: Adb): Promise<string | undefined> {
    const install = await adb("install", "-r", this.apk);
    if (install.code !== 0) {
      return installProblem(install.stderr + install.stdout);
    }
    const grant = await adb("shell", "pm", "grant", PACKAGE, PERMISSION);
    if (grant.code !== 0) {
      return 'The app is installed, but the phone refused its permission. In Developer options, turn on "USB debugging (Security settings)" or "Disable permission monitoring", then try again.';
    }
    // Only a convenience, and not every version of Android has it.
    await adb("shell", "cmd", "statusbar", "add-tile", TILE);
    return undefined;
  }
}

export function helperStatus(dumpsys: string, bundled: number): HelperStatus {
  const version = /versionCode=(\d+)/.exec(dumpsys)?.[1];
  if (!version || !dumpsys.includes(`${PERMISSION}: granted=true`)) {
    return "missing";
  }
  return Number(version) < bundled ? "outdated" : "installed";
}

export function installProblem(output: string): string {
  const code = /INSTALL_[A-Z_]+/.exec(output)?.[0];
  switch (code) {
    case "INSTALL_FAILED_UPDATE_INCOMPATIBLE":
      return "The phone has a copy of the app from another source. Uninstall Flutter Wise Helper on the phone, then try again.";
    case "INSTALL_FAILED_USER_RESTRICTED":
      return 'The phone blocked it. Accept the prompt on the phone, or turn on "Install via USB" in Developer options, then try again.';
    case "INSTALL_FAILED_VERSION_DOWNGRADE":
      return "The phone already has a newer version of the app.";
    case "INSTALL_FAILED_OLDER_SDK":
      return "The app needs Android 11 or newer.";
    default:
      return code ?? (output.trim().split("\n").pop() || "adb couldn't install the app.");
  }
}
