// @ts-check
/* Runs inside the Translations page. The extension owns the ARB files: each
   edit is sent to it, and the page redraws from the state it posts back. */
(() => {
  // @ts-ignore: provided by VS Code
  const vscode = acquireVsCodeApi();
  const $ = (id) => /** @type {any} */ (document.getElementById(id));
  const post = (message) => vscode.postMessage(message);

  const saved = vscode.getState() || {};
  let query = saved.query || "";
  let onlyMissing = Boolean(saved.onlyMissing);
  /** @type {any} */
  let state;
  let focusKey;

  $("search").value = query;
  $("onlyMissing").checked = onlyMissing;
  const persist = () => vscode.setState({ query, onlyMissing });

  const languageNames = (() => {
    try {
      return new Intl.DisplayNames(["en"], { type: "language" });
    } catch {
      return undefined;
    }
  })();
  function languageName(locale) {
    try {
      return languageNames ? languageNames.of(locale.replace(/_/g, "-")) : "";
    } catch {
      return "";
    }
  }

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

  const template = () => state.files.find((f) => f.template);
  const translatable = () => state.files.filter((f) => !f.error);
  const isMissing = (file, key) => !(key in file.values) || file.values[key] === "";

  function autoGrow(area) {
    area.style.height = "auto";
    area.style.height = `${area.scrollHeight + 2}px`;
  }

  /* ---------- header ---------- */

  // Set through CSSOM: the page's CSP blocks inline style attributes.
  function fill(pct) {
    const node = el("div", { class: `fill${pct === 100 ? " full" : ""}` });
    node.style.width = `${pct}%`;
    return node;
  }

  function renderHead() {
    const row = el("tr", {}, [el("th", { class: "key-col", textContent: "Message" })]);
    for (const file of state.files) {
      const done = file.error ? 0 : state.keys.filter((key) => !isMissing(file, key)).length;
      const pct = state.keys.length ? Math.round((done / state.keys.length) * 100) : 100;
      const problems = Object.keys(file.problems).length;
      const name = languageName(file.locale);
      row.append(
        el("th", { class: `lang${file.template ? " is-template" : ""}` }, [
          el("div", { class: "lang-head" }, [
            el("div", {}, [
              el("span", { class: "locale", textContent: file.locale }),
              name ? el("span", { class: "lang-name", textContent: name }) : undefined,
            ]),
            el("button", {
              type: "button",
              class: "icon",
              title: `Open ${file.name} as JSON`,
              "aria-label": `Open ${file.name} as JSON`,
              textContent: "{ }",
              onclick: () => post({ type: "openJson", file: file.file }),
            }),
          ]),
          file.error
            ? el("span", { class: "badge error", textContent: "invalid JSON", title: file.error })
            : el("div", { class: "progress-row" }, [
                el("div", { class: "bar", title: `${done} of ${state.keys.length} translated` }, [fill(pct)]),
                el("span", { class: "pct", textContent: `${pct}%` }),
              ]),
          el("div", { class: "badges" }, [
            file.template ? el("span", { class: "badge template", textContent: "template" }) : undefined,
            problems
              ? el("span", { class: "badge warn", textContent: `${problems} placeholder ${problems === 1 ? "issue" : "issues"}` })
              : undefined,
          ]),
        ]),
      );
    }
    $("head").replaceChildren(row);
    $("table").style.minWidth = `${280 + state.files.length * 260}px`;
  }

  /* ---------- body ---------- */

  function onEditKeys(input, original, commit) {
    input.addEventListener("keydown", (event) => {
      if (event.key === "Enter" && !event.shiftKey) {
        event.preventDefault();
        input.blur();
      } else if (event.key === "Escape") {
        input.value = original;
        if (input.tagName === "TEXTAREA") {
          autoGrow(input);
        }
        input.blur();
      }
    });
    input.addEventListener("change", commit);
  }

  function keyCell(key) {
    const keyInput = el("input", {
      type: "text",
      value: key,
      class: "key",
      spellcheck: false,
      autocomplete: "off",
      "aria-label": `Message key ${key}`,
      dataset: { role: "key", key, original: key },
    });
    onEditKeys(keyInput, key, () => {
      const to = keyInput.value.trim();
      if (!to) {
        keyInput.value = key;
        return;
      }
      post({ type: "renameKey", from: key, to });
    });

    const description = state.descriptions[key] || "";
    const desc = el("input", {
      type: "text",
      value: description,
      class: "desc",
      placeholder: "Add a note for translators",
      spellcheck: true,
      "aria-label": `Description of ${key}`,
      dataset: { role: "desc", key, original: description },
    });
    onEditKeys(desc, description, () => post({ type: "describe", key, value: desc.value }));

    const chips = (state.placeholders[key] || []).map((name) => el("span", { class: "chip", textContent: `{${name}}` }));
    return el("th", { class: "key-col" }, [
      el("div", { class: "key-row" }, [
        keyInput,
        el("button", {
          type: "button",
          class: "icon delete",
          title: `Delete ${key} from every language`,
          "aria-label": `Delete ${key}`,
          textContent: "✕",
          onclick: () => post({ type: "deleteKey", key }),
        }),
      ]),
      chips.length ? el("div", { class: "chips" }, chips) : undefined,
      desc,
    ]);
  }

  function valueCell(file, key) {
    const td = el("td", { class: file.template ? "is-template" : "" });
    if (file.error) {
      td.className += " unavailable";
      return td;
    }
    const present = key in file.values;
    const value = present ? file.values[key] : "";
    const problem = file.problems[key];
    const area = el("textarea", {
      rows: 1,
      value,
      spellcheck: true,
      placeholder: file.template ? "" : "Not translated",
      class: `value${!value ? " missing" : ""}${problem ? " problem" : ""}`,
      dir: /^(ar|he|fa|ur|ps|yi)([_-]|$)/.test(file.locale) ? "rtl" : "auto",
      lang: file.locale.replace(/_/g, "-"),
      "aria-label": `${key} in ${file.locale}`,
      dataset: { role: "value", key, file: file.file, original: value },
    });
    area.addEventListener("input", () => autoGrow(area));
    onEditKeys(area, value, () => {
      if (area.value !== value || !present) {
        post({ type: "set", file: file.file, key, value: area.value });
      }
    });
    td.append(area);

    const source = template() && template().values[key];
    if (!value && !file.template && source) {
      td.append(
        el("button", {
          type: "button",
          class: "copy-template",
          textContent: "Copy from template",
          title: "Start from the template text",
          onclick: () => post({ type: "set", file: file.file, key, value: source }),
        }),
      );
    }
    if (problem) {
      const parts = [];
      if (problem.missing.length) {
        parts.push(`Missing ${problem.missing.map((n) => `{${n}}`).join(", ")}`);
      }
      if (problem.extra.length) {
        parts.push(`Unknown ${problem.extra.map((n) => `{${n}}`).join(", ")}`);
      }
      td.append(el("p", { class: "problem-text", textContent: parts.join(" · ") }));
    }
    return td;
  }

  function matches(key) {
    const needle = query.trim().toLowerCase();
    if (onlyMissing && !translatable().some((f) => isMissing(f, key))) {
      return false;
    }
    if (!needle) {
      return true;
    }
    return (
      key.toLowerCase().includes(needle) ||
      state.files.some((f) => String(f.values[key] ?? "").toLowerCase().includes(needle)) ||
      (state.descriptions[key] || "").toLowerCase().includes(needle)
    );
  }

  function renderBody() {
    const keys = state.keys.filter(matches);
    $("body").replaceChildren(
      ...keys.map((key) =>
        el("tr", { class: translatable().some((f) => isMissing(f, key)) ? "has-missing" : "" }, [
          keyCell(key),
          ...state.files.map((file) => valueCell(file, key)),
        ]),
      ),
    );
    for (const area of document.querySelectorAll("textarea.value")) {
      autoGrow(area);
    }
    $("noMatch").hidden = keys.length > 0;
    $("noMatch").textContent = state.keys.length
      ? onlyMissing && !query
        ? "Everything is translated."
        : "No messages match."
      : "No messages yet. Add the first one below.";
  }

  function renderSummary() {
    const langs = state.files.length;
    const keys = state.keys.length;
    $("summary").textContent = `${state.folder} · ${langs} ${langs === 1 ? "language" : "languages"} · ${keys} ${keys === 1 ? "message" : "messages"}`;
    $("generate").hidden = !state.canGenerate;
  }

  function render() {
    const focused = /** @type {any} */ (document.activeElement);
    const keep =
      focused && focused.dataset && focused.dataset.role
        ? {
            role: focused.dataset.role,
            key: focused.dataset.key,
            file: focused.dataset.file,
            value: focused.value,
            edited: focused.value !== focused.dataset.original,
            start: focused.selectionStart,
            end: focused.selectionEnd,
          }
        : undefined;

    renderSummary();
    renderHead();
    renderBody();

    const find = (role, key, file) =>
      /** @type {any} */ (
        [...document.querySelectorAll(`[data-role="${role}"]`)].find(
          (n) => /** @type {any} */ (n).dataset.key === key && /** @type {any} */ (n).dataset.file === file,
        )
      );
    if (focusKey) {
      const node = find("value", focusKey, state.files[1] ? state.files[1].file : undefined) || find("desc", focusKey, undefined);
      focusKey = undefined;
      if (node) {
        node.focus();
        node.scrollIntoView({ block: "center" });
        return;
      }
    }
    if (keep) {
      const node = find(keep.role, keep.key, keep.file);
      if (node) {
        if (keep.edited) {
          node.value = keep.value;
        }
        node.focus();
        try {
          node.setSelectionRange(keep.start, keep.end);
        } catch {
          // Not every input has a caret.
        }
      }
    }
  }

  $("search").addEventListener("input", () => {
    query = $("search").value;
    persist();
    if (state) {
      renderBody();
    }
  });
  $("onlyMissing").addEventListener("change", () => {
    onlyMissing = $("onlyMissing").checked;
    persist();
    if (state) {
      renderBody();
    }
  });
  $("addLocale").addEventListener("click", () => post({ type: "addLocale" }));
  $("generate").addEventListener("click", () => post({ type: "generate" }));

  $("addKey").addEventListener("submit", (event) => {
    event.preventDefault();
    const key = $("newKey").value.trim();
    if (!key) {
      $("newKey").focus();
      return;
    }
    if (!/^[a-z][A-Za-z0-9_]*$/.test(key)) {
      $("addError").textContent = "Start with a lowercase letter, then letters, digits or _.";
      return;
    }
    if (state && state.keys.includes(key)) {
      $("addError").textContent = `“${key}” already exists.`;
      return;
    }
    $("addError").textContent = "";
    focusKey = key;
    post({ type: "addKey", key, value: $("newText").value });
    $("newKey").value = "";
    $("newText").value = "";
  });

  window.addEventListener("message", (event) => {
    if (event.data.type === "state") {
      state = event.data;
      render();
    }
  });

  post({ type: "ready" });
})();
