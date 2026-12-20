import * as vscode from "vscode";
import { registerAssets } from "./assets/panel";
import { registerBuilds } from "./builds/panel";
import { registerDevices } from "./devices";
import { registerEnvEditor } from "./env/editor";
import { registerIcons } from "./icons/vscodeIcons";
import { registerLaunchEditor } from "./launch/editor";
import { registerNewProject } from "./newProject/panel";
import { registerTranslations } from "./translations/editor";
import { registerPubspec } from "./pubspec/editor";
import { registerIdentity } from "./identity/panel";
import { registerProjectView } from "./projectView/tree";
import { FlutterWiseSidebarProvider } from "./sidebar/home/webviewProvider";

export function activate(context: vscode.ExtensionContext) {
  const { devices, disposables } = registerDevices(context);
  context.subscriptions.push(...disposables);
  context.subscriptions.push(...registerNewProject(context));
  context.subscriptions.push(...registerEnvEditor(context));
  context.subscriptions.push(...registerLaunchEditor(context, devices));
  context.subscriptions.push(...registerBuilds(context, devices));
  context.subscriptions.push(...registerTranslations(context));
  context.subscriptions.push(...registerAssets(context));
  context.subscriptions.push(...registerPubspec(context));
  context.subscriptions.push(...registerIdentity(context));

  // Each entry is one switch in the sidebar's Settings section.
  const sidebar = new FlutterWiseSidebarProvider(context.extensionUri, devices, [
    registerIcons(context),
    registerProjectView(context),
  ]);
  context.subscriptions.push(...sidebar.register());
}

export function deactivate() {}
