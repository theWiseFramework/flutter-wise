type Assets = {
  nonce: string;
  cspSource: string;
  styleUri: string;
  scriptUri: string;
};

export function getAddDeviceHtml(assets: Assets): string {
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
  <title>Add Device</title>
  <link rel="stylesheet" href="${styleUri}" />
</head>
<body>
  <main>
    <header>
      <h1>Add Device</h1>
      <p>Pair an Android phone over Wi-Fi, or start an emulator.</p>
    </header>

    <p id="adb-problem" class="problem" hidden></p>

    <section id="phone" aria-labelledby="phone-title">
      <h2 id="phone-title">Pair a phone</h2>
      <div class="pair">
        <div id="qr" class="qr" role="img" aria-label="Pairing QR code"></div>
        <div>
          <ol id="steps">
            <li>Connect your phone to the same Wi-Fi as this computer.</li>
            <li>On the phone, open <b>Settings → Developer options → Wireless debugging</b> and turn it on.</li>
            <li>Tap <b>Pair device with QR code</b> and scan this code.</li>
          </ol>
          <p id="pairing-status" class="status" role="status"></p>
          <button id="pair-again" class="secondary" type="button" hidden></button>
          <details>
            <summary>Having trouble?</summary>
            <ul>
              <li>Wireless debugging needs Android 11 or newer. Use a USB cable for older phones.</li>
              <li>To show Developer options, open <b>Settings → About phone</b> and tap <b>Build number</b> seven times.</li>
              <li>Turn off any VPN. Guest and office networks often stop devices from finding each other.</li>
            </ul>
          </details>
        </div>
      </div>
      <p class="hint">Using a cable? Turn on USB debugging and plug the phone in. It appears in the sidebar by itself.</p>
    </section>

    <section aria-labelledby="helper-title">
      <h2 id="helper-title">Reconnect with one tap</h2>
      <p class="hint">Install the helper app on a connected phone. After that, tap <b>Connect</b> in the app or its Quick Settings tile, and the phone reconnects without pairing again. Wireless debugging stays off when you aren't using it.</p>
      <p id="helper-note" class="hint" hidden></p>
      <ul id="helper-list" class="list"></ul>
      <div id="code" class="pair" hidden>
        <div id="code-qr" class="qr" role="img" aria-label="Connect code"></div>
        <div>
          <p id="code-steps">In the helper app on your phone, tap <b>Scan Code in VS Code</b> and scan this code. If your computer asks, allow VS Code to accept incoming connections.</p>
          <p id="code-status" class="status" role="status"></p>
          <button id="new-code" class="secondary" type="button" hidden>Show a New Code</button>
          <button id="hide-code" class="secondary" type="button">Close</button>
        </div>
      </div>
      <p id="code-offer" class="hint">Phone has the app but doesn't connect by itself? <button id="show-code" class="link" type="button">Show a connect code</button></p>
    </section>

    <section id="nearby" aria-labelledby="nearby-title" hidden>
      <h2 id="nearby-title">Paired phones nearby</h2>
      <ul id="nearby-list" class="list"></ul>
    </section>

    <section aria-labelledby="emulators-title">
      <h2 id="emulators-title">Android emulators</h2>
      <p id="emulators-note" class="hint" hidden></p>
      <ul id="emulators-list" class="list"></ul>
    </section>

    <section id="simulators" aria-labelledby="simulators-title" hidden>
      <h2 id="simulators-title">iOS simulators</h2>
      <p id="simulators-note" class="hint" hidden></p>
      <ul id="simulators-list" class="list"></ul>
    </section>
  </main>
  <script nonce="${nonce}" src="${scriptUri}"></script>
</body>
</html>`;
}
