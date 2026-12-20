import * as vscode from "vscode";
import { createNonce } from "../shared/webview";
import type {
  SettingsViewItem,
  SettingsWebviewMessage,
  ToggleSetting,
} from "./types";

export class FlutterWiseSettingsWebviewProvider
  implements vscode.WebviewViewProvider, vscode.Disposable
{
  private view?: vscode.WebviewView;
  private readonly busy = new Set<string>();
  private readonly subscriptions: vscode.Disposable[] = [];

  constructor(private readonly settings: ToggleSetting[]) {
    for (const setting of settings) {
      if (setting.onDidChange) {
        this.subscriptions.push(setting.onDidChange(() => this.postState()));
      }
    }
  }

  dispose(): void {
    for (const disposable of this.subscriptions) {
      disposable.dispose();
    }
  }

  resolveWebviewView(webviewView: vscode.WebviewView): void {
    this.view = webviewView;
    webviewView.webview.options = { enableScripts: true };

    this.subscriptions.push(
      webviewView.onDidDispose(() => {
        if (this.view === webviewView) {
          this.view = undefined;
        }
      }),
      webviewView.webview.onDidReceiveMessage(
        (message: SettingsWebviewMessage) => void this.onMessage(message),
      ),
    );
    webviewView.webview.html = this.getHtml();
  }

  private async onMessage(message: SettingsWebviewMessage): Promise<void> {
    if (message.type === "ready") {
      this.postState();
      return;
    }

    if (message.type === "toggle") {
      const setting = this.settings.find(({ id }) => id === message.id);
      if (!setting || this.busy.has(setting.id)) {
        return;
      }

      this.busy.add(setting.id);
      this.postState();
      try {
        await setting.setOn(message.on);
      } finally {
        this.busy.delete(setting.id);
        this.postState();
      }
    }
  }

  private postState(): void {
    const items = this.settings.map<SettingsViewItem>((setting) => ({
      id: setting.id,
      label: setting.label,
      description: setting.description,
      note: setting.note?.(),
      on: setting.isOn(),
      busy: this.busy.has(setting.id),
    }));
    void this.view?.webview.postMessage({ type: "state", payload: items });
  }

  private getHtml(): string {
    const nonce = createNonce();

    return `<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="UTF-8" />
  <meta
    http-equiv="Content-Security-Policy"
    content="default-src 'none'; style-src 'nonce-${nonce}'; script-src 'nonce-${nonce}';"
  />
  <meta name="viewport" content="width=device-width, initial-scale=1.0" />
  <title>Flutter Wise Settings</title>
  <style nonce="${nonce}">
    :root {
      color-scheme: light dark;
      --border: color-mix(in srgb, var(--vscode-foreground) 16%, transparent);
      --muted: var(--vscode-descriptionForeground);
      --accent: var(--vscode-button-background);
    }

    * { box-sizing: border-box; }

    body {
      margin: 0;
      padding: 14px;
      background: var(--vscode-sideBar-background);
      color: var(--vscode-foreground);
      font-family: var(--vscode-font-family);
      font-size: var(--vscode-font-size);
      line-height: 1.35;
    }

    #root {
      border: 1px solid var(--border);
      border-radius: 12px;
    }

    .setting {
      display: flex;
      align-items: flex-start;
      justify-content: space-between;
      gap: 12px;
      padding: 10px;
      cursor: pointer;
    }

    .setting + .setting { border-top: 1px solid var(--border); }
    .setting.busy { cursor: progress; }

    .text { display: grid; gap: 2px; min-width: 0; }
    .label { font-size: 12px; font-weight: 600; }
    .desc, .note { font-size: 11px; color: var(--muted); }
    .note { color: var(--vscode-editorWarning-foreground, var(--muted)); }

    input {
      appearance: none;
      flex: 0 0 auto;
      position: relative;
      width: 32px;
      height: 18px;
      margin: 0;
      border: 1px solid var(--vscode-contrastBorder, transparent);
      border-radius: 999px;
      background: color-mix(in srgb, var(--vscode-foreground) 30%, transparent);
      cursor: inherit;
      transition: background 120ms;
    }

    input::before {
      content: "";
      position: absolute;
      top: 2px;
      left: 2px;
      width: 12px;
      height: 12px;
      border-radius: 50%;
      background: white;
      transition: transform 120ms;
    }

    input:checked { background: var(--accent); }
    input:checked::before { transform: translateX(14px); }
    input:disabled { opacity: 0.6; }
    input:focus-visible {
      outline: 1px solid var(--vscode-focusBorder);
      outline-offset: 2px;
    }
  </style>
</head>
<body>
  <main id="root"></main>
  <script nonce="${nonce}">
    const vscode = acquireVsCodeApi();
    const root = document.getElementById("root");
    const rows = new Map();

    function addText(parent, className) {
      const element = document.createElement("span");
      element.className = className;
      parent.appendChild(element);
      return element;
    }

    function createRow(id) {
      const row = document.createElement("label");
      row.className = "setting";
      const text = document.createElement("span");
      text.className = "text";
      row.appendChild(text);

      const input = document.createElement("input");
      input.type = "checkbox";
      input.setAttribute("role", "switch");
      input.addEventListener("change", () => {
        vscode.postMessage({ type: "toggle", id, on: input.checked });
      });
      row.appendChild(input);
      root.appendChild(row);

      return {
        row,
        input,
        label: addText(text, "label"),
        desc: addText(text, "desc"),
        note: addText(text, "note"),
      };
    }

    window.addEventListener("message", (event) => {
      if (event.data?.type !== "state") {
        return;
      }
      // Rows are updated in place so that a switch keeps keyboard focus.
      for (const item of event.data.payload) {
        if (!rows.has(item.id)) {
          rows.set(item.id, createRow(item.id));
        }
        const { row, input, label, desc, note } = rows.get(item.id);
        label.textContent = item.label;
        desc.textContent = item.description;
        note.textContent = item.note || "";
        note.hidden = !item.note;
        row.classList.toggle("busy", item.busy);
        input.disabled = item.busy;
        // While busy, keep showing what the user picked.
        if (!item.busy) {
          input.checked = item.on;
        }
      }
    });

    vscode.postMessage({ type: "ready" });
  </script>
</body>
</html>`;
  }
}
