// @ts-check
/* Runs inside the App identity page. The extension reads and writes the
   native files; the page draws what it posts. */
(() => {
  // @ts-ignore: provided by VS Code
  const vscode = acquireVsCodeApi();
  const $ = (id) => /** @type {any} */ (document.getElementById(id));
  const post = (message) => vscode.postMessage(message);

  /** @type {any} */
  let state;
  const saved = vscode.getState() || {};
  let tab = saved.tab || "identity";
  /** A field to focus after the next redraw: a usage description just switched on. */
  let focusNext = "";
  const draft = saved.draft || { name: "", android: true, ios: true, androidSuffix: "", iosSuffix: "", env: true, touched: false };

  function save() {
    vscode.setState({ tab, draft });
  }

  function el(tag, props = {}, children = []) {
    const node = document.createElement(tag);
    for (const [name, value] of Object.entries(props)) {
      if (value === undefined || value === false || value === null) {
        continue;
      }
      if (name === "dataset") {
        Object.assign(node.dataset, value);
      } else if (name === "class") {
        node.className = value;
      } else if (name.startsWith("on")) {
        node.addEventListener(name.slice(2), value);
      } else if (name in node) {
        node[name] = value;
      } else {
        node.setAttribute(name, value);
      }
    }
    node.append(...children.filter((c) => c !== undefined && c !== null && c !== false));
    return node;
  }

  /** An input that saves on Enter or blur, and reverts on Escape. */
  function field(value, onCommit, props = {}) {
    const input = el("input", { type: "text", value: value ?? "", spellcheck: false, ...props });
    input.dataset.original = value ?? "";
    input.addEventListener("keydown", (event) => {
      if (event.key === "Enter") {
        input.blur();
      } else if (event.key === "Escape") {
        input.value = input.dataset.original;
        input.blur();
      }
    });
    input.addEventListener("change", () => {
      const next = input.value.trim();
      if (next !== input.dataset.original) {
        onCommit(next, input);
      }
    });
    return input;
  }

  const SDK_NAMES = {
    21: "5.0",
    23: "6.0",
    24: "7.0",
    26: "8.0",
    28: "9",
    29: "10",
    30: "11",
    31: "12",
    33: "13",
    34: "14",
    35: "15",
    36: "16",
  };
  function sdkLabel(level) {
    return SDK_NAMES[level] ? `Android ${SDK_NAMES[level]}` : "";
  }

  /* ---------- hero ---------- */

  function appIcon(src, shape, label) {
    return el("figure", { class: `app-icon ${shape}` }, [
      src ? el("img", { src, alt: `${label} icon` }) : el("div", { class: "no-icon", textContent: "?" }),
      el("figcaption", { textContent: label }),
    ]);
  }

  function renderHero() {
    const a = state.android;
    const i = state.ios;
    const names = [a?.label, i?.displayName].filter(Boolean);
    const title = names[0] || state.project;
    $("hero").replaceChildren(
      el("div", { class: "icons" }, [a ? appIcon(a.icon, "round", "Android") : undefined, i ? appIcon(i.icon, "squircle", "iOS") : undefined]),
      el("div", { class: "hero-text" }, [
        el("h1", { textContent: title }),
        el("p", { class: "muted" }, [
          el("span", { class: "mono", textContent: state.project }),
          state.version ? ` · version ${state.version}` : "",
          !a ? " · no android/ folder" : "",
          !i ? " · no ios/ folder" : "",
        ]),
      ]),
    );
  }

  /* ---------- identity ---------- */

  function row(label, help, androidCell, iosCell, extra) {
    return el("div", { class: "id-row" }, [
      el("div", { class: "id-label" }, [el("b", { textContent: label }), help ? el("p", { class: "muted small", textContent: help }) : undefined]),
      el("div", { class: "id-cell" }, [androidCell ?? el("span", { class: "muted", textContent: "—" })]),
      el("div", { class: "id-cell" }, [iosCell ?? el("span", { class: "muted", textContent: "—" })]),
      extra ? el("div", { class: "id-extra" }, [extra]) : undefined,
    ]);
  }

  function source(text, file) {
    return el("button", { type: "button", class: "source", textContent: text, title: "Open the file", onclick: () => post({ type: "open", file }) });
  }

  function renderIdentity() {
    const a = state.android;
    const i = state.ios;

    const nameDiffers = a && i && a.label && i.displayName && a.label !== i.displayName;
    const nameRow = row(
      "Display name",
      "Shown under the icon on the home screen.",
      a
        ? el("div", { class: "stack" }, [
            field(a.label, (value) => post({ type: "setName", platforms: ["android"], value }), { "aria-label": "Android app name" }),
            source(a.labelFrom, a.labelFrom.startsWith("strings") ? "strings" : "manifest"),
          ])
        : undefined,
      i
        ? el("div", { class: "stack" }, [
            field(i.displayName ?? "", (value) => post({ type: "setName", platforms: ["ios"], value }), {
              "aria-label": "iOS app name",
              placeholder: i.bundleName ? `${i.bundleName} (CFBundleName)` : "",
            }),
            source("Info.plist · CFBundleDisplayName", "plist"),
          ])
        : undefined,
      nameDiffers
        ? el("div", { class: "mismatch" }, [
            "The names differ. ",
            el("button", { type: "button", class: "link", textContent: `Use “${a.label}” on iOS`, onclick: () => post({ type: "setName", platforms: ["ios"], value: a.label }) }),
            " · ",
            el("button", { type: "button", class: "link", textContent: `Use “${i.displayName}” on Android`, onclick: () => post({ type: "setName", platforms: ["android"], value: i.displayName }) }),
          ])
        : undefined,
    );

    const idDiffers = a?.applicationId?.value && i?.bundleId && a.applicationId.value !== i.bundleId;
    const idRow = row(
      "App ID",
      "How the stores and the phone tell your app apart. Don't change it after publishing.",
      a
        ? a.applicationId?.value !== undefined
          ? el("div", { class: "stack" }, [
              field(a.applicationId.value, (value, input) => {
                input.value = input.dataset.original;
                post({ type: "setAppId", platform: "android", value });
              }, { class: "mono", "aria-label": "Android application ID" }),
              source(`${a.gradleFile} · applicationId`, "gradle"),
            ])
          : el("span", { class: "muted mono", textContent: a.applicationId?.raw ?? "not set" })
        : undefined,
      i
        ? i.bundleId
          ? el("div", { class: "stack" }, [
              field(i.bundleId, (value, input) => {
                input.value = input.dataset.original;
                post({ type: "setAppId", platform: "ios", value });
              }, { class: "mono", "aria-label": "iOS bundle ID" }),
              source("project.pbxproj · PRODUCT_BUNDLE_IDENTIFIER", "pbxproj"),
            ])
          : el("span", { class: "muted", textContent: "not found" })
        : undefined,
      idDiffers
        ? el("div", { class: "note" }, [
            "The IDs differ between platforms. That's allowed, but Firebase, deep links and store listings are simpler when they match.",
          ])
        : undefined,
    );

    const sdkField = (setting, key, labelText) => {
      if (!setting) {
        return el("span", { class: "muted", textContent: "not set" });
      }
      const isDefault = setting.value === undefined;
      const input = field(isDefault ? "" : setting.value, (value) => post({ type: "setSdk", key, value }), {
        class: "mono narrow",
        inputmode: "numeric",
        placeholder: isDefault ? "default" : "",
        "aria-label": labelText,
      });
      return el("div", { class: "stack" }, [
        el("div", { class: "row" }, [input, el("span", { class: "muted small", textContent: isDefault ? setting.raw : sdkLabel(Number(setting.value)) })]),
      ]);
    };

    const minRow = row(
      "Minimum OS",
      "Older phones can't install the app.",
      a ? sdkField(a.minSdk, "minSdk", "Android minimum SDK") : undefined,
      i
        ? el("div", { class: "stack" }, [
            el("div", { class: "row" }, [
              field(i.deploymentTarget ?? "", (value) => post({ type: "setIosTarget", value }), { class: "mono narrow", "aria-label": "iOS deployment target" }),
              el("span", { class: "muted small", textContent: "iOS" }),
            ]),
            i.podfilePlatform !== undefined && i.podfilePlatform !== i.deploymentTarget
              ? el("span", { class: "warn-text small", textContent: i.podfilePlatform ? `Podfile says ${i.podfilePlatform}: saving updates both.` : "Podfile platform line is commented out." })
              : undefined,
          ])
        : undefined,
    );

    const targetRow = a
      ? row("Target SDK", "Google Play requires a recent one for updates.", sdkField(a.targetSdk, "targetSdk", "Android target SDK"), el("span", { class: "muted small", textContent: "Set by Xcode" }))
      : undefined;

    const extraRows = a
      ? [
          row("Namespace", "Package of the generated Kotlin/Java code. Separate from the App ID.", el("span", { class: "mono", textContent: a.namespace ?? "—" }), undefined),
          row("Compile SDK", undefined, el("span", { class: "mono", textContent: a.compileSdk?.raw ?? "—" }), undefined),
        ]
      : [];

    $("identity").replaceChildren(
      el("div", { class: "id-grid" }, [
        el("div", { class: "id-row head" }, [el("div"), el("div", { class: "platform android", textContent: "Android" }), el("div", { class: "platform ios", textContent: "iOS" })]),
        nameRow,
        idRow,
        minRow,
        targetRow,
        ...extraRows,
        row("Version", "Both read it from pubspec.yaml.", el("span", { class: "mono", textContent: state.version ?? "—" }), el("span", { class: "mono", textContent: state.version ?? "—" })),
      ]),
    );
  }

  /* ---------- flavors ---------- */

  function check(on, label) {
    return el("span", { class: on ? "check on" : "check off", title: label }, [on ? "✓" : "✕", " ", label]);
  }

  function renderFlavors() {
    const a = state.android;
    const i = state.ios;
    const names = new Set([...(a?.flavors ?? []).map((f) => f.name), ...(i?.flavors ?? []), ...(i?.schemes ?? []).filter((s) => s !== "Runner")]);
    const flavors = [...names].sort();

    const appId = a?.applicationId?.value;
    const rows = flavors.map((name) => {
      const af = a?.flavors.find((f) => f.name === name);
      const androidId = af ? af.applicationId ?? (appId ? appId + (af.applicationIdSuffix ?? "") : af.applicationIdSuffix) : undefined;
      const iosConfigs = i ? i.configs.filter((c) => c.name.endsWith(`-${name}`)) : [];
      const iosId = iosConfigs.find((c) => c.name === `Release-${name}`)?.bundleId;
      const hasScheme = i?.schemes.includes(name);
      const hasConfigs = i?.flavors.includes(name);
      const env = state.envFiles.find((f) => f.replace(/^envs?\//, "").replace(/\.json$/, "") === name);
      const complete = (!a || af) && (!i || (hasScheme && hasConfigs));
      return el("tr", {}, [
        el("td", {}, [el("b", { class: "mono", textContent: name }), complete ? undefined : el("span", { class: "badge warn", textContent: "incomplete" })]),
        el("td", {}, a ? [af ? el("span", { class: "mono small", textContent: androidId ?? "same ID" }) : check(false, "missing")] : [el("span", { class: "muted", textContent: "—" })]),
        el("td", {}, i ? [
          hasConfigs ? el("div", { class: "mono small", textContent: iosId ?? "" }) : undefined,
          el("div", { class: "row tight" }, [check(Boolean(hasConfigs), "configs"), check(Boolean(hasScheme), "scheme")]),
        ] : [el("span", { class: "muted", textContent: "—" })]),
        el("td", {}, [env ? el("span", { class: "mono small", textContent: env }) : el("span", { class: "muted", textContent: "—" })]),
        el("td", { class: "mono small muted", textContent: `--flavor ${name}` }),
      ]);
    });

    const table = flavors.length
      ? el("table", {}, [
          el("thead", {}, [el("tr", {}, ["Flavor", "Android ID", "iOS", "Env file", "Run with"].map((h) => el("th", { textContent: h })))]),
          el("tbody", {}, rows),
        ])
      : el("div", { class: "empty" }, [
          el("b", { textContent: "No flavors yet" }),
          el("p", { class: "muted", textContent: "Flavors let dev, staging and prod builds sit side by side on one phone, each with its own ID, name and settings." }),
        ]);

    // New flavor form
    const suggestions = ["dev", "staging", "prod"].filter((n) => !names.has(n));
    const syncSuffixes = () => {
      if (!draft.touched) {
        draft.androidSuffix = draft.name && draft.name !== "prod" ? `.${draft.name}` : "";
        draft.iosSuffix = draft.androidSuffix;
      }
    };
    const nameInput = el("input", {
      type: "text",
      value: draft.name,
      placeholder: "e.g. dev",
      class: "mono",
      spellcheck: false,
      "aria-label": "Flavor name",
      oninput: (event) => {
        draft.name = event.currentTarget.value.trim();
        syncSuffixes();
        save();
        androidSuffix.value = draft.androidSuffix;
        iosSuffix.value = draft.iosSuffix;
        updatePreview();
      },
    });
    const suffixInput = (key, label) =>
      el("input", {
        type: "text",
        value: draft[key],
        class: "mono narrow",
        placeholder: "none",
        spellcheck: false,
        "aria-label": label,
        oninput: (event) => {
          draft[key] = event.currentTarget.value.trim();
          draft.touched = true;
          save();
          updatePreview();
        },
      });
    const androidSuffix = suffixInput("androidSuffix", "Android ID suffix");
    const iosSuffix = suffixInput("iosSuffix", "iOS bundle ID suffix");
    const toggle = (key, label, disabled) =>
      el("label", { class: "toggle" }, [
        el("input", {
          type: "checkbox",
          checked: draft[key] && !disabled,
          disabled,
          onchange: (event) => {
            draft[key] = event.currentTarget.checked;
            save();
            updatePreview();
          },
        }),
        label,
      ]);
    const preview = el("div", { class: "preview" });
    const create = el("button", { type: "button", class: "primary", textContent: "Create flavor" });
    const valid = () => /^[a-z][a-zA-Z0-9]*$/.test(draft.name) && !names.has(draft.name) && ((draft.android && a) || (draft.ios && i));
    function updatePreview() {
      const lines = [];
      if (draft.name && !/^[a-z][a-zA-Z0-9]*$/.test(draft.name)) {
        lines.push(el("div", { class: "bad-text", textContent: "Start with a lowercase letter; use only letters and digits." }));
      } else if (names.has(draft.name)) {
        lines.push(el("div", { class: "bad-text", textContent: `“${draft.name}” already exists.` }));
      } else if (draft.name) {
        if (a && draft.android) {
          lines.push(el("div", {}, ["Android ", el("span", { class: "mono", textContent: (appId ?? "") + draft.androidSuffix })]));
        }
        if (i && draft.ios) {
          lines.push(el("div", {}, ["iOS ", el("span", { class: "mono", textContent: (i.bundleId ?? "") + draft.iosSuffix }), el("span", { class: "muted", textContent: ` · Debug-${draft.name}, Release-${draft.name}, Profile-${draft.name} · scheme ${draft.name}` })]));
        }
        if (draft.env && state.envFiles.length) {
          const envFile = `${state.envFiles[0].split("/")[0]}/${draft.name}.json`;
          const envExists = state.envFiles.includes(envFile);
          lines.push(el("div", {}, ["Env ", el("span", { class: "mono", textContent: envFile }), envExists ? el("span", { class: "muted", textContent: " · already exists, kept as it is" }) : undefined]));
        }
        if (draft.androidSuffix || draft.iosSuffix) {
          lines.push(el("div", { class: "muted small", textContent: "A suffix lets this flavor install next to the others." }));
        }
      }
      preview.replaceChildren(...lines);
      create.disabled = !valid();
    }
    create.addEventListener("click", () => {
      if (!valid()) {
        return;
      }
      post({
        type: "addFlavor",
        name: draft.name,
        android: Boolean(draft.android && a),
        ios: Boolean(draft.ios && i),
        androidSuffix: draft.androidSuffix,
        iosSuffix: draft.iosSuffix,
        env: Boolean(draft.env && state.envFiles.length),
      });
    });

    const form = el("div", { class: "card new-flavor" }, [
      el("h2", { textContent: "New flavor" }),
      el("div", { class: "form-grid" }, [
        el("label", {}, [el("span", { textContent: "Name" }), el("div", { class: "row" }, [nameInput, ...suggestions.map((s) =>
          el("button", { type: "button", class: "chip", textContent: s, onclick: () => {
            nameInput.value = s;
            nameInput.dispatchEvent(new Event("input"));
          } }))])]),
        a ? el("label", {}, [el("span", { textContent: "Android ID suffix" }), androidSuffix]) : undefined,
        i ? el("label", {}, [el("span", { textContent: "iOS bundle ID suffix" }), iosSuffix]) : undefined,
      ]),
      el("div", { class: "row" }, [
        toggle("android", "Android", !a),
        toggle("ios", "iOS", !i),
        state.envFiles.length ? toggle("env", "Env file", false) : undefined,
      ]),
      preview,
      el("div", { class: "row" }, [
        create,
        el("span", { class: "muted small", textContent: "You'll be asked to confirm. Commit first so you can review the native changes." }),
      ]),
    ]);

    $("flavors").replaceChildren(
      table,
      flavors.length
        ? el("div", { class: "row hint" }, [
            el("span", { class: "muted", textContent: "Run and debug each flavor from launch.json." }),
            el("button", { type: "button", class: "link", textContent: "Set up launch configurations", onclick: () => post({ type: "launchSetup" }) }),
          ])
        : undefined,
      form,
    );
    updatePreview();
  }

  /* ---------- permissions ---------- */

  function renderPermissions() {
    const a = state.android;
    const i = state.ios;
    const known = new Set(state.capabilities.flatMap((c) => c.android));
    const rows = state.capabilities.map((cap) => {
      const androidOn = a && cap.android.length ? cap.android.filter((p) => a.permissions.includes(p)) : [];
      const androidState = !cap.android.length ? "na" : androidOn.length === cap.android.length ? "on" : androidOn.length ? "partial" : "off";
      const iosValue = i && cap.ios ? i.usage[cap.ios] : undefined;
      const iosOn = iosValue !== undefined;
      const anyOn = androidState === "on" || androidState === "partial" || iosOn;

      const androidCell = !a
        ? el("span", { class: "muted", textContent: "—" })
        : androidState === "na"
          ? el("span", { class: "muted small", textContent: "not needed" })
          : el("label", { class: "switch", title: cap.android.join("\n") }, [
              el("input", {
                type: "checkbox",
                checked: androidState === "on",
                indeterminate: androidState === "partial",
                "aria-label": `${cap.label} on Android`,
                onchange: (event) => post({ type: "permission", id: cap.id, platform: "android", on: event.currentTarget.checked }),
              }),
              el("span", { class: "slider" }),
            ]);

      let iosCell;
      if (!i) {
        iosCell = el("span", { class: "muted", textContent: "—" });
      } else if (!cap.ios) {
        iosCell = el("span", { class: "muted small", textContent: cap.note && cap.id === "notifications" ? "asked at runtime" : "not needed" });
      } else {
        iosCell = el("div", { class: "ios-cell" }, [
          el("label", { class: "switch", title: cap.ios }, [
            el("input", {
              type: "checkbox",
              checked: iosOn,
              "aria-label": `${cap.label} on iOS`,
              onchange: (event) => {
                if (event.currentTarget.checked) {
                  focusNext = `${cap.label} usage description`;
                }
                post({ type: "permission", id: cap.id, platform: "ios", on: event.currentTarget.checked });
              },
            }),
            el("span", { class: "slider" }),
          ]),
          iosOn
            ? field(iosValue, (value) => post({ type: "usage", key: cap.ios, value }), {
                class: `usage${iosValue.trim() ? "" : " invalid"}`,
                placeholder: cap.iosHint ? `Why it's needed, e.g. “${cap.iosHint}”` : "Why the app needs it (shown to the user)",
                "aria-label": `${cap.label} usage description`,
              })
            : undefined,
          iosOn && !iosValue.trim() ? el("span", { class: "bad-text small", textContent: "App Review rejects an empty description." }) : undefined,
        ]);
      }

      return el("div", { class: `perm-row${anyOn ? " active" : ""}` }, [
        el("div", { class: "perm-label" }, [el("b", { textContent: cap.label }), cap.note ? el("p", { class: "muted small", textContent: cap.note }) : undefined]),
        el("div", {}, [androidCell]),
        el("div", {}, [iosCell]),
      ]);
    });

    const others = a ? a.permissions.filter((p) => !known.has(p)) : [];
    const otherUsage = i ? Object.keys(i.usage).filter((k) => !state.capabilities.some((c) => c.ios === k)) : [];

    $("permissions").replaceChildren(
      el("p", { class: "muted intro", textContent: "Turn on what the app uses. Android permissions go in AndroidManifest.xml; iOS needs a description in Info.plist that's shown when the app asks." }),
      el("div", { class: "perm-grid" }, [
        el("div", { class: "perm-row head" }, [el("div"), el("div", { class: "platform android", textContent: "Android" }), el("div", { class: "platform ios", textContent: "iOS" })]),
        ...rows,
      ]),
      others.length || otherUsage.length
        ? el("div", { class: "card others" }, [
            el("h2", { textContent: "Also declared" }),
            ...others.map((p) =>
              el("div", { class: "row other" }, [
                el("span", { class: "mono small", textContent: p }),
                el("button", { type: "button", class: "icon danger", textContent: "✕", title: "Remove", "aria-label": `Remove ${p}`, onclick: () => post({ type: "removeAndroidPermission", name: p }) }),
              ]),
            ),
            ...otherUsage.map((k) =>
              el("div", { class: "row other" }, [
                el("span", { class: "mono small", textContent: k }),
                field(i.usage[k], (value) => post({ type: "usage", key: k, value }), { class: "usage", "aria-label": k }),
              ]),
            ),
          ])
        : undefined,
    );
  }

  /* ---------- tabs ---------- */

  function showTab(next) {
    tab = next;
    save();
    for (const button of document.querySelectorAll("[data-tab]")) {
      const b = /** @type {HTMLElement} */ (button);
      b.setAttribute("aria-selected", String(b.dataset.tab === tab));
    }
    for (const panel of document.querySelectorAll("[data-panel]")) {
      /** @type {HTMLElement} */ (panel).hidden = /** @type {HTMLElement} */ (panel).dataset.panel !== tab;
    }
  }
  for (const button of document.querySelectorAll("[data-tab]")) {
    button.addEventListener("click", () => showTab(/** @type {HTMLElement} */ (button).dataset.tab));
  }

  function render() {
    // Keep the field being edited, and where the caret is.
    const active = /** @type {any} */ (document.activeElement);
    const label = active?.getAttribute?.("aria-label");
    const caret = active?.selectionStart;
    const scroll = window.scrollY;

    renderHero();
    renderIdentity();
    renderFlavors();
    renderPermissions();
    const counts = {
      flavors: new Set([...(state.android?.flavors ?? []).map((f) => f.name), ...(state.ios?.flavors ?? [])]).size,
      permissions: (state.android?.permissions.length ?? 0) + Object.keys(state.ios?.usage ?? {}).length,
    };
    for (const button of document.querySelectorAll("[data-tab]")) {
      const b = /** @type {HTMLElement} */ (button);
      const n = counts[b.dataset.tab];
      b.replaceChildren(b.dataset.tab[0].toUpperCase() + b.dataset.tab.slice(1), n ? el("span", { class: "count", textContent: String(n) }) : "");
    }
    showTab(tab);

    if (focusNext) {
      const target = /** @type {any} */ (document.querySelector(`[aria-label="${CSS.escape(focusNext)}"]`));
      focusNext = "";
      target?.focus();
    } else if (label) {
      const again = /** @type {any} */ (document.querySelector(`[aria-label="${CSS.escape(label)}"]`));
      if (again && again.type !== "checkbox") {
        again.focus();
        if (typeof caret === "number" && again.setSelectionRange) {
          again.setSelectionRange(caret, caret);
        }
      }
    }
    window.scrollTo(0, scroll);
  }

  window.addEventListener("message", (event) => {
    if (event.data.type === "state") {
      state = event.data;
      render();
    }
  });

  post({ type: "ready" });
})();
