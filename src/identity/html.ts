type Assets = {
  nonce: string;
  cspSource: string;
  styleUri: string;
  scriptUri: string;
};

export function getIdentityHtml(assets: Assets): string {
  const { nonce, cspSource, styleUri, scriptUri } = assets;

  return `<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="UTF-8" />
  <meta
    http-equiv="Content-Security-Policy"
    content="default-src 'none'; img-src ${cspSource}; style-src ${cspSource}; script-src 'nonce-${nonce}';"
  />
  <meta name="viewport" content="width=device-width, initial-scale=1.0" />
  <title>App identity</title>
  <link rel="stylesheet" href="${styleUri}" />
</head>
<body>
  <header id="hero"></header>

  <nav class="tabs" role="tablist">
    <button type="button" role="tab" data-tab="identity">Identity</button>
    <button type="button" role="tab" data-tab="flavors">Flavors</button>
    <button type="button" role="tab" data-tab="permissions">Permissions</button>
  </nav>

  <main>
    <section id="identity" data-panel="identity"></section>
    <section id="flavors" data-panel="flavors" hidden></section>
    <section id="permissions" data-panel="permissions" hidden></section>
  </main>

  <script nonce="${nonce}" src="${scriptUri}"></script>
</body>
</html>`;
}
