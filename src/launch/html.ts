type Assets = {
  nonce: string;
  cspSource: string;
  styleUri: string;
  scriptUri: string;
};

export function getLaunchHtml(assets: Assets): string {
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
  <title>Launch configurations</title>
  <link rel="stylesheet" href="${styleUri}" />
</head>
<body>
  <header>
    <div class="title">
      <h1>Launch configurations</h1>
      <p id="summary" class="muted"></p>
    </div>
    <div class="toolbar">
      <button id="rescan" type="button" class="icon" title="Scan the project again" aria-label="Scan the project again">⟳</button>
      <button id="editJson" type="button" class="secondary">Edit JSON</button>
      <button id="addBlank" type="button" class="secondary" data-flutter>Add configuration</button>
      <button id="openSetup" type="button" class="primary" data-flutter>Quick setup</button>
    </div>
  </header>

  <p id="error" class="banner error" hidden></p>
  <section id="notFlutter" class="notice" hidden>
    <h2>Not a Flutter project</h2>
    <p class="muted">This view supports Flutter projects for now: no <code>pubspec.yaml</code> with the Flutter SDK was found next to <code>.vscode</code>. Support for more frameworks is coming.</p>
  </section>

  <section id="empty" class="notice" hidden>
    <h2>No launch configurations yet</h2>
    <p class="muted">Quick setup makes one for each flavor and mode, with the matching env file, so they all show in Run and Debug.</p>
    <div class="row">
      <button id="emptySetup" type="button" class="primary">Quick setup</button>
      <button id="emptyBlank" type="button" class="secondary">Add a blank one</button>
    </div>
  </section>

  <main id="main" hidden>
    <nav id="list" aria-label="Configurations"></nav>
    <section id="detail"></section>
  </main>

  <dialog id="setup">
    <form id="setupForm" method="dialog">
      <h2>Quick setup</h2>
      <p class="muted">Adds launch configurations for every flavor and mode you pick. Ones that already exist are skipped.</p>

      <fieldset id="setupFlavors">
        <legend>Flavors</legend>
        <div id="setupFlavorList" class="checks"></div>
        <p id="setupNoFlavors" class="muted small" hidden>No flavors found in <code>android/app/build.gradle</code> or the Xcode schemes.</p>
      </fieldset>

      <fieldset id="setupEnvs">
        <legend id="setupEnvsLegend">Env files</legend>
        <label class="check" id="setupMatchRow"><input id="setupMatch" type="checkbox" checked /> Pass each flavor its env file with the same name</label>
        <div id="setupEnvList" class="checks"></div>
      </fieldset>

      <fieldset>
        <legend>Modes</legend>
        <div class="checks">
          <label class="check"><input type="checkbox" name="setupMode" value="debug" checked /> Debug</label>
          <label class="check"><input type="checkbox" name="setupMode" value="profile" /> Profile</label>
          <label class="check"><input type="checkbox" name="setupMode" value="release" checked /> Release</label>
        </div>
      </fieldset>

      <fieldset>
        <legend>Entry point</legend>
        <select id="setupProgram"></select>
      </fieldset>

      <div class="preview-list">
        <h3>Will add</h3>
        <ul id="setupPreview"></ul>
      </div>

      <div class="row end">
        <button type="button" id="setupCancel" class="secondary">Cancel</button>
        <button type="button" id="setupAdd" class="primary">Add</button>
      </div>
    </form>
  </dialog>

  <script nonce="${nonce}" src="${scriptUri}"></script>
</body>
</html>`;
}
