// @ts-check
/* Runs inside the New Flutter Project page. Validation and the command preview
   come from the extension, so the rules live in one place (createArgs.ts). */
(() => {
  // @ts-ignore: provided by VS Code
  const vscode = acquireVsCodeApi();
  const $ = (id) => /** @type {any} */ (document.getElementById(id));

  const form = $("form");
  const fields = form.elements;
  const TEXT_FIELDS = [
    "folder",
    "folderName",
    "projectName",
    "appId",
    "description",
    "androidLanguage",
    "iosLanguage",
    "extraArgs",
  ];
  const platformBoxes = [...form.querySelectorAll('[name="platforms"]')];

  /** Fields the user has left, whose errors may be shown. */
  const touched = new Set();
  let errors = {};

  function readForm() {
    const values = Object.fromEntries(
      TEXT_FIELDS.map((name) => [name, fields[name].value]),
    );
    return {
      ...values,
      template: fields.template.value,
      platforms: platformBoxes.filter((b) => b.checked).map((b) => b.value),
    };
  }

  function restoreForm(saved) {
    for (const name of TEXT_FIELDS) {
      fields[name].value = saved[name] ?? "";
    }
    fields.template.value = saved.template;
    for (const box of platformBoxes) {
      box.checked = saved.platforms.includes(box.value);
    }
    $("advanced").open = Boolean(
      saved.androidLanguage || saved.iosLanguage || saved.extraArgs,
    );
  }

  function setHint(id, text) {
    $(id).textContent = text;
    $(id).hidden = !text;
  }

  function changed() {
    const values = readForm();
    const fixedPlatforms = ["package", "module"].includes(values.template);
    $("platforms").disabled = fixedPlatforms;
    setHint(
      "platforms-hint",
      fixedPlatforms
        ? "This template doesn't use a platform list."
        : values.platforms.length === 0
          ? "None selected, so Flutter will use its defaults."
          : "",
    );

    const noAndroidLanguage = values.template === "plugin_ffi";
    fields.androidLanguage.disabled = noAndroidLanguage;
    setHint(
      "androidLanguage-hint",
      noAndroidLanguage ? "Not used by FFI plugins." : "",
    );

    // Survives the page being unloaded while its tab is hidden.
    vscode.setState(values);
    vscode.postMessage({ type: "change", form: values });
  }

  function showErrors() {
    for (const element of form.querySelectorAll("[data-error]")) {
      const name = element.dataset.error;
      const text = touched.has(name) ? (errors[name] ?? "") : "";
      element.textContent = text;
      element.hidden = !text;
      fields[name].setAttribute("aria-invalid", String(Boolean(text)));
    }
  }

  form.addEventListener("input", changed);
  form.addEventListener("focusout", (event) => {
    // Leaving an untouched empty field shouldn't raise an error.
    if (event.target.name && event.target.value) {
      touched.add(event.target.name);
      showErrors();
    }
  });
  form.addEventListener("submit", (event) => {
    event.preventDefault();
    vscode.postMessage({ type: "create", form: readForm() });
  });
  $("browse").addEventListener("click", () => {
    vscode.postMessage({ type: "pickFolder", folder: fields.folder.value });
  });

  window.addEventListener("message", ({ data }) => {
    switch (data.type) {
      case "init":
        if (!vscode.getState()) {
          fields.folder.value = data.defaultFolder;
          fields.folderName.value = "my_app";
        }
        changed();
        break;
      case "setFolder":
        fields.folder.value = data.folder;
        touched.add("folder");
        changed();
        break;
      case "preview": {
        errors = data.errors;
        $("command").textContent = data.command;
        if (data.submitted) {
          Object.keys(errors).forEach((name) => touched.add(name));
        }
        // The folder name can make the project name required.
        if (touched.has("folderName")) {
          touched.add("projectName");
        }
        showErrors();
        if (data.submitted) {
          const first = form.querySelector('[aria-invalid="true"]');
          if (first) {
            if ($("advanced").contains(first)) {
              $("advanced").open = true;
            }
            first.focus();
          }
        }
        break;
      }
      case "status": {
        const { kind, text } = data.status;
        const busy = kind === "busy";
        $("status").className = kind;
        $("status").textContent = busy ? "" : text;
        $("fields").disabled = busy;
        $("create").disabled = busy;
        $("create").textContent = busy ? text : "Create Project";
        break;
      }
    }
  });

  const saved = vscode.getState();
  if (saved) {
    restoreForm(saved);
  }
  vscode.postMessage({ type: "ready" });
})();
