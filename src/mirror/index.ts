import * as vscode from "vscode";
import type { DeviceService } from "../devices/service";
import { MirrorPanel, type MirrorDevice } from "./panel";

export const CMD_MIRROR = "flutterWise.devices.mirror";

export function registerMirror(
  context: vscode.ExtensionContext,
  devices: DeviceService,
): vscode.Disposable[] {
  const panels = new Map<string, MirrorPanel>();

  const show = (device: MirrorDevice) => {
    const open = panels.get(device.id);
    if (open) {
      open.reveal();
      return;
    }
    const panel = new MirrorPanel(context, device);
    panels.set(device.id, panel);
    panel.onDidClose(() => panels.delete(device.id));
  };

  return [
    // Without a device when run from the Command Palette.
    vscode.commands.registerCommand(
      CMD_MIRROR,
      async (device?: MirrorDevice) => {
        const chosen = device ?? (await chooseDevice(devices));
        if (chosen) {
          show(chosen);
        }
      },
    ),
    { dispose: () => panels.forEach((panel) => panel.dispose()) },
  ];
}

async function chooseDevice(
  devices: DeviceService,
): Promise<MirrorDevice | undefined> {
  await devices.refresh();
  const ready = devices
    .snapshot()
    .active.filter((d) => d.kind !== "simulator" && d.state === "ready");
  if (ready.length === 0) {
    void vscode.window.showInformationMessage(
      "Flutter Wise: Connect an Android phone or start an Android emulator first.",
    );
    return undefined;
  }
  if (ready.length === 1) {
    return ready[0];
  }
  const choice = await vscode.window.showQuickPick(
    ready.map((device) => ({ label: device.name, device })),
    { title: "Mirror Screen" },
  );
  return choice?.device;
}
