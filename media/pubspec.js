// @ts-check
/* Runs inside the pubspec.yaml page. Edits and pub commands run in the
   extension; the page draws the state it posts. */
(() => {
  // @ts-ignore: provided by VS Code
  const vscode = acquireVsCodeApi();
  const $ = (id) => /** @type {any} */ (document.getElementById(id));
  const post = (message) => vscode.postMessage(message);

  const SECTION_TITLES = {
    dependencies: "Dependencies",
    dev_dependencies: "Dev dependencies",
    dependency_overrides: "Overrides",
  };

  /** @type {any} */
  let state;
  let checking = false;
  let checkError = "";
  let hasUpdates = false;

  function el(tag, props = {}, children = []) {
    const node = document.createElement(tag);
    for (const [name, value] of Object.entries(props)) {
      if (value === undefined || value === false) {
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

  /* ---------- versions ---------- */

  function parts(version) {
    return String(version).split(/[-+]/)[0].split(".").map((n) => Number(n) || 0);
  }
  function newer(a, b) {
    const [x, y] = [parts(a), parts(b)];
    for (let i = 0; i < 3; i++) {
      if ((x[i] || 0) !== (y[i] || 0)) {
        return (x[i] || 0) > (y[i] || 0);
      }
    }
    return false;
  }
  function breaking(from, to) {
    const [a, b] = [parts(from), parts(to)];
    return a[0] === 0 && b[0] === 0 ? a[1] !== b[1] : a[0] !== b[0];
  }
  function bump(version, part) {
    const m = /^(\d+)\.(\d+)\.(\d+)(-[^+]*)?(?:\+(\d+))?$/.exec(String(version).trim());
    if (!m) {
      return "";
    }
    let [major, minor, patch] = [Number(m[1]), Number(m[2]), Number(m[3])];
    let pre = m[4] || "";
    const build = m[5] !== undefined ? Number(m[5]) : undefined;
    if (part === "major") {
      [major, minor, patch, pre] = [major + 1, 0, 0, ""];
    } else if (part === "minor") {
      [minor, patch, pre] = [minor + 1, 0, ""];
    } else if (part === "patch") {
      [patch, pre] = [patch + 1, ""];
    }
    const next = build !== undefined ? build + 1 : part === "build" ? 1 : undefined;
    return `${major}.${minor}.${patch}${pre}${next !== undefined ? `+${next}` : ""}`;
  }

  function ago(ms) {
    const minutes = Math.round((Date.now() - ms) / 60000);
    if (minutes < 1) {
      return "just now";
    }
    if (minutes < 60) {
      return `${minutes} min ago`;
    }
    const hours = Math.round(minutes / 60);
    return `${hours} ${hours === 1 ? "hour" : "hours"} ago`;
  }

  /* ---------- header ---------- */

  /** Sets an input's value unless the user is typing in it. */
  function setValue(input, value) {
    if (document.activeElement !== input) {
      input.value = value;
    }
    input.dataset.original = value;
  }

  function renderHeader() {
    const m = state.model;
    $("name").textContent = m.name;
    $("description").textContent = m.description;
    $("description").title = m.description;
    setValue($("sdk"), m.sdk);
    setValue($("flutterSdk"), m.flutterSdk);
    $("flutterSdkRow").hidden = !m.isFlutter && !m.flutterSdk;
    setValue($("version"), m.version);
    const build = /\+(\d+)$/.exec(m.version);
    $("version").title = build
      ? `Build ${build[1]}. Every bump raises it: the stores need a higher one for each upload.`
      : "Add +1 to give the version a build number.";
    for (const button of document.querySelectorAll("[data-bump]")) {
      const b = /** @type {any} */ (button);
      const next = bump(m.version || "1.0.0+1", b.dataset.bump);
      b.title = next ? `→ ${next}` : "";
      b.disabled = !next;
    }
  }

  function chip(children, kind = "", title = "") {
    return el("span", { class: `stat ${kind}`, title }, children);
  }

  function renderStats() {
    const packages = state.packages;
    const direct = packages.filter((p) => p.section === "dependencies").length;
    const dev = packages.filter((p) => p.section === "dev_dependencies").length;
    const hosted = packages.filter((p) => p.source === "hosted" && p.current);
    const updates = hosted.filter((p) => p.latest && newer(p.latest, p.current));
    const major = updates.filter((p) => breaking(p.current, p.latest));
    const problems = packages.filter((p) => p.advisory || p.discontinued || p.retracted || p.issues.length);

    let updatesChip;
    if (checking && !state.checkedAt) {
      updatesChip = chip([el("span", { class: "spinner" }), " Checking for updates…"], "muted");
    } else if (checkError && !state.checkedAt) {
      updatesChip = chip([`Couldn't check updates · `, el("button", { type: "button", class: "link", textContent: "Retry", onclick: () => post({ type: "checkUpdates" }) })], "muted", checkError);
    } else if (!state.checkedAt) {
      updatesChip = chip(["Updates not checked · ", el("button", { type: "button", class: "link", textContent: "Check", onclick: () => post({ type: "checkUpdates" }) })], "muted");
    } else {
      updatesChip = chip(
        [
          updates.length
            ? el("b", { textContent: `${updates.length} ${updates.length === 1 ? "update" : "updates"}` })
            : el("span", { class: "ok", textContent: "Up to date" }),
          major.length ? el("span", { class: "warn-text", textContent: ` · ${major.length} major` }) : undefined,
          el("span", { class: "muted", textContent: checking ? " · checking…" : ` · ${ago(state.checkedAt)} · ` }),
          checking ? undefined : el("button", { type: "button", class: "link", textContent: "Check again", onclick: () => post({ type: "checkUpdates" }) }),
        ],
        updates.length ? "has-updates" : "",
      );
    }

    const chips = [
      chip([el("b", { textContent: String(direct) }), " direct · ", el("b", { textContent: String(dev) }), " dev · ", el("span", { class: "muted", textContent: `${state.transitive} transitive` })]),
      updatesChip,
      problems.length
        ? chip([el("span", { class: "warn-text", textContent: `${problems.length} to look at` })], "", problems.map((p) => p.name).join(", "))
        : undefined,
      state.model.workspace.length
        ? chip([el("span", { class: "muted", textContent: `workspace · ${state.model.workspace.length} packages` })], "", state.model.workspace.join("\n"))
        : state.model.isWorkspaceMember
          ? chip([el("span", { class: "muted", textContent: "workspace member" })])
          : undefined,
    ];
    $("stats").replaceChildren(...chips.filter(Boolean));
    hasUpdates = updates.length > 0;
    $("upgradeAll").disabled = !hasUpdates || Boolean(state.busy);
    $("upgradeAll").textContent = major.length ? `Upgrade all (${major.length} major)` : "Upgrade all";
  }

  /* ---------- packages ---------- */

  function badge(text, kind, title) {
    return el("span", { class: `badge ${kind}`, textContent: text, title });
  }

  function packageRow(p) {
    const hosted = p.source === "hosted";
    const nameCell = el("td", { class: "pkg" }, [
      el("div", { class: "pkg-line" }, [
        hosted
          ? el("button", { type: "button", class: "pkg-link", textContent: p.name, title: "Open on pub.dev", onclick: () => post({ type: "openPubDev", name: p.name }) })
          : el("span", { class: "pkg-plain", textContent: p.name }),
        !hosted ? badge(p.source, "source") : undefined,
        p.advisory ? badge("security advisory", "bad", "The installed version is affected by a security advisory: upgrade it.") : undefined,
        p.retracted ? badge("retracted", "bad", "The author retracted the installed version.") : undefined,
        p.discontinued ? badge("discontinued", "bad", "No longer maintained. Look for its replacement on pub.dev.") : undefined,
        p.issues.includes("devInLib")
          ? badge("used in lib/", "bad", "Imported by app code but listed as a dev dependency: release builds can fail.")
          : undefined,
        p.issues.includes("unused") && p.usedInTests ? badge("only in tests", "warn", "Only tests import it: it belongs in dev_dependencies.") : undefined,
        p.issues.includes("unused") && !p.usedInTests
          ? badge("not imported", "warn", "Nothing in lib/ or bin/ imports it. Plugins used only from native code are the exception.")
          : undefined,
      ]),
    ]);

    let constraintCell;
    if (hosted) {
      const input = el("input", {
        type: "text",
        value: p.constraint,
        class: "constraint",
        spellcheck: false,
        "aria-label": `${p.name} version constraint`,
        onkeydown: (event) => {
          if (event.key === "Enter") {
            event.currentTarget.blur();
          } else if (event.key === "Escape") {
            event.currentTarget.value = p.constraint;
            event.currentTarget.blur();
          }
        },
        onchange: (event) => {
          const value = event.currentTarget.value.trim();
          if (value && value !== p.constraint) {
            post({ type: "setConstraint", section: p.section, name: p.name, constraint: value });
          }
        },
      });
      constraintCell = el("td", {}, [input]);
    } else {
      constraintCell = el("td", { class: "muted mono small", textContent: p.constraint, title: p.constraint });
    }

    let latestCell;
    if (!hosted || !p.latest) {
      latestCell = el("td", { class: "muted", textContent: hosted && checking ? "…" : "—" });
    } else if (p.current && newer(p.latest, p.current)) {
      const major = breaking(p.current, p.latest);
      latestCell = el("td", {}, [
        el("span", { class: "mono", textContent: p.latest }),
        " ",
        badge(major ? "major" : "update", major ? "warn" : "update", major ? "May need code changes: check the changelog." : "A compatible update."),
      ]);
    } else {
      latestCell = el("td", {}, [el("span", { class: "mono", textContent: p.latest }), " ", el("span", { class: "ok", textContent: "✓" })]);
    }

    const actions = el("td", { class: "row-actions" }, [
      hosted && p.latest && p.current && newer(p.latest, p.current) && p.section !== "dependency_overrides"
        ? el("button", {
            type: "button",
            class: breaking(p.current, p.latest) ? "small-btn warn" : "small-btn",
            textContent: `→ ${p.latest}`,
            title: `Set the constraint to ^${p.latest} and get it`,
            onclick: () => post({ type: "upgrade", section: p.section, name: p.name, to: p.latest }),
          })
        : undefined,
      p.section === "dependencies" && p.name !== "flutter"
        ? el("button", {
            type: "button",
            class: `icon${p.issues.includes("unused") && p.usedInTests ? " suggest" : ""}`,
            textContent: "↓",
            title: "Move to dev_dependencies",
            "aria-label": `Move ${p.name} to dev dependencies`,
            onclick: () => post({ type: "move", name: p.name, from: "dependencies", to: "dev_dependencies" }),
          })
        : undefined,
      p.section === "dev_dependencies"
        ? el("button", {
            type: "button",
            class: `icon${p.issues.includes("devInLib") ? " suggest" : ""}`,
            textContent: "↑",
            title: "Move to dependencies",
            "aria-label": `Move ${p.name} to dependencies`,
            onclick: () => post({ type: "move", name: p.name, from: "dev_dependencies", to: "dependencies" }),
          })
        : undefined,
      p.name !== "flutter"
        ? el("button", { type: "button", class: "icon danger", textContent: "✕", title: "Remove", "aria-label": `Remove ${p.name}`, onclick: () => post({ type: "remove", name: p.name }) })
        : undefined,
    ]);

    return el("tr", {}, [nameCell, constraintCell, el("td", { class: "mono", textContent: p.current || "—" }), latestCell, actions]);
  }

  function renderPackages() {
    const sections = Object.keys(SECTION_TITLES).flatMap((section) => {
      const rows = state.packages.filter((p) => p.section === section);
      if (!rows.length) {
        return [];
      }
      return [
        el("section", { class: "pkg-section" }, [
          el("h2", {}, [SECTION_TITLES[section], el("span", { class: "count", textContent: String(rows.length) })]),
          el("table", {}, [
            el("thead", {}, [
              el("tr", {}, [
                el("th", { textContent: "Package" }),
                el("th", { class: "w-constraint", textContent: "Constraint" }),
                el("th", { class: "w-version", textContent: "Installed" }),
                el("th", { class: "w-latest", textContent: "Latest" }),
                el("th", { class: "w-actions" }),
              ]),
            ]),
            el("tbody", {}, rows.map(packageRow)),
          ]),
        ]),
      ];
    });
    $("sections").replaceChildren(...sections);
  }

  function renderFlutter() {
    const f = state.model.flutter;
    $("flutterSection").hidden = !state.model.isFlutter;
    if (!state.model.isFlutter) {
      return;
    }
    $("flutterSection").replaceChildren(
      el("span", { class: "muted", textContent: "Flutter:" }),
      el("button", { type: "button", class: "link", textContent: `${f.assets} asset ${f.assets === 1 ? "entry" : "entries"}`, title: "Open the assets gallery", onclick: () => post({ type: "showAssets" }) }),
      el("span", { textContent: `fonts: ${f.fonts.length ? f.fonts.join(", ") : "none"}` }),
      f.shaders ? el("span", { textContent: `${f.shaders} shaders` }) : undefined,
      el("span", { textContent: `material icons ${f.materialDesign ? "on" : "off"}` }),
      el("span", { textContent: `l10n ${f.generate ? "on" : "off"}` }),
    );
  }

  function render() {
    $("error").hidden = true;
    renderHeader();
    renderStats();
    renderPackages();
    renderFlutter();
    setBusy(state.busy);
  }

  function setBusy(text) {
    $("busy").hidden = !text;
    $("busyText").textContent = text || "";
    $("pubGet").disabled = Boolean(text);
    $("pubUpgrade").disabled = Boolean(text);
    $("upgradeAll").disabled = Boolean(text) || !hasUpdates;
  }

  /* ---------- header edits ---------- */

  function commitOnChange(id, send) {
    const input = $(id);
    input.addEventListener("keydown", (event) => {
      if (event.key === "Enter") {
        input.blur();
      } else if (event.key === "Escape") {
        input.value = input.dataset.original || "";
        input.blur();
      }
    });
    input.addEventListener("change", () => {
      if (input.value.trim() !== (input.dataset.original || "")) {
        send(input.value.trim());
      }
    });
  }
  commitOnChange("sdk", (value) => post({ type: "setSdk", key: "sdk", value }));
  commitOnChange("flutterSdk", (value) => post({ type: "setSdk", key: "flutter", value }));
  commitOnChange("version", (value) => post({ type: "setVersion", version: value }));

  for (const button of document.querySelectorAll("[data-bump]")) {
    button.addEventListener("click", () => post({ type: "bump", part: /** @type {any} */ (button).dataset.bump }));
  }
  $("pubGet").addEventListener("click", () => post({ type: "pub", command: "get" }));
  $("pubUpgrade").addEventListener("click", () => post({ type: "pub", command: "upgrade" }));
  $("upgradeAll").addEventListener("click", () => post({ type: "upgradeAll", major: true }));
  $("openYaml").addEventListener("click", () => post({ type: "openYaml" }));

  window.addEventListener("message", (event) => {
    const message = event.data;
    switch (message.type) {
      case "state":
        state = message;
        render();
        break;
      case "busy":
        if (state) {
          state.busy = message.text;
        }
        setBusy(message.text);
        break;
      case "checking":
        checking = message.on;
        if (message.on) {
          checkError = "";
        }
        if (state) {
          renderStats();
          renderPackages();
        }
        break;
      case "checkFailed":
        checkError = message.text;
        break;
      case "error":
        $("error").hidden = false;
        $("error").textContent = `${message.text} Fix it in the YAML.`;
        break;
    }
  });

  setInterval(() => state && renderStats(), 60_000);
  post({ type: "ready" });
})();
