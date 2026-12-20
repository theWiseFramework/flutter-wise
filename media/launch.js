// @ts-check
/* Runs inside the launch.json page. The extension owns the file: each change
   is sent to it, and the page redraws from the state it posts back. */
(() => {
  // @ts-ignore: provided by VS Code
  const vscode = acquireVsCodeApi();
  const $ = (id) => /** @type {any} */ (document.getElementById(id));
  const post = (message) => vscode.postMessage(message);

  const OTHER = "__other";
  const MODES = [
    ["debug", "Debug", "Hot reload and the debugger."],
    ["profile", "Profile", "Optimised, with DevTools performance tracing."],
    ["release", "Release", "Fully optimised, as users get it. No hot reload."],
  ];

  /** @type {any} */
  let state;
  let selected = (vscode.getState() || {}).selected ?? 0;
  /** The form last drawn or sent, to tell our own saves from outside edits. */
  let shownForm = "";
  let shownIndex = -1;

  function el(tag, props = {}, children = []) {
    const node = document.createElement(tag);
    for (const [name, value] of Object.entries(props)) {
      if (value === undefined) {
        continue;
      }
      if (name === "dataset") {
        Object.assign(node.dataset, value);
      } else if (name === "class") {
        node.className = value;
      } else if (name in node) {
        node[name] = value;
      } else {
        node.setAttribute(name, value);
      }
    }
    node.append(...children.filter((c) => c !== undefined && c !== null && c !== false));
    return node;
  }

  function select(index) {
    selected = index;
    vscode.setState({ selected });
  }

  /* Env files and flavors: "prod" goes with env/prod.json or env/production.json. */
  const ALIASES = {
    dev: ["dev", "development", "develop", "debug"],
    staging: ["staging", "stage", "stg", "uat"],
    prod: ["prod", "production", "release", "live"],
    qa: ["qa", "test", "testing"],
  };
  const group = (name) => {
    const lower = name.toLowerCase();
    return Object.keys(ALIASES).find((key) => ALIASES[key].includes(lower)) ?? lower;
  };
  const envBase = (file) => file.split("/").pop().replace(/\.json$/i, "").replace(/^\./, "");
  const envMatches = (file, flavor) => group(envBase(file)) === group(flavor);

  /* ---------- list ---------- */

  function badge(text, kind = "") {
    return el("span", { class: `badge ${kind}`, textContent: text });
  }

  function renderList() {
    const items = state.configs.map((config) => {
      const badges = [];
      if (config.flutter) {
        const f = config.form;
        badges.push(badge(f.flutterMode || "debug", `mode-${f.flutterMode || "debug"}`));
        if (f.flavor) {
          badges.push(badge(f.flavor, "flavor"));
        }
        for (const file of f.envFiles) {
          badges.push(badge(envBase(file), "env"));
        }
      } else {
        badges.push(badge(config.type || "other", "other"));
      }
      return el(
        "button",
        {
          type: "button",
          class: `item${config.index === selected ? " selected" : ""}`,
          "aria-current": config.index === selected ? "true" : undefined,
          onclick: () => {
            select(config.index);
            render();
          },
        },
        [el("span", { class: "item-name", textContent: config.name }), el("span", { class: "badges" }, badges)],
      );
    });
    $("list").replaceChildren(...items);
  }

  /* ---------- detail ---------- */

  function field(label, control, hint, extraClass = "") {
    return el("div", { class: `field ${extraClass}` }, [
      el("div", { class: "label", textContent: label }),
      control,
      hint ? el("p", { class: "hint", innerHTML: hint }) : undefined,
    ]);
  }

  function escapeHtml(text) {
    return String(text).replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c]);
  }

  function textInput(name, value, placeholder = "", extra = {}) {
    return el("input", {
      type: "text",
      value,
      placeholder,
      spellcheck: false,
      autocomplete: "off",
      dataset: { field: name },
      ...extra,
    });
  }

  /** A select of known values plus "Other…", which shows a text field. */
  function pickOrType(name, value, options, emptyLabel, otherPlaceholder) {
    const known = options.some((o) => o.value === value);
    const isOther = value !== "" && !known;
    const sel = el(
      "select",
      { dataset: { field: name, pick: name } },
      [
        emptyLabel !== undefined ? el("option", { value: "", textContent: emptyLabel }) : undefined,
        ...options.map((o) => el("option", { value: o.value, textContent: o.label })),
        el("option", { value: OTHER, textContent: "Other…" }),
      ],
    );
    sel.value = isOther ? OTHER : value;
    const other = textInput(`${name}Other`, isOther ? value : "", otherPlaceholder, {
      hidden: !isOther,
      class: "other",
    });
    return el("div", { class: "pick" }, [sel, other]);
  }

  function renderModes(mode) {
    const current = mode || "debug";
    return el(
      "div",
      { class: "segmented", role: "radiogroup", "aria-label": "Mode" },
      MODES.map(([value, label, title]) =>
        el("label", { class: `segment${value === current ? " on" : ""}`, title }, [
          el("input", { type: "radio", name: "mode", value, checked: value === current, dataset: { field: "mode" } }),
          label,
        ]),
      ),
    );
  }

  function renderEnvFiles(form) {
    const project = state.project.envFiles;
    const all = [...project, ...form.envFiles.filter((f) => !project.some((p) => p === f))];
    if (!all.length) {
      return el("p", {
        class: "hint",
        innerHTML: "No <code>env/*.json</code> files. Put <code>--dart-define-from-file</code> JSON files in <code>env/</code> to pick them here.",
      });
    }
    const rows = all.map((file) => {
      const missing = !project.includes(file);
      const checked = form.envFiles.includes(file);
      const matches = form.flavor && envMatches(file, form.flavor);
      return el("div", { class: `env-row${checked ? " on" : ""}` }, [
        el("label", { class: "check" }, [
          el("input", { type: "checkbox", value: file, checked, dataset: { field: "env" } }),
          el("code", { textContent: file }),
        ]),
        missing ? badge("not found", "warn") : undefined,
        matches && !missing ? badge(`matches ${form.flavor}`, "match") : undefined,
        missing
          ? undefined
          : el("button", {
              type: "button",
              class: "link",
              textContent: "Open",
              onclick: () => post({ type: "openFile", path: file }),
            }),
      ]);
    });
    const suggestion = form.flavor
      ? project.find((file) => envMatches(file, form.flavor) && !form.envFiles.includes(file))
      : undefined;
    return el("div", { class: "env-list" }, [
      ...rows,
      suggestion
        ? el("div", { class: "suggest" }, [
            el("span", { innerHTML: `<code>${escapeHtml(suggestion)}</code> matches the <b>${escapeHtml(form.flavor)}</b> flavor.` }),
            el("button", {
              type: "button",
              class: "link",
              textContent: "Use it",
              onclick: () => {
                const box = document.querySelector(`[data-field="env"][value="${CSS.escape(suggestion)}"]`);
                if (box) {
                  /** @type {any} */ (box).checked = true;
                  commit();
                }
              },
            }),
          ])
        : undefined,
    ]);
  }

  function defineRow(key, value, i) {
    return el("div", { class: "define" }, [
      textInput(`defineKey${i}`, key, "KEY", { class: "define-key", "aria-label": "Define name" }),
      el("span", { class: "eq", textContent: "=" }),
      textInput(`defineValue${i}`, value, "value", { class: "define-value", "aria-label": "Define value" }),
      el("button", {
        type: "button",
        class: "icon",
        title: "Remove",
        "aria-label": "Remove define",
        textContent: "✕",
        onclick: (event) => {
          event.currentTarget.closest(".define").remove();
          commit();
        },
      }),
    ]);
  }

  function renderDefines(form) {
    const list = el("div", { class: "defines", id: "defines" }, form.defines.map(([k, v], i) => defineRow(k, v, i)));
    const add = el("button", {
      type: "button",
      class: "link",
      textContent: "+ Add a define",
      onclick: () => {
        const row = defineRow("", "", Date.now());
        list.append(row);
        /** @type {any} */ (row.querySelector("input")).focus();
      },
    });
    return el("div", {}, [list, add]);
  }

  function flavorHint(form) {
    const found = state.project.flavors;
    if (!form.flavor) {
      return found.length
        ? `Found ${found.map((f) => `<b>${escapeHtml(f.name)}</b>`).join(", ")} in the native projects.`
        : "No flavors found in <code>android/app/build.gradle</code> or the Xcode schemes.";
    }
    const match = found.find((f) => f.name === form.flavor);
    if (match) {
      const missing = ["Android", "iOS"].filter((p) => !match.platforms.includes(p) && (p !== "iOS" || found.some((f) => f.platforms.includes("iOS"))));
      return `Set up for ${match.platforms.join(", ")}.${missing.length ? ` <span class="warn-text">Missing on ${missing.join(", ")}.</span>` : ""}`;
    }
    return `<span class="warn-text">“${escapeHtml(form.flavor)}” wasn't found in android/ or ios/: the build will fail unless it exists.</span>`;
  }

  function renderFlutterDetail(config) {
    const f = config.form;
    const p = state.project;
    const index = config.index;
    const last = state.configs.length - 1;

    const head = el("div", { class: "detail-head" }, [
      textInput("name", f.name, "Name", { class: "name", "aria-label": "Configuration name" }),
      el("div", { class: "row" }, [
        el("button", { type: "button", class: "primary", textContent: "▶ Run", title: "Run without debugging", onclick: () => post({ type: "run", index, debug: false }) }),
        el("button", { type: "button", class: "secondary", textContent: "Debug", onclick: () => post({ type: "run", index, debug: true }) }),
        el("span", { class: "sep" }),
        el("button", { type: "button", class: "icon", title: "Move up", "aria-label": "Move up", textContent: "↑", disabled: index === 0, onclick: () => post({ type: "move", index, to: index - 1 }) }),
        el("button", { type: "button", class: "icon", title: "Move down", "aria-label": "Move down", textContent: "↓", disabled: index === last, onclick: () => post({ type: "move", index, to: index + 1 }) }),
        el("button", { type: "button", class: "icon", title: "Duplicate", "aria-label": "Duplicate", textContent: "⧉", onclick: () => post({ type: "duplicate", index }) }),
        el("button", { type: "button", class: "icon danger", title: "Delete", "aria-label": "Delete", textContent: "🗑", onclick: () => post({ type: "delete", index }) }),
      ]),
    ]);

    const flavorOptions = p.flavors.map((fl) => ({ value: fl.name, label: `${fl.name}  ·  ${fl.platforms.join(", ")}` }));
    const programOptions = p.entryPoints.map((e) => ({ value: e, label: e }));
    const deviceOptions = state.devices.map((d) => ({ value: d.id, label: `${d.name}  ·  ${d.detail}` }));

    const advancedOpen = Boolean(f.cwd || f.toolArgs || f.args);

    const body = el("div", { class: "fields" }, [
      field("Mode", renderModes(f.flutterMode), MODES.find(([m]) => m === (f.flutterMode || "debug"))[2]),
      field("Flavor", pickOrType("flavor", f.flavor, flavorOptions, "None", "flavor name"), flavorHint(f)),
      field("Env files", renderEnvFiles(f), "Passed as <code>--dart-define-from-file</code>. Read them in Dart with <code>String.fromEnvironment</code>.", "wide"),
      field("Entry point", pickOrType("program", f.program, programOptions, "Default (lib/main.dart)", "lib/main_dev.dart")),
      field(
        "Device",
        pickOrType("deviceId", f.deviceId, deviceOptions, "The one picked in the status bar", "device id"),
        "Pinning a device makes this configuration fail where that device isn't connected.",
      ),
      field("Dart defines", renderDefines(f), "Single values, passed as <code>--dart-define</code>. Env files are easier to keep in step.", "wide"),
      el("details", { class: "wide advanced", open: advancedOpen }, [
        el("summary", { textContent: "Advanced" }),
        el("div", { class: "fields inner" }, [
          field("Working folder", textInput("cwd", f.cwd, "${workspaceFolder}"), "For a Flutter app inside a bigger repository."),
          field("More flutter run arguments", textInput("toolArgs", f.toolArgs, "--web-port=8080 --no-sound-null-safety"), "Passed to <code>flutter run</code>."),
          field("App arguments", textInput("args", f.args, ""), "Passed to the app's <code>main(List&lt;String&gt; args)</code>."),
        ]),
      ]),
    ]);

    const command = el("div", { class: "command wide" }, [
      el("div", { class: "label", textContent: "Same as running" }),
      el("div", { class: "command-row" }, [
        el("code", { id: "command", textContent: config.command }),
        el("button", {
          type: "button",
          class: "icon",
          title: "Copy",
          "aria-label": "Copy command",
          textContent: "⧉",
          onclick: (event) => {
            void navigator.clipboard.writeText(config.command);
            event.currentTarget.textContent = "✓";
          },
        }),
      ]),
    ]);

    return el("div", { class: "detail", dataset: { index: String(index) } }, [head, body, command]);
  }

  function renderOtherDetail(config) {
    return el("div", { class: "detail" }, [
      el("div", { class: "detail-head" }, [el("h2", { textContent: config.name })]),
      el("p", { class: "muted", textContent: "Only Flutter launch configurations are edited here. Edit this one in the JSON." }),
      el("div", { class: "row" }, [
        el("button", { type: "button", class: "secondary", textContent: "Edit JSON", onclick: () => post({ type: "openJson" }) }),
      ]),
    ]);
  }

  /** The form as the fields show it now. */
  function readForm() {
    const value = (name) => {
      const node = /** @type {any} */ (document.querySelector(`[data-field="${name}"]`));
      return node ? node.value : "";
    };
    const picked = (name) => (value(name) === OTHER ? value(`${name}Other`).trim() : value(name));
    const mode = /** @type {any} */ (document.querySelector('[data-field="mode"]:checked'));
    const defines = [...document.querySelectorAll(".define")]
      .map((row) => {
        const [k, v] = /** @type {any[]} */ ([...row.querySelectorAll("input")]);
        return [k.value.trim(), v.value];
      })
      .filter(([k]) => k);
    // Keep the order of files already chosen; new ones go last.
    const config = state.configs.find((c) => c.index === selected);
    const before = config && config.form ? config.form.envFiles : [];
    const checked = [...document.querySelectorAll('[data-field="env"]:checked')].map((n) => /** @type {any} */ (n).value);
    const envFiles = [...before.filter((f) => checked.includes(f)), ...checked.filter((f) => !before.includes(f))];
    return {
      name: value("name"),
      program: picked("program"),
      flutterMode: mode ? (mode.value === "debug" && !(config && config.form.flutterMode) ? "" : mode.value) : "",
      deviceId: picked("deviceId"),
      cwd: value("cwd"),
      flavor: picked("flavor"),
      envFiles,
      defines,
      toolArgs: value("toolArgs"),
      args: value("args"),
    };
  }

  function commit() {
    const form = readForm();
    shownForm = JSON.stringify(form);
    post({ type: "update", index: selected, form });
  }

  function renderDetail() {
    const config = state.configs.find((c) => c.index === selected);
    if (!config) {
      $("detail").replaceChildren();
      shownIndex = -1;
      return;
    }
    const formJson = config.form ? JSON.stringify(config.form) : config.name;
    // Our own save coming back: only the derived bits change.
    if (shownIndex === selected && formJson === shownForm && $("detail").firstChild) {
      if ($("command")) {
        $("command").textContent = config.command;
      }
      return;
    }

    const focused = /** @type {any} */ (document.activeElement);
    const keep =
      shownIndex === selected && focused && focused.dataset && focused.dataset.field
        ? { field: focused.dataset.field, start: focused.selectionStart, end: focused.selectionEnd }
        : undefined;

    $("detail").replaceChildren(config.flutter ? renderFlutterDetail(config) : renderOtherDetail(config));
    shownIndex = selected;
    shownForm = formJson;

    if (keep) {
      const node = /** @type {any} */ (document.querySelector(`[data-field="${keep.field}"]`));
      if (node && node.type !== "radio" && node.type !== "checkbox") {
        node.focus();
        try {
          node.setSelectionRange(keep.start, keep.end);
        } catch {
          // Not every input has a caret.
        }
      }
    }
  }

  $("detail").addEventListener("change", (event) => {
    const target = /** @type {any} */ (event.target);
    const pick = target.dataset && target.dataset.pick;
    if (pick) {
      const other = document.querySelector(`[data-field="${pick}Other"]`);
      if (target.value === OTHER) {
        /** @type {any} */ (other).hidden = false;
        /** @type {any} */ (other).focus();
        return;
      }
      /** @type {any} */ (other).hidden = true;
    }
    if (target.dataset && target.dataset.field === "mode") {
      for (const label of document.querySelectorAll(".segment")) {
        label.classList.toggle("on", /** @type {any} */ (label.querySelector("input")).checked);
      }
    }
    commit();
  });

  $("detail").addEventListener("keydown", (event) => {
    const target = /** @type {any} */ (event.target);
    if (event.key === "Enter" && target.tagName === "INPUT" && target.type === "text") {
      target.blur();
    }
  });

  /* ---------- page ---------- */

  function render() {
    const flutter = state.framework === "flutter";
    const count = state.configs.length;
    $("summary").textContent = flutter
      ? `Flutter · ${count} ${count === 1 ? "configuration" : "configurations"}`
      : `${count} ${count === 1 ? "configuration" : "configurations"}`;
    for (const node of document.querySelectorAll("[data-flutter]")) {
      /** @type {any} */ (node).hidden = !flutter || Boolean(state.error);
    }
    $("error").hidden = !state.error;
    $("error").textContent = state.error || "";
    $("notFlutter").hidden = flutter;
    $("empty").hidden = !flutter || count > 0 || Boolean(state.error);
    $("main").hidden = count === 0;

    if (count && !state.configs.some((c) => c.index === selected)) {
      select(Math.min(selected, count - 1));
    }
    renderList();
    renderDetail();
  }

  /* ---------- quick setup ---------- */

  function setupValue() {
    const flavors = [...document.querySelectorAll('[name="setupFlavor"]:checked')].map((n) => /** @type {any} */ (n).value);
    const envFiles = [...document.querySelectorAll('[name="setupEnv"]:checked')].map((n) => /** @type {any} */ (n).value);
    const modes = [...document.querySelectorAll('[name="setupMode"]:checked')].map((n) => /** @type {any} */ (n).value);
    return {
      flavors,
      modes,
      program: $("setupProgram").value,
      matchEnvs: $("setupMatch").checked,
      envFiles: flavors.length ? [] : envFiles,
    };
  }

  function updateSetupSections() {
    const anyFlavor = document.querySelector('[name="setupFlavor"]:checked');
    const hasEnvs = state.project.envFiles.length > 0;
    $("setupEnvs").hidden = !hasEnvs;
    $("setupMatchRow").hidden = !anyFlavor;
    $("setupEnvList").hidden = Boolean(anyFlavor);
    $("setupEnvsLegend").textContent = anyFlavor ? "Env files" : "Env files: one set of configurations each";
    post({ type: "previewSetup", setup: setupValue() });
  }

  function openSetup() {
    const p = state.project;
    $("setupFlavorList").replaceChildren(
      ...p.flavors.map((f) =>
        el("label", { class: "check" }, [
          el("input", { type: "checkbox", name: "setupFlavor", value: f.name, checked: true }),
          f.name,
          el("span", { class: "muted small", textContent: f.platforms.join(", ") }),
        ]),
      ),
    );
    $("setupNoFlavors").hidden = p.flavors.length > 0;
    $("setupEnvList").replaceChildren(
      ...p.envFiles.map((file) =>
        el("label", { class: "check" }, [
          el("input", { type: "checkbox", name: "setupEnv", value: file, checked: true }),
          el("code", { textContent: file }),
        ]),
      ),
    );
    $("setupProgram").replaceChildren(
      ...(p.entryPoints.length ? p.entryPoints : ["lib/main.dart"]).map((e) => el("option", { value: e, textContent: e })),
    );
    updateSetupSections();
    $("setup").showModal();
  }

  $("setupForm").addEventListener("change", updateSetupSections);
  $("setupCancel").addEventListener("click", () => $("setup").close());
  $("setupAdd").addEventListener("click", () => {
    post({ type: "quickSetup", setup: setupValue() });
    $("setup").close();
  });

  function renderSetupPreview(configs) {
    const fresh = configs.filter((c) => !c.exists).length;
    $("setupPreview").replaceChildren(
      ...configs.map((c) =>
        el("li", { class: c.exists ? "exists" : "" }, [
          el("span", { class: "item-name", textContent: c.name }),
          c.exists ? badge("exists", "") : undefined,
          el("code", { class: "small", textContent: c.command }),
        ]),
      ),
    );
    if (!configs.length) {
      $("setupPreview").replaceChildren(el("li", { class: "muted", textContent: "Pick at least one mode." }));
    }
    $("setupAdd").disabled = fresh === 0;
    $("setupAdd").textContent = fresh ? `Add ${fresh}` : "Add";
  }

  $("openSetup").addEventListener("click", openSetup);
  $("emptySetup").addEventListener("click", openSetup);
  $("addBlank").addEventListener("click", () => post({ type: "add" }));
  $("emptyBlank").addEventListener("click", () => post({ type: "add" }));
  $("editJson").addEventListener("click", () => post({ type: "openJson" }));
  $("rescan").addEventListener("click", () => post({ type: "rescan" }));

  window.addEventListener("message", (event) => {
    const message = event.data;
    switch (message.type) {
      case "state":
        state = message;
        render();
        break;
      case "select":
        // Sent just before the state that holds the new configuration.
        select(message.index);
        shownIndex = -1;
        break;
      case "setupPreview":
        renderSetupPreview(message.configs);
        break;
    }
  });

  post({ type: "ready" });
})();
