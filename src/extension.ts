import * as vscode from "vscode";
import { registerDevicesCommands } from "./sidebar/devices/commands";
import { FlutterWiseDevicesController } from "./sidebar/devices/controller";
import { FlutterWiseDevicesWebviewProvider } from "./sidebar/devices/webviewProvider";
import { FlutterWiseNewProjectWebviewProvider } from "./sidebar/newProject/webviewProvider";

export function activate(context: vscode.ExtensionContext) {
  const devicesController = new FlutterWiseDevicesController();
  const devicesWebviewProvider = new FlutterWiseDevicesWebviewProvider(
    devicesController,
  );
  const newProjectWebviewProvider = new FlutterWiseNewProjectWebviewProvider();

  context.subscriptions.push(
    devicesWebviewProvider,
    vscode.window.registerWebviewViewProvider(
      "flutterWiseDevicesView",
      devicesWebviewProvider,
    ),
  );
  context.subscriptions.push(...registerDevicesCommands(devicesController));

  context.subscriptions.push(
    newProjectWebviewProvider,
    vscode.window.registerWebviewViewProvider(
      "flutterWiseNewProjectView",
      newProjectWebviewProvider,
    ),
  );
}

export function deactivate() {}
