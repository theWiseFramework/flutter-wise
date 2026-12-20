type Assets = {
  nonce: string;
  cspSource: string;
  styleUri: string;
  scriptUri: string;
};

export function getTranslationsHtml(assets: Assets): string {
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
  <title>Translations</title>
  <link rel="stylesheet" href="${styleUri}" />
</head>
<body>
  <header>
    <div class="title">
      <h1>Translations</h1>
      <p id="summary" class="muted"></p>
    </div>
    <div class="toolbar">
      <input id="search" type="search" placeholder="Search keys and text" spellcheck="false" aria-label="Search" />
      <label class="toggle"><input id="onlyMissing" type="checkbox" /> Only untranslated</label>
      <button id="addLocale" type="button" class="secondary">Add language</button>
      <button id="generate" type="button" class="primary" title="Run flutter gen-l10n">Generate</button>
    </div>
  </header>

  <div class="table-wrap">
    <table id="table">
      <thead id="head"></thead>
      <tbody id="body"></tbody>
    </table>
  </div>
  <p id="noMatch" class="muted empty" hidden></p>

  <form id="addKey" class="add-key">
    <input id="newKey" type="text" placeholder="newMessageKey" spellcheck="false" autocomplete="off" aria-label="New message key" />
    <input id="newText" type="text" placeholder="Text in the template language" autocomplete="off" aria-label="Template text" />
    <button type="submit" class="secondary">Add message</button>
    <span id="addError" class="error"></span>
  </form>

  <script nonce="${nonce}" src="${scriptUri}"></script>
</body>
</html>`;
}
