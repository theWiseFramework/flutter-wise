type Assets = {
  nonce: string;
  cspSource: string;
  styleUri: string;
  scriptUri: string;
};

export function getBuildsHtml(assets: Assets): string {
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
  <title>Builds</title>
  <link rel="stylesheet" href="${styleUri}" />
</head>
<body>
  <header>
    <div class="title">
      <h1>Builds <span id="scanning" class="spinner" hidden aria-label="Scanning"></span></h1>
      <p id="summary" class="muted">Scanning…</p>
    </div>
    <div class="toolbar">
      <button id="refresh" type="button" class="icon" title="Scan again" aria-label="Scan again">⟳</button>
      <button id="clean" type="button" class="secondary" hidden>flutter clean</button>
      <button id="newBuild" type="button" class="primary">New build</button>
    </div>
  </header>

  <section id="empty" class="notice" hidden>
    <h2>No builds yet</h2>
    <p class="muted">APKs, App Bundles, IPAs, apps and web builds show here once you build them.</p>
    <button id="emptyBuild" type="button" class="primary">New build</button>
  </section>

  <main id="sections"></main>

  <script nonce="${nonce}" src="${scriptUri}"></script>
</body>
</html>`;
}
