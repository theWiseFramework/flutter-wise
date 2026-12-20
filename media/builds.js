// @ts-check
/* Runs inside the Builds page. The extension scans build/ and does every
   action; the page draws what it posts. */
(() => {
  // @ts-ignore: provided by VS Code
  const vscode = acquireVsCodeApi();
  const $ = (id) => /** @type {any} */ (document.getElementById(id));
  const post = (message) => vscode.postMessage(message);

  const PLATFORMS = [
    ["android", "Android"],
    ["ios", "iOS"],
    ["macos", "macOS"],
    ["web", "Web"],
    ["windows", "Windows"],
    ["linux", "Linux"],
  ];
  const REVEAL = navigator.platform.startsWith("Mac") ? "Reveal in Finder" : "Show in folder";

  /** @type {any} */
  let state;
  /** @type {{ id: string, name: string, kind: string }[]} */
  let devices = [];
  let total;

  function el(tag, props = {}, children = []) {
    const node = document.createElement(tag);
    for (const [name, value] of Object.entries(props)) {
      if (value === undefined) {
        continue;
      }
      if (name === "class") {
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

  function formatSize(bytes) {
    if (bytes < 1024) {
      return `${bytes} B`;
    }
    const units = ["KB", "MB", "GB"];
    let value = bytes / 1024;
    let unit = 0;
    while (value >= 1024 && unit < units.length - 1) {
      value /= 1024;
      unit++;
    }
    return `${value < 10 ? value.toFixed(1) : Math.round(value)} ${units[unit]}`;
  }

  function timeAgo(ms) {
    const seconds = Math.round((Date.now() - ms) / 1000);
    const steps = [
      [60, "second"],
      [60, "minute"],
      [24, "hour"],
      [7, "day"],
      [4.35, "week"],
      [12, "month"],
      [Infinity, "year"],
    ];
    let value = seconds;
    for (const [size, unit] of steps) {
      if (Math.abs(value) < size) {
        const n = Math.max(1, Math.round(value));
        return unit === "second" ? "just now" : `${n} ${unit}${n === 1 ? "" : "s"} ago`;
      }
      value /= size;
    }
    return "";
  }

  function badge(text, kind = "", title) {
    return el("span", { class: `badge ${kind}`, textContent: text, title });
  }

  function action(label, onClick, kind = "secondary", extra = {}) {
    return el("button", { type: "button", class: kind, textContent: label, onclick: onClick, ...extra });
  }

  function installButton(build) {
    const kind = build.kind === "apk" ? "android" : "simulator";
    const targets = devices.filter((d) => d.kind === kind);
    const label = targets.length === 1 ? `Install on ${targets[0].name}` : "Install…";
    return action(label, () => post({ type: "install", path: build.path }), "primary", {
      title: targets.length
        ? `Installs and opens it on ${targets.map((t) => t.name).join(", ")}`
        : kind === "android"
          ? "Connect an Android phone or start an emulator first"
          : "Boot a simulator first",
    });
  }

  function card(build, newestOfKind) {
    const behind =
      state.pubspecVersion && build.version && build.version !== state.pubspecVersion
        ? badge("older version", "warn", `pubspec.yaml is at ${state.pubspecVersion}`)
        : undefined;

    const meta = [
      el("span", { textContent: formatSize(build.size) }),
      el("span", { textContent: timeAgo(build.modified), title: new Date(build.modified).toLocaleString() }),
      build.version ? el("span", {}, [`v${build.version}`, behind ? " " : "", behind]) : undefined,
    ];

    return el("article", { class: `card${newestOfKind ? " newest" : ""}` }, [
      el("div", { class: "card-head" }, [
        el("h3", { textContent: build.label }),
        el("div", { class: "badges" }, [
          build.mode ? badge(build.mode, `mode-${build.mode}`) : undefined,
          build.flavor ? badge(build.flavor, "flavor") : undefined,
          build.abi ? badge(build.abi, "") : undefined,
          newestOfKind ? badge("latest", "latest") : undefined,
        ]),
      ]),
      el("code", { class: "file", textContent: build.path, title: build.path }),
      el("div", { class: "meta" }, meta),
      build.appId ? el("div", { class: "app-id muted", textContent: build.appId }) : undefined,
      el("div", { class: "actions" }, [
        build.installable ? installButton(build) : undefined,
        build.openable ? action(build.kind === "web" ? "Open in browser" : "Open", () => post({ type: "open", path: build.path }), "primary") : undefined,
        action(REVEAL, () => post({ type: "reveal", path: build.path })),
        action("Copy path", () => post({ type: "copyPath", path: build.path })),
        action("Rebuild", () => post({ type: "rebuild", path: build.path }), "secondary", {
          title: "Run the same flutter build again",
        }),
        el("button", {
          type: "button",
          class: "icon danger",
          title: "Move to trash",
          "aria-label": `Move ${build.file} to trash`,
          textContent: "🗑",
          onclick: () => post({ type: "delete", path: build.path }),
        }),
      ]),
    ]);
  }

  function renderSummary() {
    const parts = [state.project, state.folder];
    if (total !== undefined) {
      parts.push(`${formatSize(total)} in total`);
    }
    if (state.pubspecVersion) {
      parts.push(`pubspec ${state.pubspecVersion}`);
    }
    $("summary").textContent = parts.join(" · ");
  }

  function render() {
    renderSummary();
    $("clean").hidden = !state.hasBuild;
    $("empty").hidden = state.builds.length > 0;

    const seen = new Set();
    const sections = PLATFORMS.flatMap(([platform, name]) => {
      const builds = state.builds.filter((b) => b.platform === platform);
      if (!builds.length) {
        return [];
      }
      const cards = builds.map((build) => {
        // Builds come newest first: the first of each kind is the latest.
        const newest = !seen.has(build.kind) && builds.filter((b) => b.kind === build.kind).length > 1;
        seen.add(build.kind);
        return card(build, newest);
      });
      return [
        el("section", { class: "platform" }, [
          el("h2", {}, [name, el("span", { class: "count", textContent: String(builds.length) })]),
          el("div", { class: "grid" }, cards),
        ]),
      ];
    });
    $("sections").replaceChildren(...sections);
  }

  $("refresh").addEventListener("click", () => post({ type: "refresh" }));
  $("newBuild").addEventListener("click", () => post({ type: "newBuild" }));
  $("emptyBuild").addEventListener("click", () => post({ type: "newBuild" }));
  $("clean").addEventListener("click", () => post({ type: "clean" }));

  window.addEventListener("message", (event) => {
    const message = event.data;
    switch (message.type) {
      case "scanning":
        $("scanning").hidden = false;
        break;
      case "state":
        state = message;
        total = undefined;
        $("scanning").hidden = true;
        render();
        break;
      case "devices":
        devices = message.devices;
        if (state) {
          render();
        }
        break;
      case "total":
        total = message.size;
        if (state) {
          renderSummary();
        }
        break;
    }
  });

  // Relative times go stale while the page is open.
  setInterval(() => state && render(), 60_000);

  post({ type: "ready" });
})();
