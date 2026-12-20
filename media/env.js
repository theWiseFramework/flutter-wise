// @ts-check
/* Runs inside the env editor page. The extension owns the files: every edit
   is sent to it, and the page redraws from the state it posts back. */
(() => {
  // @ts-ignore: provided by VS Code
  const vscode = acquireVsCodeApi();
  const $ = (id) => /** @type {any} */ (document.getElementById(id));

  const saved = vscode.getState() || {};
  let query = saved.query || "";
  let reveal = Boolean(saved.reveal);
  /** @type {any} */
  let state;
  /** A key just added, whose cell in this file gets focus once it shows. */
  let focusKey;

  $("search").value = query;
  $("reveal").checked = reveal;

  const persist = () => vscode.setState({ query, reveal });
  const post = (message) => vscode.postMessage(message);

  function el(tag, props = {}, children = []) {
    const node = document.createElement(tag);
    for (const [name, value] of Object.entries(props)) {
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
    node.append(...children);
    return node;
  }

  function iconButton(label, text, onClick, extraClass = "") {
    return el("button", {
      type: "button",
      class: `icon ${extraClass}`,
      title: label,
      "aria-label": label,
      textContent: text,
      onclick: onClick,
    });
  }

  function missingCount(file) {
    if (file.error) {
      return 0;
    }
    return state.keys.filter((key) => !(key in file.values)).length;
  }

  function renderHead() {
    const row = el("tr", {}, [el("th", { class: "key-col", textContent: "Key" })]);
    for (const file of state.files) {
      const active = file.file === state.active;
      const missing = missingCount(file);
      const name = el("button", {
        type: "button",
        class: "env-name",
        textContent: file.name,
        title: active ? "This file" : `Open ${file.name}.json`,
        disabled: active,
        onclick: () => post({ type: "openEnv", file: file.file }),
      });
      const badges = el("div", { class: "badges" });
      if (active) {
        badges.append(el("span", { class: "badge active", textContent: "this file" }));
      }
      if (file.error) {
        badges.append(el("span", { class: "badge error", textContent: "invalid JSON", title: file.error }));
      } else if (missing) {
        badges.append(
          el("span", {
            class: "badge warn",
            textContent: `${missing} missing`,
            title: "Keys the other environments have but this one doesn't",
          }),
        );
      }
      const actions = el("div", { class: "actions" }, [
        ...(state.canRun && !file.error
          ? [iconButton(`flutter run with ${file.name}.json`, "▶", () => post({ type: "run", file: file.file }), "run")]
          : []),
        iconButton(`Open ${file.name}.json as text`, "{ }", () => post({ type: "openJson", file: file.file })),
      ]);
      row.append(
        el("th", { class: `env-col${active ? " is-active" : ""}` }, [
          el("div", { class: "env-head" }, [name, actions]),
          badges,
        ]),
      );
    }
    $("head").replaceChildren(row);
    // Columns keep a usable width; past that the table scrolls sideways.
    $("table").style.minWidth = `${240 + state.files.length * 220}px`;
  }

  function valueCell(file, key) {
    const active = file.file === state.active;
    const td = el("td", { class: active ? "is-active" : "" });
    if (file.error) {
      td.className += " unavailable";
      return td;
    }
    const present = key in file.values;
    const value = present ? file.values[key] : "";
    const secret = state.secrets.includes(key);
    const input = el("input", {
      type: secret && !reveal ? "password" : "text",
      value,
      spellcheck: false,
      autocomplete: "off",
      placeholder: present ? "" : "missing",
      class: `value kind-${present ? file.kinds[key] : "missing"}`,
      "aria-label": `${key} in ${file.name}`,
      dataset: { role: "value", key, file: file.file, original: value, present: String(present) },
    });
    // A secret shows while it is being edited.
    if (secret && !reveal) {
      input.addEventListener("focus", () => (input.type = "text"));
      input.addEventListener("blur", () => (input.type = "password"));
    }
    input.addEventListener("change", () => {
      if (input.value === value && present) {
        return;
      }
      post({ type: "set", file: file.file, key, raw: input.value });
    });
    input.addEventListener("keydown", (event) => {
      if (event.key === "Enter") {
        input.blur();
      } else if (event.key === "Escape") {
        input.value = value;
        input.blur();
      }
    });
    td.append(input);
    return td;
  }

  function keyCell(key, missingAnywhere) {
    const input = el("input", {
      type: "text",
      value: key,
      spellcheck: false,
      autocomplete: "off",
      class: "key",
      "aria-label": `Key ${key}`,
      dataset: { role: "key", key, original: key },
    });
    input.addEventListener("change", () => {
      const to = input.value.trim();
      if (!to) {
        input.value = key;
        return;
      }
      post({ type: "renameKey", from: key, to });
    });
    input.addEventListener("keydown", (event) => {
      if (event.key === "Enter") {
        input.blur();
      } else if (event.key === "Escape") {
        input.value = key;
        input.blur();
      }
    });
    const marks = el("span", { class: "marks" });
    if (state.secrets.includes(key)) {
      marks.append(el("span", { class: "mark secret", title: "Looks like a secret", textContent: "●" }));
    }
    if (missingAnywhere) {
      marks.append(el("span", { class: "mark warn", title: "Missing in some environments", textContent: "!" }));
    }
    return el("th", { class: "key-col" }, [
      el("div", { class: "key-cell" }, [
        input,
        marks,
        iconButton(`Delete ${key} from every environment`, "✕", () => post({ type: "deleteKey", key }), "delete"),
      ]),
    ]);
  }

  function renderBody() {
    const needle = query.trim().toLowerCase();
    const keys = state.keys.filter((key) => !needle || key.toLowerCase().includes(needle));
    const valid = state.files.filter((file) => !file.error);
    const rows = keys.map((key) => {
      const missingAnywhere = valid.some((file) => !(key in file.values));
      return el("tr", { class: missingAnywhere ? "has-missing" : "" }, [
        keyCell(key, missingAnywhere),
        ...state.files.map((file) => valueCell(file, key)),
      ]);
    });
    $("body").replaceChildren(...rows);
    $("empty").hidden = state.keys.length > 0;
    $("addKeyHint").colSpan = Math.max(state.files.length, 1);
    $("addKeyHint").textContent =
      needle && keys.length === 0 && state.keys.length ? `No keys match “${query.trim()}”.` : "";
  }

  function renderSummary() {
    const count = state.files.length;
    const keyCount = state.keys.length;
    $("summary").textContent = `${state.folder} · ${count} ${count === 1 ? "environment" : "environments"} · ${keyCount} ${keyCount === 1 ? "key" : "keys"}`;
  }

  /** Redraws, keeping focus, caret and any unsent typing where they were. */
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

    if (focusKey && state.keys.includes(focusKey)) {
      const cell = [...document.querySelectorAll('[data-role="value"]')].find(
        (node) =>
          /** @type {any} */ (node).dataset.key === focusKey &&
          /** @type {any} */ (node).dataset.file === state.active,
      );
      focusKey = undefined;
      if (cell) {
        /** @type {any} */ (cell).focus();
        return;
      }
    }

    if (keep) {
      const match = [...document.querySelectorAll(`[data-role="${keep.role}"]`)].find(
        (node) =>
          /** @type {any} */ (node).dataset.key === keep.key &&
          /** @type {any} */ (node).dataset.file === keep.file,
      );
      if (match) {
        const input = /** @type {any} */ (match);
        if (keep.edited) {
          input.value = keep.value;
        }
        input.focus();
        try {
          input.setSelectionRange(keep.start, keep.end);
        } catch {
          // Not every input type has a caret.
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

  $("reveal").addEventListener("change", () => {
    reveal = $("reveal").checked;
    persist();
    if (state) {
      renderBody();
    }
  });

  $("addEnv").addEventListener("click", () => post({ type: "addEnv" }));

  $("addKeyForm").addEventListener("submit", (event) => {
    event.preventDefault();
    const key = $("newKey").value.trim();
    if (!key) {
      return;
    }
    if (state && state.keys.includes(key)) {
      $("addKeyHint").textContent = `“${key}” already exists.`;
      return;
    }
    $("newKey").value = "";
    $("addKeyHint").textContent = "";
    focusKey = key;
    post({ type: "addKey", key });
  });

  window.addEventListener("message", (event) => {
    const message = event.data;
    if (message.type === "state") {
      state = message;
      render();
    }
  });

  post({ type: "ready" });
})();
