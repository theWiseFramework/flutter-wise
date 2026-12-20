import type * as vscode from "vscode";

/** One on/off row in the Settings view. */
export type ToggleSetting = {
  id: string;
  label: string;
  description: string;
  isOn(): boolean;
  /** Extra line shown under the description, such as a missing requirement. */
  note?(): string | undefined;
  /** Handles its own errors. The view re-reads `isOn` afterwards. */
  setOn(on: boolean): Promise<void>;
  onDidChange?: vscode.Event<void>;
};

export type SettingsViewItem = {
  id: string;
  label: string;
  description: string;
  note?: string;
  on: boolean;
  busy: boolean;
};

export type SettingsWebviewMessage =
  | { type: "ready" }
  | { type: "toggle"; id: string; on: boolean };
