import * as vscode from "vscode";
import { createNonce } from "../sidebar/shared/webview";
import type { ConnectCode } from "./connectCode";
import { getAddDeviceHtml } from "./html";
import type { PhonePairing } from "./pairing";
import type { DeviceService } from "./service";
import type { AddDeviceMessage } from "./types";

/** The full-page Add Device tab. At most one is open. */
export class AddDevicePanel implements vscode.Disposable {
  private panel?: vscode.WebviewPanel;
  private readonly subscriptions: vscode.Disposable[];

  constructor(
    private readonly extensionUri: vscode.Uri,
    private readonly devices: DeviceService,
    private readonly pairing: PhonePairing,
    private readonly code: ConnectCode,
  ) {
    this.subscriptions = [
      devices.onDidChange(() => this.postDevices()),
      pairing.onDidChange(() => this.postPairing()),
      code.onDidChange(() => this.postCode()),
    ];
  }

  dispose(): void {
    this.panel?.dispose();
    vscode.Disposable.from(...this.subscriptions).dispose();
  }

  show(): void {
    if (this.panel) {
      this.panel.reveal();
      return;
    }

    const media = vscode.Uri.joinPath(this.extensionUri, "media");
    const panel = vscode.window.createWebviewPanel(
      "flutterWise.addDevice",
      "Add Device",
      vscode.ViewColumn.Active,
      { enableScripts: true, localResourceRoots: [media] },
    );
    this.panel = panel;
    panel.iconPath = vscode.Uri.joinPath(
      this.extensionUri,
      "assets",
      "product",
      "logo.png",
    );

    panel.onDidDispose(() => {
      this.panel = undefined;
      this.setVisible(false);
      this.code.hide();
    });
    panel.onDidChangeViewState(() => this.setVisible(panel.visible));
    panel.webview.onDidReceiveMessage((message: AddDeviceMessage) =>
      this.onMessage(message),
    );

    const uri = (file: string) =>
      panel.webview.asWebviewUri(vscode.Uri.joinPath(media, file)).toString();
    panel.webview.html = getAddDeviceHtml({
      nonce: createNonce(),
      cspSource: panel.webview.cspSource,
      styleUri: uri("addDevice.css"),
      scriptUri: uri("addDevice.js"),
    });

    // A fresh code each time the page opens.
    this.pairing.reset();
    this.setVisible(true);
  }

  private setVisible(visible: boolean): void {
    this.devices.watch("page", visible);
    this.pairing.setVisible(visible);
    this.code.setVisible(visible);
  }

  private async onMessage(message: AddDeviceMessage): Promise<void> {
    switch (message.type) {
      case "ready":
        this.postDevices();
        this.postPairing();
        this.postCode();
        break;
      case "pairAgain":
        this.pairing.reset();
        break;
      case "showCode":
        this.code.show();
        break;
      case "hideCode":
        this.code.hide();
        break;
      case "installHelper":
        await this.installHelper(message.id);
        break;
      case "connect": {
        const problem = await this.devices.connectPhone(message.id);
        if (problem) {
          void vscode.window.showErrorMessage(
            `Flutter Wise: Couldn't connect to the phone: ${problem}`,
          );
        }
        break;
      }
      case "startEmulator":
        await this.devices.startEmulator(message.id);
        break;
      case "stopEmulator":
        await this.devices.stopEmulator(message.id);
        break;
      case "startSimulator":
        await this.devices.startSimulator(message.id);
        break;
      case "stopSimulator":
        await this.devices.stopSimulator(message.id);
        break;
    }
  }

  private async installHelper(serial: string): Promise<void> {
    const phone = this.devices
      .snapshot()
      .helperPhones.find(({ id }) => id === serial);
    if (!phone) {
      return;
    }
    const action = phone.helper === "outdated" ? "Update" : "Install";
    const choice = await vscode.window.showInformationMessage(
      `${action} the Flutter Wise app on ${phone.name}?`,
      {
        modal: true,
        detail:
          "This app turns Wireless debugging on and off from your phone. Flutter Wise installs it, allows it to change that setting and adds its Quick Settings tile.\n\nFrom then on, disconnecting the phone here also turns Wireless debugging off. To undo this, uninstall the app.",
      },
      action,
    );
    if (choice === action) {
      await this.devices.installHelper(serial);
    }
  }

  private postDevices(): void {
    void this.panel?.webview.postMessage({
      type: "devices",
      devices: this.devices.snapshot(),
    });
  }

  private postPairing(): void {
    void this.panel?.webview.postMessage({
      type: "pairing",
      pairing: this.pairing.state,
    });
  }

  private postCode(): void {
    void this.panel?.webview.postMessage({
      type: "code",
      code: this.code.state,
    });
  }
}
