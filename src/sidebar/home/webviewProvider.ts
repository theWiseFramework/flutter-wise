import * as vscode from "vscode";
import { CMD_ADD_DEVICE } from "../../devices";
import type { DeviceService } from "../../devices/service";
import type { ActiveDevice } from "../../devices/types";
import { CMD_MIRROR } from "../../mirror";
import { CMD_NEW_PROJECT } from "../../newProject/panel";
import type { SettingsViewItem, ToggleSetting } from "../settings/types";
import { createNonce } from "../shared/webview";

export const SIDEBAR_VIEW = "flutterWiseView";

type DeviceRow = ActiveDevice & {
  /** Which buttons the row offers. */
  canMirror: boolean;
  canDisconnect: boolean;
  canStop: boolean;
};

type SidebarMessage =
  | { type: "ready" }
  | { type: "newProject" | "addDevice" | "refresh" }
  | { type: "mirror" | "disconnect" | "stop"; id: string }
  | { type: "toggle"; id: string; on: boolean };

/**
 * The whole Flutter Wise sidebar in one view: actions, devices and settings,
 * always shown, with nothing to expand.
 */
export class FlutterWiseSidebarProvider
  implements vscode.WebviewViewProvider, vscode.Disposable
{
  private view?: vscode.WebviewView;
  private readonly busy = new Set<string>();
  private readonly subscriptions: vscode.Disposable[] = [];

  constructor(
    private readonly extensionUri: vscode.Uri,
    private readonly devices: DeviceService,
    private readonly settings: ToggleSetting[],
  ) {
    for (const setting of settings) {
      if (setting.onDidChange) {
        this.subscriptions.push(setting.onDidChange(() => this.postState()));
      }
    }
    this.subscriptions.push(devices.onDidChange(() => this.postState()));
  }

  register(): vscode.Disposable[] {
    return [
      this,
      vscode.window.registerWebviewViewProvider(SIDEBAR_VIEW, this),
    ];
  }

  dispose(): void {
    this.devices.watch("sidebar", false);
    for (const disposable of this.subscriptions) {
      disposable.dispose();
    }
  }

  resolveWebviewView(webviewView: vscode.WebviewView): void {
    this.view = webviewView;
    const media = vscode.Uri.joinPath(this.extensionUri, "media");
    webviewView.webview.options = {
      enableScripts: true,
      localResourceRoots: [media],
    };

    this.devices.watch("sidebar", webviewView.visible);
    this.subscriptions.push(
      webviewView.onDidChangeVisibility(() =>
        this.devices.watch("sidebar", webviewView.visible),
      ),
      webviewView.onDidDispose(() => {
        if (this.view === webviewView) {
          this.view = undefined;
          this.devices.watch("sidebar", false);
        }
      }),
      webviewView.webview.onDidReceiveMessage(
        (message: SidebarMessage) => void this.onMessage(message),
      ),
    );

    const uri = (file: string) =>
      webviewView.webview
        .asWebviewUri(vscode.Uri.joinPath(media, file))
        .toString();
    webviewView.webview.html = getHtml({
      nonce: createNonce(),
      cspSource: webviewView.webview.cspSource,
      styleUri: uri("sidebar.css"),
      scriptUri: uri("sidebar.js"),
    });
  }

  private async onMessage(message: SidebarMessage): Promise<void> {
    switch (message.type) {
      case "ready":
        this.postState();
        return;
      case "newProject":
        await vscode.commands.executeCommand(CMD_NEW_PROJECT);
        return;
      case "addDevice":
        await vscode.commands.executeCommand(CMD_ADD_DEVICE);
        return;
      case "refresh":
        await this.devices.refresh();
        return;
      case "mirror":
      case "disconnect":
      case "stop": {
        const device = this.devices
          .snapshot()
          .active.find(({ id }) => id === message.id);
        if (device) {
          await vscode.commands.executeCommand(
            message.type === "mirror"
              ? CMD_MIRROR
              : `flutterWise.devices.${message.type}`,
            device,
          );
        }
        return;
      }
      case "toggle":
        await this.toggle(message.id, message.on);
        return;
    }
  }

  private async toggle(id: string, on: boolean): Promise<void> {
    const setting = this.settings.find((s) => s.id === id);
    if (!setting || this.busy.has(id)) {
      return;
    }
    this.busy.add(id);
    this.postState();
    try {
      await setting.setOn(on);
    } finally {
      this.busy.delete(id);
      this.postState();
    }
  }

  private postState(): void {
    if (!this.view) {
      return;
    }
    const devices = this.devices.snapshot().active.map<DeviceRow>((d) => {
      const ready = d.state === "ready";
      return {
        ...d,
        canMirror: ready && d.kind !== "simulator",
        // Matches what the old tree offered: Wi-Fi phones in any state.
        canDisconnect: d.kind === "wifi",
        canStop: ready && (d.kind === "emulator" || d.kind === "simulator"),
      };
    });
    const settings = this.settings.map<SettingsViewItem>((setting) => ({
      id: setting.id,
      label: setting.label,
      description: setting.description,
      note: setting.note?.(),
      on: setting.isOn(),
      busy: this.busy.has(setting.id),
    }));
    void this.view.webview.postMessage({
      type: "state",
      payload: { devices, settings },
    });
  }
}

function getHtml(assets: {
  nonce: string;
  cspSource: string;
  styleUri: string;
  scriptUri: string;
}): string {
  const { nonce, cspSource, styleUri, scriptUri } = assets;
  return `<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="UTF-8" />
  <meta
    http-equiv="Content-Security-Policy"
    content="default-src 'none'; style-src ${cspSource}; script-src 'nonce-${nonce}';"
  />
  <meta name="viewport" content="width=device-width, initial-scale=1.0" />
  <link rel="stylesheet" href="${styleUri}" />
  <title>Flutter Wise</title>
</head>
<body>
  <div class="actions">
    <button class="primary" data-action="newProject">New Flutter Project</button>
    <button class="secondary" data-action="addDevice">Add Device</button>
  </div>

  <section aria-labelledby="devices-heading">
    <div class="heading">
      <h2 id="devices-heading">Devices</h2>
      <button class="icon" data-action="refresh" title="Refresh devices" aria-label="Refresh devices">
        <svg viewBox="0 0 16 16" aria-hidden="true"><path d="M13.5 8a5.5 5.5 0 1 1-1.6-3.9M13.5 2v3h-3" /></svg>
      </button>
    </div>
    <ul id="devices" class="devices"></ul>
    <p id="no-devices" class="empty" hidden>No active devices. Plug in a phone, pair one over Wi-Fi, or start an emulator.</p>
  </section>

  <section aria-labelledby="settings-heading">
    <div class="heading"><h2 id="settings-heading">Settings</h2></div>
    <div id="settings" class="settings"></div>
  </section>

  <script nonce="${nonce}" src="${scriptUri}"></script>
</body>
</html>`;
}
