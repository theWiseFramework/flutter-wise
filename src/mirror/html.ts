import type { Key } from "./protocol";

type Assets = {
  nonce: string;
  cspSource: string;
  styleUri: string;
  scriptUri: string;
};

/** Either presses a key on the phone or sends the message with that name. */
type Button = { label: string; icon: string } & (
  | { key: Key }
  | { message: "rotate" | "screenshot" | "frame" }
);

// Icons are 16x16 and drawn with lines.
const GROUPS: Button[][] = [
  [
    {
      label: "Take Screenshot",
      message: "screenshot",
      icon: '<path d="M2 5h2.6l1-1.8h4.8l1 1.8H14v8H2z"/><circle cx="8" cy="8.8" r="2.3"/>',
    },
    {
      label: "Change Frame",
      message: "frame",
      icon: '<rect x="4" y="1.5" width="8" height="13" rx="1.8"/><path d="M7 3.6h2"/>',
    },
    {
      label: "Rotate",
      message: "rotate",
      icon: '<path d="M13 8a5 5 0 1 1-1.6-3.7"/><path d="M13.2 1.8v3h-3"/>',
    },
  ],
  [
    { label: "Back", key: "back", icon: '<path d="M11 3 4.5 8l6.5 5z"/>' },
    { label: "Home", key: "home", icon: '<circle cx="8" cy="8" r="5"/>' },
    {
      label: "Recent Apps",
      key: "recents",
      icon: '<rect x="3.5" y="3.5" width="9" height="9" rx="1"/>',
    },
  ],
  [
    {
      label: "Volume Up",
      key: "volumeUp",
      icon: '<path d="M2 6.2v3.6h2.3L7.5 12.5v-9L4.3 6.2zM9.8 8h4.4M12 5.8v4.4"/>',
    },
    {
      label: "Volume Down",
      key: "volumeDown",
      icon: '<path d="M2 6.2v3.6h2.3L7.5 12.5v-9L4.3 6.2zM9.8 8h4.4"/>',
    },
    {
      label: "Power",
      key: "power",
      icon: '<path d="M8 1.8V8M4.8 3.8a5.2 5.2 0 1 0 6.4 0"/>',
    },
  ],
];

function buttonHtml(button: Button): string {
  const action =
    "key" in button
      ? `data-key="${button.key}"`
      : `data-message="${button.message}"`;
  return `<button type="button" ${action} title="${button.label}" aria-label="${button.label}"><svg viewBox="0 0 16 16" aria-hidden="true">${button.icon}</svg></button>`;
}

export function getMirrorHtml(assets: Assets): string {
  const { nonce, cspSource, styleUri, scriptUri } = assets;

  return `<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="UTF-8" />
  <meta
    http-equiv="Content-Security-Policy"
    content="default-src 'none'; img-src blob:; style-src ${cspSource}; script-src 'nonce-${nonce}';"
  />
  <meta name="viewport" content="width=device-width, initial-scale=1.0" />
  <title>Mirror</title>
  <link rel="stylesheet" href="${styleUri}" />
</head>
<body>
  <main id="stage">
    <div id="device" hidden>
      <div id="back" class="layer"></div>
      <canvas id="screen" tabindex="0" role="application" aria-label="Device screen. Clicks and typing go to the device."></canvas>
      <div id="front" class="layer"></div>
    </div>
    <div id="status" role="status">
      <p id="status-text"></p>
      <button id="reconnect" type="button" hidden>Reconnect</button>
    </div>
  </main>
  <div id="toolbar" role="toolbar" aria-label="Device controls" aria-orientation="vertical">
    ${GROUPS.map((group) => `<div class="group">${group.map(buttonHtml).join("")}</div>`).join("\n    ")}
  </div>
  <script nonce="${nonce}" src="${scriptUri}"></script>
</body>
</html>`;
}
