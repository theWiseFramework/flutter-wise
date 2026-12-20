import * as vscode from "vscode";
import type { DeviceService } from "./service";
import type { ActiveDevice } from "./types";

export const DEVICES_VIEW = "flutterWiseDevicesView";
export const CMD_ADD_DEVICE = "flutterWise.devices.add";

const KINDS = {
  usb: { icon: "device-mobile", text: "USB" },
  wifi: { icon: "device-mobile", text: "Wi-Fi" },
  emulator: { icon: "vm", text: "Android emulator" },
  simulator: { icon: "vm", text: "iOS simulator" },
};

type Row = ActiveDevice | "add";

/** Lists what is connected or running. With nothing, `viewsWelcome` shows. */
export class DevicesTree implements vscode.TreeDataProvider<Row> {
  private readonly changed = new vscode.EventEmitter<void>();
  readonly onDidChangeTreeData = this.changed.event;

  constructor(private readonly devices: DeviceService) {}

  register(): vscode.Disposable[] {
    const view = vscode.window.createTreeView(DEVICES_VIEW, {
      treeDataProvider: this,
    });
    this.devices.watch("sidebar", view.visible);
    return [
      view,
      this.changed,
      view.onDidChangeVisibility(({ visible }) =>
        this.devices.watch("sidebar", visible),
      ),
      this.devices.onDidChange(() => this.changed.fire()),
    ];
  }

  getChildren(row?: Row): Row[] {
    const { active } = this.devices.snapshot();
    return row || active.length === 0 ? [] : [...active, "add"];
  }

  getTreeItem(row: Row): vscode.TreeItem {
    if (row === "add") {
      const item = new vscode.TreeItem("Add Device…");
      item.id = "add";
      item.iconPath = new vscode.ThemeIcon("add");
      item.command = { command: CMD_ADD_DEVICE, title: "Add Device" };
      return item;
    }

    const { kind, id, name, state, advice } = row;
    const { icon, text } = KINDS[kind];
    const item = new vscode.TreeItem(name);
    item.id = `${kind}:${id}`;
    item.tooltip = [name, text, id, advice].filter(Boolean).join("\n");
    switch (state) {
      case "ready":
        item.description = text;
        item.iconPath = new vscode.ThemeIcon(icon);
        break;
      case "attention":
        item.description = advice;
        item.iconPath = new vscode.ThemeIcon(
          "warning",
          new vscode.ThemeColor("list.warningForeground"),
        );
        break;
      default:
        item.description = state === "stopping" ? "Stopping…" : "Starting…";
        item.iconPath = new vscode.ThemeIcon("loading~spin");
    }
    // Matched by the inline buttons in package.json.
    if (kind === "wifi" || (kind !== "usb" && state === "ready")) {
      item.contextValue = kind;
    }
    return item;
  }
}
