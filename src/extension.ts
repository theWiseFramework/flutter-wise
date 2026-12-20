import * as vscode from "vscode";
import { registerDevices } from "./devices";
import { registerIcons } from "./icons/vscodeIcons";
import { registerNewProject } from "./newProject/panel";
import { FlutterWiseSidebarProvider } from "./sidebar/home/webviewProvider";

export function activate(context: vscode.ExtensionContext) {
  const { devices, disposables } = registerDevices(context);
  context.subscriptions.push(...disposables);
  context.subscriptions.push(...registerNewProject(context));

  // Each entry is one switch in the sidebar's Settings section.
  const sidebar = new FlutterWiseSidebarProvider(context.extensionUri, devices, [
    registerIcons(context),
  ]);
  context.subscriptions.push(...sidebar.register());
}

export function deactivate() {}
