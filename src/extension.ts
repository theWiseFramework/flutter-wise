import * as vscode from "vscode";
import { registerDevices } from "./devices";
import { registerIcons } from "./icons/vscodeIcons";
import { registerNewProject } from "./newProject/panel";
import { FlutterWiseSettingsWebviewProvider } from "./sidebar/settings/webviewProvider";

export function activate(context: vscode.ExtensionContext) {
  context.subscriptions.push(...registerDevices(context));
  context.subscriptions.push(...registerNewProject(context));

  // Each entry is one switch in the Settings view.
  const settingsWebviewProvider = new FlutterWiseSettingsWebviewProvider([
    registerIcons(context),
  ]);
  context.subscriptions.push(
    settingsWebviewProvider,
    vscode.window.registerWebviewViewProvider(
      "flutterWiseSettingsView",
      settingsWebviewProvider,
    ),
  );
}

export function deactivate() {}
