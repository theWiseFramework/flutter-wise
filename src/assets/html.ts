type Assets = {
  nonce: string;
  cspSource: string;
  styleUri: string;
  scriptUri: string;
  lottieUri: string;
};

export function getAssetsHtml(assets: Assets): string {
  const { nonce, cspSource, styleUri, scriptUri, lottieUri } = assets;

  // Lottie's SVG renderer sets style attributes, so styles allow inline.
  return `<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="UTF-8" />
  <meta
    http-equiv="Content-Security-Policy"
    content="default-src 'none'; img-src ${cspSource} data: blob:; media-src ${cspSource} blob:; font-src ${cspSource}; connect-src ${cspSource}; style-src ${cspSource} 'unsafe-inline'; script-src 'nonce-${nonce}';"
  />
  <meta name="viewport" content="width=device-width, initial-scale=1.0" />
  <title>Assets</title>
  <link rel="stylesheet" href="${styleUri}" />
</head>
<body>
  <div id="app">
    <div id="gallery">
      <header>
        <div class="title">
          <h1>Assets <span id="scanning" class="spinner" hidden aria-label="Scanning"></span></h1>
          <p id="summary" class="muted">Scanning…</p>
        </div>
        <div class="toolbar">
          <button id="refresh" type="button" class="icon" title="Scan again" aria-label="Scan again">⟳</button>
          <input id="search" type="search" placeholder="Search files" spellcheck="false" aria-label="Search files" />
          <select id="sort" aria-label="Sort">
            <option value="folder">By folder</option>
            <option value="name">Name</option>
            <option value="size">Largest first</option>
            <option value="recent">Recently changed</option>
          </select>
          <div class="segmented" role="radiogroup" aria-label="Preview background" id="bg">
            <button type="button" data-bg="checker" title="Checkerboard" aria-label="Checkerboard background">▦</button>
            <button type="button" data-bg="dark" title="Dark" aria-label="Dark background">●</button>
            <button type="button" data-bg="light" title="Light" aria-label="Light background">○</button>
          </div>
          <input id="zoom" type="range" min="120" max="320" step="20" aria-label="Thumbnail size" title="Thumbnail size" />
        </div>
      </header>

      <div id="banner" class="banner" hidden>
        <div>
          <b id="bannerTitle"></b>
          <p id="bannerText" class="muted"></p>
        </div>
        <button id="declareAll" type="button" class="primary">Add to pubspec.yaml</button>
      </div>

      <nav id="filters" aria-label="Filter by type"></nav>
      <main id="sections"></main>
      <p id="nothing" class="muted empty" hidden></p>
    </div>

    <aside id="detail" hidden aria-label="Asset details"></aside>
  </div>

  <script nonce="${nonce}" src="${lottieUri}"></script>
  <script nonce="${nonce}" src="${scriptUri}"></script>
</body>
</html>`;
}
