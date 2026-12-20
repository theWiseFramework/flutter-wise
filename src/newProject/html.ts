type Assets = {
  nonce: string;
  cspSource: string;
  styleUri: string;
  scriptUri: string;
  iconUri: (file: string) => string;
};

const TEMPLATE_CARDS = [
  ["app", "App", "The standard counter app"],
  ["empty", "Empty app", "Just a minimal main.dart"],
  ["package", "Package", "Reusable Dart code"],
  ["plugin", "Plugin", "Dart API with native platform code"],
  ["plugin_ffi", "FFI plugin", "Native code called through dart:ffi"],
  ["module", "Module", "Add Flutter to an existing native app"],
];

const PLATFORM_CARDS = [
  ["android", "Android", "file_type_android.svg"],
  ["ios", "iOS", "file_type_ios.svg"],
  ["web", "Web", "folder_type_web.svg"],
  ["macos", "macOS", "folder_type_macos.svg"],
  ["windows", "Windows", "folder_type_windows.svg"],
  ["linux", "Linux", "folder_type_linux.svg"],
];

function textField(options: {
  name: string;
  label: string;
  placeholder: string;
  hint?: string;
  optional?: boolean;
  after?: string;
}): string {
  const { name, label, placeholder, hint, optional, after } = options;
  const describedBy = `${hint ? `${name}-hint ` : ""}${name}-error`;
  const input = `<input id="${name}" name="${name}" type="text" placeholder="${placeholder}" spellcheck="false" autocomplete="off" aria-describedby="${describedBy}" />`;
  return `
        <div class="field">
          <label for="${name}">${label}${optional ? ' <span class="optional">(optional)</span>' : ""}</label>
          ${after ? `<div class="with-button">${input}${after}</div>` : input}
          ${hint ? `<p id="${name}-hint" class="hint">${hint}</p>` : ""}
          <p id="${name}-error" class="error" data-error="${name}" hidden></p>
        </div>`;
}

function selectField(
  name: string,
  label: string,
  options: [string, string][],
): string {
  return `
          <div class="field">
            <label for="${name}">${label}</label>
            <select id="${name}" name="${name}">
              ${options.map(([value, text]) => `<option value="${value}">${text}</option>`).join("")}
            </select>
            <p id="${name}-hint" class="hint" hidden></p>
          </div>`;
}

export function getNewProjectHtml(assets: Assets): string {
  const { nonce, cspSource, styleUri, scriptUri, iconUri } = assets;

  return `<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="UTF-8" />
  <meta
    http-equiv="Content-Security-Policy"
    content="default-src 'none'; img-src ${cspSource}; style-src ${cspSource}; script-src 'nonce-${nonce}';"
  />
  <meta name="viewport" content="width=device-width, initial-scale=1.0" />
  <title>New Flutter Project</title>
  <link rel="stylesheet" href="${styleUri}" />
</head>
<body>
  <form id="form" novalidate>
    <header>
      <h1>New Flutter Project</h1>
      <p>Set up a project and open it in a new window.</p>
    </header>

    <fieldset id="fields" class="fields">
      <fieldset class="section">
        <legend>Template</legend>
        <div class="cards templates">
          ${TEMPLATE_CARDS.map(
            ([value, title, text]) => `
          <label class="card">
            <input type="radio" name="template" value="${value}"${value === "app" ? " checked" : ""} />
            <span class="card-title">${title}</span>
            <span class="card-text">${text}</span>
          </label>`,
          ).join("")}
        </div>
      </fieldset>

      <fieldset class="section">
        <legend>Details</legend>
        ${textField({
          name: "folder",
          label: "Parent folder",
          placeholder: "/path/to/projects",
          after:
            '<button id="browse" type="button" class="secondary">Browse…</button>',
        })}
        <div class="columns">
          ${textField({
            name: "folderName",
            label: "Folder name",
            placeholder: "my_app",
          })}
          ${textField({
            name: "projectName",
            label: "Project name",
            placeholder: "Same as folder name",
            optional: true,
            hint: "The Dart package name.",
          })}
        </div>
        ${textField({
          name: "appId",
          label: "App ID",
          placeholder: "com.example.my_app",
          optional: true,
          hint: "The last part becomes the project name.",
        })}
        ${textField({
          name: "description",
          label: "Description",
          placeholder: "A new Flutter project.",
          optional: true,
        })}
      </fieldset>

      <fieldset class="section" id="platforms">
        <legend>Platforms</legend>
        <div class="cards platforms">
          ${PLATFORM_CARDS.map(
            ([value, title, icon]) => `
          <label class="card platform">
            <input type="checkbox" name="platforms" value="${value}" checked />
            <img src="${iconUri(icon)}" alt="" />
            <span class="card-title">${title}</span>
          </label>`,
          ).join("")}
        </div>
        <p id="platforms-hint" class="hint" hidden></p>
      </fieldset>

      <details class="section" id="advanced">
        <summary>Advanced</summary>
        <div class="columns">
          ${selectField("androidLanguage", "Android language", [
            ["", "Default"],
            ["kotlin", "Kotlin"],
            ["java", "Java"],
          ])}
          ${selectField("iosLanguage", "iOS language", [
            ["", "Default"],
            ["swift", "Swift"],
            ["objc", "Objective-C"],
          ])}
        </div>
        ${textField({
          name: "extraArgs",
          label: "Extra arguments",
          placeholder: "--offline",
          optional: true,
          hint: "Added to the end of the flutter create command.",
        })}
      </details>
    </fieldset>

    <aside>
      <h2>Command</h2>
      <code id="command"></code>
      <button id="create" type="submit">Create Project</button>
      <p id="status" role="status"></p>
    </aside>
  </form>
  <script nonce="${nonce}" src="${scriptUri}"></script>
</body>
</html>`;
}
