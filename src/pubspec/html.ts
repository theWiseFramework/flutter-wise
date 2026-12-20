type Assets = {
  nonce: string;
  cspSource: string;
  styleUri: string;
  scriptUri: string;
};

export function getPubspecHtml(assets: Assets): string {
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
  <title>pubspec.yaml</title>
  <link rel="stylesheet" href="${styleUri}" />
</head>
<body>
  <p id="error" class="banner error" hidden></p>

  <header class="topbar">
    <div class="title">
      <span id="name" class="pkg-name"></span>
      <span id="description" class="muted description"></span>
    </div>
    <div class="controls">
      <label class="sdk">Dart <input id="sdk" type="text" spellcheck="false" aria-label="Dart SDK constraint" /></label>
      <label class="sdk" id="flutterSdkRow">Flutter <input id="flutterSdk" type="text" spellcheck="false" placeholder="any" aria-label="Flutter SDK constraint" /></label>
      <div class="version-group">
        <input id="version" class="version" type="text" spellcheck="false" aria-label="Version" />
        <div class="bumps" role="group" aria-label="Bump version">
          <button type="button" data-bump="build">+build</button>
          <button type="button" data-bump="patch">patch</button>
          <button type="button" data-bump="minor">minor</button>
          <button type="button" data-bump="major">major</button>
        </div>
      </div>
    </div>
  </header>

  <div class="toolbar">
    <div id="stats" class="stats"></div>
    <div class="row">
      <span id="busy" class="busy" hidden><span class="spinner"></span><span id="busyText"></span></span>
      <button id="pubGet" type="button" class="secondary">pub get</button>
      <button id="pubUpgrade" type="button" class="secondary" title="Newest versions your constraints allow">pub upgrade</button>
      <button id="upgradeAll" type="button" class="primary" title="Raise constraints to the latest versions">Upgrade all</button>
      <button id="openYaml" type="button" class="secondary">Edit YAML</button>
    </div>
  </div>

  <main id="sections"></main>

  <footer id="flutterSection" class="flutter-line" hidden></footer>

  <script nonce="${nonce}" src="${scriptUri}"></script>
</body>
</html>`;
}
