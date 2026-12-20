type Assets = {
  nonce: string;
  cspSource: string;
  styleUri: string;
  scriptUri: string;
};

export function getEnvHtml(assets: Assets): string {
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
  <title>Environments</title>
  <link rel="stylesheet" href="${styleUri}" />
</head>
<body>
  <header>
    <div class="title">
      <h1>Environments</h1>
      <p id="summary" class="muted"></p>
    </div>
    <div class="toolbar">
      <input id="search" type="search" placeholder="Filter keys" spellcheck="false" aria-label="Filter keys" />
      <label class="toggle">
        <input id="reveal" type="checkbox" />
        Show secrets
      </label>
      <button id="addEnv" type="button" class="secondary">New environment</button>
    </div>
  </header>

  <main>
    <div class="table-wrap">
      <table id="table">
        <thead id="head"></thead>
        <tbody id="body"></tbody>
        <tfoot>
          <tr>
            <th class="key-col">
              <form id="addKeyForm" class="add-key">
                <input id="newKey" type="text" placeholder="Add a key…" spellcheck="false" autocomplete="off" aria-label="New key" />
              </form>
            </th>
            <td id="addKeyHint" class="muted hint-cell"></td>
          </tr>
        </tfoot>
      </table>
    </div>
    <p id="empty" class="empty muted" hidden>No keys yet. Type one in “Add a key…” to start.</p>
  </main>

  <script nonce="${nonce}" src="${scriptUri}"></script>
</body>
</html>`;
}
