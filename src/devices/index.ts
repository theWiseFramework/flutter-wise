import * as path from "node:path";
import * as vscode from "vscode";
import { registerMirror } from "../mirror";
import { ConnectCode } from "./connectCode";
import { HelperApp } from "./helperApp";
import { PhonePairing } from "./pairing";
import { AddDevicePanel } from "./panel";
import { DeviceService } from "./service";
import type { ActiveDevice } from "./types";

export const CMD_ADD_DEVICE = "flutterWise.devices.add";

export function registerDevices(context: vscode.ExtensionContext): {
  devices: DeviceService;
  disposables: vscode.Disposable[];
} {
  const devices = new DeviceService(
    context.globalState,
    context.logUri.fsPath,
    new HelperApp(path.join(context.extensionPath, "dist", "helper")),
  );
  const pairing = new PhonePairing(devices);
  const code = new ConnectCode(devices);
  const panel = new AddDevicePanel(
    context.extensionUri,
    devices,
    pairing,
    code,
  );

  const disposables = [
    panel,
    pairing,
    code,
    devices,
    ...registerMirror(context, devices),
    vscode.commands.registerCommand(CMD_ADD_DEVICE, () => panel.show()),
    vscode.commands.registerCommand("flutterWise.devices.refresh", () =>
      devices.refresh(),
    ),
    // These two are only offered on device rows in the sidebar.
    vscode.commands.registerCommand(
      "flutterWise.devices.disconnect",
      (device: ActiveDevice) => devices.disconnectPhone(device.id),
    ),
    vscode.commands.registerCommand(
      "flutterWise.devices.stop",
      (device: ActiveDevice) =>
        device.kind === "simulator"
          ? devices.stopSimulator(device.id)
          : devices.stopEmulator(device.id),
    ),
  ];
  return { devices, disposables };
}
