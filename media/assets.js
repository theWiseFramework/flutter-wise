// @ts-check
/* Runs inside the Assets page: a gallery of a project's assets with a preview
   made for each kind of file. The extension scans and does the file actions. */
(() => {
  // @ts-ignore: provided by VS Code
  const vscode = acquireVsCodeApi();
  // @ts-ignore: loaded before this script
  const lottie = window.lottie;
  const $ = (id) => /** @type {any} */ (document.getElementById(id));
  const post = (message) => vscode.postMessage(message);

  const KINDS = [
    ["all", "All", "◫"],
    ["image", "Images", "▣"],
    ["svg", "SVG", "✦"],
    ["font", "Fonts", "Aa"],
    ["audio", "Audio", "♫"],
    ["video", "Video", "▶"],
    ["lottie", "Lottie", "◎"],
    ["rive", "Rive", "◆"],
    ["shader", "Shaders", "◐"],
    ["data", "Data", "{}"],
    ["other", "Other", "…"],
  ];

  const saved = vscode.getState() || {};
  let view = {
    kind: saved.kind || "all",
    issue: saved.issue || "",
    query: saved.query || "",
    sort: saved.sort || "folder",
    bg: saved.bg || "checker",
    zoom: saved.zoom || 180,
    selected: saved.selected || "",
    /** Folders collapsed in the "By folder" view. */
    collapsed: saved.collapsed || [],
  };
  const persist = () => vscode.setState(view);

  /** @type {any} */
  let state;
  /** @type {Map<string, {w:number,h:number}>} */
  const dimensions = new Map();
  /** @type {Map<string, Promise<{peaks:number[], duration:number}>>} */
  const waveforms = new Map();
  /** @type {Map<string, Promise<any>>} */
  const lottieData = new Map();
  /** @type {Map<string, string>} */
  const fontNames = new Map();
  /** Lottie players, destroyed on redraw. */
  let players = [];

  let audioContext;
  const audio = new Audio();
  let playing = "";
  let detailCanvas;

  /* ---------- helpers ---------- */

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

  function formatTime(seconds) {
    if (!isFinite(seconds)) {
      return "0:00";
    }
    const m = Math.floor(seconds / 60);
    const s = Math.floor(seconds % 60);
    return `${m}:${String(s).padStart(2, "0")}`;
  }

  const SINGULAR = {
    image: "Image",
    svg: "SVG",
    font: "Font",
    audio: "Audio",
    video: "Video",
    lottie: "Lottie animation",
    rive: "Rive animation",
    shader: "Fragment shader",
    data: "Data file",
    other: "File",
  };
  function kindLabel(kind) {
    return SINGULAR[kind] || kind;
  }

  /** Draw things only once they scroll into view. */
  const onVisible = (() => {
    const callbacks = new WeakMap();
    const observer = new IntersectionObserver(
      (entries) => {
        for (const entry of entries) {
          if (entry.isIntersecting) {
            const callback = callbacks.get(entry.target);
            observer.unobserve(entry.target);
            if (callback) {
              callback();
            }
          }
        }
      },
      { rootMargin: "200px" },
    );
    return (node, callback) => {
      callbacks.set(node, callback);
      observer.observe(node);
    };
  })();

  /* ---------- loaders ---------- */

  function fontFamilyFor(item) {
    let name = fontNames.get(item.uri);
    if (!name) {
      name = `asset-font-${fontNames.size}`;
      fontNames.set(item.uri, name);
      const face = new FontFace(name, `url("${item.uri}")`);
      face.load().then((loaded) => document.fonts.add(loaded)).catch(() => undefined);
    }
    return name;
  }

  function waveform(uri) {
    let promise = waveforms.get(uri);
    if (!promise) {
      promise = (async () => {
        audioContext ??= new AudioContext();
        const bytes = await (await fetch(uri)).arrayBuffer();
        const buffer = await audioContext.decodeAudioData(bytes);
        const data = buffer.getChannelData(0);
        const bars = 160;
        const step = Math.max(1, Math.floor(data.length / bars));
        const peaks = [];
        for (let i = 0; i < bars; i++) {
          let max = 0;
          for (let j = i * step; j < Math.min(data.length, (i + 1) * step); j += 4) {
            max = Math.max(max, Math.abs(data[j]));
          }
          peaks.push(max);
        }
        const top = Math.max(...peaks, 0.001);
        return { peaks: peaks.map((p) => p / top), duration: buffer.duration };
      })();
      waveforms.set(uri, promise);
    }
    return promise;
  }

  function lottieJson(uri) {
    let promise = lottieData.get(uri);
    if (!promise) {
      promise = fetch(uri).then((r) => r.json());
      lottieData.set(uri, promise);
    }
    return promise;
  }

  function drawWave(canvas, peaks, progress = 0) {
    const ratio = window.devicePixelRatio || 1;
    const width = canvas.clientWidth;
    const height = canvas.clientHeight;
    canvas.width = width * ratio;
    canvas.height = height * ratio;
    const ctx = canvas.getContext("2d");
    ctx.scale(ratio, ratio);
    const styles = getComputedStyle(document.body);
    const base = styles.getPropertyValue("--wave").trim() || "#888";
    const done = styles.getPropertyValue("--wave-played").trim() || "#3794ff";
    const barWidth = width / peaks.length;
    peaks.forEach((peak, i) => {
      const h = Math.max(1.5, peak * (height - 6));
      ctx.fillStyle = i / peaks.length < progress ? done : base;
      ctx.fillRect(i * barWidth + barWidth * 0.15, (height - h) / 2, barWidth * 0.7, h);
    });
  }

  /* ---------- audio ---------- */

  function togglePlay(item) {
    if (playing === item.path && !audio.paused) {
      audio.pause();
    } else {
      if (playing !== item.path) {
        audio.src = item.uri;
        playing = item.path;
      }
      void audio.play();
    }
    refreshAudioUi();
  }

  function refreshAudioUi() {
    for (const button of document.querySelectorAll("[data-play]")) {
      const on = /** @type {any} */ (button).dataset.play === playing && !audio.paused;
      button.textContent = on ? "❚❚" : "▶";
      button.classList.toggle("on", on);
    }
  }

  function tick() {
    if (playing && !audio.paused) {
      const progress = audio.duration ? audio.currentTime / audio.duration : 0;
      for (const canvas of document.querySelectorAll(`canvas[data-wave]`)) {
        const c = /** @type {any} */ (canvas);
        if (c.dataset.wave === playing && c.peaks) {
          drawWave(c, c.peaks, progress);
        }
      }
      const time = $("audioTime");
      if (time) {
        time.textContent = `${formatTime(audio.currentTime)} / ${formatTime(audio.duration)}`;
      }
    }
    requestAnimationFrame(tick);
  }
  requestAnimationFrame(tick);
  audio.addEventListener("ended", () => {
    refreshAudioUi();
    for (const canvas of document.querySelectorAll(`canvas[data-wave="${CSS.escape(playing)}"]`)) {
      const c = /** @type {any} */ (canvas);
      if (c.peaks) {
        drawWave(c, c.peaks, 0);
      }
    }
  });
  audio.addEventListener("pause", refreshAudioUi);
  audio.addEventListener("play", refreshAudioUi);

  function waveCanvas(item, className) {
    const canvas = /** @type {any} */ (el("canvas", { class: className, dataset: { wave: item.path } }));
    onVisible(canvas, () =>
      waveform(item.uri)
        .then(({ peaks, duration }) => {
          canvas.peaks = peaks;
          drawWave(canvas, peaks, playing === item.path && audio.duration ? audio.currentTime / audio.duration : 0);
          const label = document.querySelector(`[data-duration="${CSS.escape(item.path)}"]`);
          if (label) {
            label.textContent = duration < 10 ? `${duration.toFixed(1)}s` : formatTime(duration);
          }
        })
        .catch(() => canvas.classList.add("failed")),
    );
    return canvas;
  }

  /* ---------- lottie ---------- */

  function lottiePlayer(item, container, options = {}) {
    if (!lottie || item.lottie?.dotLottie) {
      container.append(el("div", { class: "glyph", textContent: "◎" }));
      return undefined;
    }
    const holder = { anim: undefined };
    const start = () =>
      lottieJson(item.uri)
        .then((data) => {
          holder.anim = lottie.loadAnimation({
            container,
            renderer: "svg",
            loop: true,
            autoplay: Boolean(options.autoplay),
            animationData: data,
            rendererSettings: { preserveAspectRatio: "xMidYMid meet" },
          });
          players.push(holder.anim);
          if (!options.autoplay) {
            holder.anim.goToAndStop(Math.floor((data.op - data.ip) / 3), true);
          }
          if (options.onReady) {
            options.onReady(holder.anim);
          }
        })
        .catch(() => container.append(el("div", { class: "glyph", textContent: "◎" })));
    if (options.now) {
      start();
    } else {
      onVisible(container, start);
    }
    return holder;
  }

  /* ---------- cards ---------- */

  function thumb(item) {
    const box = el("div", { class: `thumb kind-${item.kind}` });
    switch (item.kind) {
      case "image":
      case "svg": {
        const img = /** @type {any} */ (el("img", { src: item.uri, loading: "lazy", alt: item.name, draggable: false }));
        img.addEventListener("load", () => {
          dimensions.set(item.path, { w: img.naturalWidth, h: img.naturalHeight });
          const dims = document.querySelector(`[data-dims="${CSS.escape(item.path)}"]`);
          if (dims) {
            dims.textContent = `${img.naturalWidth}×${img.naturalHeight}`;
          }
        });
        box.classList.add("bg");
        box.append(img);
        break;
      }
      case "font": {
        const family = fontFamilyFor(item);
        const sample = el("div", { class: "font-sample" }, [
          el("div", { class: "aa", textContent: "Aa" }),
          el("div", { class: "abc", textContent: "Quick fox 123" }),
        ]);
        sample.style.fontFamily = `"${family}", var(--vscode-font-family)`;
        box.append(sample);
        break;
      }
      case "audio": {
        box.append(
          waveCanvas(item, "wave"),
          el("button", {
            type: "button",
            class: "play",
            textContent: "▶",
            "aria-label": `Play ${item.name}`,
            dataset: { play: item.path },
            onclick: (event) => {
              event.stopPropagation();
              togglePlay(item);
            },
          }),
          el("span", { class: "duration", dataset: { duration: item.path } }),
        );
        break;
      }
      case "video": {
        const video = /** @type {any} */ (el("video", { src: item.uri, muted: true, loop: true, preload: "metadata", playsInline: true }));
        box.addEventListener("mouseenter", () => void video.play().catch(() => undefined));
        box.addEventListener("mouseleave", () => video.pause());
        box.append(video, el("span", { class: "corner", textContent: "▶ hover" }));
        break;
      }
      case "lottie": {
        box.classList.add("bg");
        const stage = el("div", { class: "lottie" });
        box.append(stage);
        const holder = lottiePlayer(item, stage);
        if (holder) {
          box.addEventListener("mouseenter", () => holder.anim && holder.anim.play());
          box.addEventListener("mouseleave", () => holder.anim && holder.anim.pause());
          box.append(el("span", { class: "corner", textContent: "▶ hover" }));
        }
        break;
      }
      case "shader":
      case "data":
        box.append(el("pre", { class: "code-peek", textContent: (item.preview || "").split("\n").slice(0, 14).join("\n") }));
        break;
      case "rive":
        box.append(el("div", { class: "glyph rive", textContent: "◆" }), el("span", { class: "corner", textContent: "Rive" }));
        break;
      default:
        box.append(el("div", { class: "ext", textContent: item.ext ? `.${item.ext}` : "file" }));
    }
    return box;
  }

  function statusDots(item) {
    return el("span", { class: "dots" }, [
      !item.declared && item.kind !== "font"
        ? el("span", { class: "dot bad", title: "Not listed in pubspec.yaml: it won't load" })
        : undefined,
      item.kind === "font" && !item.font?.family ? el("span", { class: "dot bad", title: "Not declared as a font in pubspec.yaml" }) : undefined,
      item.usage === "unused" ? el("span", { class: "dot warn", title: "No references found in lib/" }) : undefined,
      item.usage === "name" ? el("span", { class: "dot maybe", title: "Only its file name appears in code" }) : undefined,
    ]);
  }

  function card(item) {
    const variants = item.variants.length ? item.variants.map((v) => `${v.scale}x`).join(" ") : "";
    const meta = [formatSize(item.size)];
    const node = el(
      "article",
      {
        class: `card${view.selected === item.path ? " selected" : ""}`,
        tabindex: 0,
        dataset: { path: item.path },
        onclick: () => select(item.path),
        onkeydown: (event) => {
          if (event.key === "Enter" || event.key === " ") {
            event.preventDefault();
            if (event.key === " " && item.kind === "audio") {
              togglePlay(item);
            } else {
              select(item.path);
            }
          }
        },
      },
      [
        thumb(item),
        el("div", { class: "card-foot" }, [
          el("div", { class: "name-row" }, [el("span", { class: "name", textContent: item.name, title: item.path }), statusDots(item)]),
          el("div", { class: "meta" }, [
            el("span", { textContent: meta.join(" · ") }),
            item.kind === "image" || item.kind === "svg"
              ? el("span", { dataset: { dims: item.path }, textContent: dimensions.has(item.path) ? `${dimensions.get(item.path).w}×${dimensions.get(item.path).h}` : "" })
              : undefined,
            item.kind === "font" && item.font?.family
              ? el("span", { textContent: `${item.font.family}${item.font.weight ? ` ${item.font.weight}` : ""}` })
              : undefined,
            item.kind === "lottie" && item.lottie && !item.lottie.dotLottie
              ? el("span", { textContent: `${(item.lottie.frames / (item.lottie.fps || 1)).toFixed(1)}s` })
              : undefined,
            variants ? el("span", { class: "variants", textContent: variants }) : undefined,
          ]),
        ]),
      ],
    );
    return node;
  }

  /* ---------- filtering ---------- */

  function issueOf(item) {
    const undeclared = item.kind === "font" ? !item.font?.family : !item.declared;
    return { undeclared, unused: item.usage === "unused" };
  }

  function visibleItems() {
    const needle = view.query.trim().toLowerCase();
    let items = state.items.filter((item) => {
      if (view.kind !== "all" && item.kind !== view.kind) {
        return false;
      }
      if (view.issue === "unused" && !issueOf(item).unused) {
        return false;
      }
      if (view.issue === "undeclared" && !issueOf(item).undeclared) {
        return false;
      }
      return !needle || item.path.toLowerCase().includes(needle);
    });
    const by = {
      name: (a, b) => a.name.localeCompare(b.name),
      size: (a, b) => b.size - a.size,
      recent: (a, b) => b.modified - a.modified,
      folder: (a, b) => a.path.localeCompare(b.path),
    };
    items = [...items].sort(by[view.sort] || by.folder);
    return items;
  }

  function renderFilters() {
    const counts = new Map();
    for (const item of state.items) {
      counts.set(item.kind, (counts.get(item.kind) || 0) + 1);
    }
    const undeclared = state.items.filter((i) => issueOf(i).undeclared).length;
    const unused = state.items.filter((i) => issueOf(i).unused).length;
    const chip = (active, label, count, onClick, extra = "") =>
      el("button", { type: "button", class: `chip ${extra}${active ? " on" : ""}`, onclick: onClick, "aria-pressed": String(active) }, [
        label,
        el("span", { class: "n", textContent: String(count) }),
      ]);
    const kinds = KINDS.filter(([kind]) => kind === "all" || counts.get(kind)).map(([kind, label, icon]) =>
      chip(view.kind === kind, el("span", {}, [el("span", { class: "ic", textContent: icon }), label]), kind === "all" ? state.items.length : counts.get(kind), () => {
        view.kind = kind;
        persist();
        renderGallery();
      }),
    );
    const issues = [
      undeclared
        ? chip(view.issue === "undeclared", "Not in pubspec", undeclared, () => {
            view.issue = view.issue === "undeclared" ? "" : "undeclared";
            persist();
            renderGallery();
          }, "issue bad")
        : undefined,
      unused
        ? chip(view.issue === "unused", "No references", unused, () => {
            view.issue = view.issue === "unused" ? "" : "unused";
            persist();
            renderGallery();
          }, "issue warn")
        : undefined,
    ];
    $("filters").replaceChildren(...kinds, el("span", { class: "spacer" }), ...issues.filter(Boolean));
  }

  function renderGallery() {
    for (const anim of players) {
      anim.destroy();
    }
    players = [];
    renderFilters();
    document.documentElement.style.setProperty("--thumb", `${view.zoom}px`);
    document.body.dataset.bg = view.bg;
    for (const button of document.querySelectorAll("#bg button")) {
      button.classList.toggle("on", /** @type {any} */ (button).dataset.bg === view.bg);
    }

    const items = visibleItems();
    let sections;
    if (view.sort === "folder") {
      const folders = new Map();
      for (const item of items) {
        const list = folders.get(item.folder) || [];
        list.push(item);
        folders.set(item.folder, list);
      }
      // While searching, every match shows: collapsing would hide results.
      const searching = Boolean(view.query.trim());
      const isCollapsed = (folder) => !searching && view.collapsed.includes(folder);
      const setCollapsed = (folders, collapse) => {
        const rest = view.collapsed.filter((f) => !folders.includes(f));
        view.collapsed = collapse ? [...rest, ...folders] : rest;
        persist();
        renderGallery();
      };
      const names = [...folders.keys()];
      const allCollapsed = names.every(isCollapsed);
      sections = [
        names.length > 1 && !searching
          ? el("div", { class: "folder-tools" }, [
              el("button", {
                type: "button",
                class: "link",
                textContent: allCollapsed ? "Expand all" : "Collapse all",
                onclick: () => setCollapsed(names, !allCollapsed),
              }),
            ])
          : undefined,
        ...[...folders].map(([folder, list]) => {
          const collapsed = isCollapsed(folder);
          return el("section", { class: `folder${collapsed ? " collapsed" : ""}` }, [
            el("h2", {}, [
              el(
                "button",
                {
                  type: "button",
                  class: "folder-toggle",
                  "aria-expanded": String(!collapsed),
                  title: "Alt-click to collapse or expand every folder",
                  onclick: (event) => setCollapsed(event.altKey ? names : [folder], !collapsed),
                },
                [
                  el("span", { class: "chevron", "aria-hidden": "true", textContent: "▾" }),
                  el("span", { class: "folder-name", textContent: `${folder}/` }),
                  el("span", { class: "n", textContent: `${list.length} · ${formatSize(list.reduce((s, i) => s + i.size, 0))}` }),
                ],
              ),
            ]),
            collapsed ? undefined : el("div", { class: "grid" }, list.map(card)),
          ]);
        }),
      ].filter(Boolean);
    } else {
      sections = [el("div", { class: "grid" }, items.map(card))];
    }
    $("sections").replaceChildren(...sections);
    $("nothing").hidden = items.length > 0;
    $("nothing").textContent = state.items.length ? "Nothing matches." : "This folder has no files.";
    refreshAudioUi();
  }

  function renderHeader() {
    const total = state.items.reduce((s, i) => s + i.size + i.variants.slice(1).reduce((v, x) => v + x.size, 0), 0);
    $("summary").textContent = `${state.root} · ${state.folder}/ · ${state.items.length} files · ${formatSize(total)}${state.truncated ? " · showing the first 4,000" : ""}`;
    const folders = state.undeclaredFolders;
    $("banner").hidden = folders.length === 0;
    if (folders.length) {
      const count = state.items.filter((i) => i.kind !== "font" && !i.declared).length;
      $("bannerTitle").textContent = `${count} ${count === 1 ? "file isn't" : "files aren't"} listed in pubspec.yaml, so ${count === 1 ? "it" : "they"} won't load.`;
      $("bannerText").textContent = `Flutter doesn't look inside subfolders: each folder needs its own entry. Missing: ${folders.join(", ")}`;
    }
  }

  /* ---------- detail ---------- */

  function select(pathName) {
    view.selected = view.selected === pathName ? "" : pathName;
    persist();
    for (const node of document.querySelectorAll(".card")) {
      node.classList.toggle("selected", /** @type {any} */ (node).dataset.path === view.selected);
    }
    renderDetail();
  }

  function fact(label, value) {
    return value ? el("div", { class: "fact" }, [el("dt", { textContent: label }), el("dd", {}, [value])]) : undefined;
  }

  function detailPreview(item) {
    const stage = el("div", { class: `stage kind-${item.kind}` });
    switch (item.kind) {
      case "image":
      case "svg": {
        stage.classList.add("bg");
        const img = /** @type {any} */ (el("img", { src: item.uri, alt: item.name }));
        let actual = false;
        stage.title = "Click to switch between fit and actual size";
        stage.addEventListener("click", () => {
          actual = !actual;
          stage.classList.toggle("actual", actual);
        });
        stage.append(img);
        return [stage];
      }
      case "font": {
        const family = fontFamilyFor(item);
        const input = /** @type {any} */ (el("input", { type: "text", class: "sample-input", value: "The quick brown fox jumps over the lazy dog", "aria-label": "Sample text" }));
        const waterfall = el("div", { class: "waterfall" });
        const glyphs = el("div", { class: "glyphs" });
        glyphs.style.fontFamily = `"${family}"`;
        for (const ch of "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789&@#?!%€$") {
          glyphs.append(el("span", { textContent: ch }));
        }
        const draw = () => {
          waterfall.replaceChildren(
            ...[12, 16, 20, 28, 40, 56].map((size) => {
              const line = el("div", { class: "line" }, [el("span", { class: "px", textContent: String(size) }), el("span", { textContent: input.value || "Aa" })]);
              /** @type {any} */ (line.lastChild).style.fontSize = `${size}px`;
              /** @type {any} */ (line.lastChild).style.fontFamily = `"${family}"`;
              return line;
            }),
          );
        };
        input.addEventListener("input", draw);
        draw();
        return [input, waterfall, glyphs];
      }
      case "audio": {
        const canvas = /** @type {any} */ (waveCanvas(item, "wave big"));
        canvas.title = "Click to jump";
        canvas.addEventListener("click", (event) => {
          if (playing !== item.path) {
            togglePlay(item);
          }
          const rect = canvas.getBoundingClientRect();
          const ratio = (event.clientX - rect.left) / rect.width;
          const seek = () => {
            audio.currentTime = ratio * audio.duration;
          };
          if (audio.readyState >= 1) {
            seek();
          } else {
            audio.addEventListener("loadedmetadata", seek, { once: true });
          }
        });
        const loop = /** @type {any} */ (el("input", { type: "checkbox", checked: audio.loop }));
        loop.addEventListener("change", () => (audio.loop = loop.checked));
        const controls = el("div", { class: "player" }, [
          el("button", { type: "button", class: "play big", textContent: "▶", dataset: { play: item.path }, onclick: () => togglePlay(item), "aria-label": "Play" }),
          el("span", { id: "audioTime", class: "time", textContent: "0:00" }),
          el("label", { class: "check" }, [loop, "Loop"]),
        ]);
        stage.append(canvas);
        return [stage, controls];
      }
      case "video":
        stage.append(el("video", { src: item.uri, controls: true, loop: true, playsInline: true }));
        return [stage];
      case "lottie": {
        stage.classList.add("bg");
        const holder = el("div", { class: "lottie" });
        stage.append(holder);
        const range = /** @type {any} */ (el("input", { type: "range", min: 0, max: 100, value: 0, class: "scrub", "aria-label": "Frame" }));
        const frame = el("span", { class: "time", textContent: "" });
        const toggle = el("button", { type: "button", class: "play big", textContent: "❚❚", "aria-label": "Pause" });
        const speed = /** @type {any} */ (el("select", { "aria-label": "Speed" }, ["0.25", "0.5", "1", "1.5", "2"].map((s) => el("option", { value: s, textContent: `${s}×`, selected: s === "1" }))));
        lottiePlayer(item, holder, {
          autoplay: true,
          now: true,
          onReady: (anim) => {
            range.max = Math.max(1, Math.floor(anim.totalFrames) - 1);
            anim.addEventListener("enterFrame", () => {
              range.value = Math.floor(anim.currentFrame);
              frame.textContent = `frame ${Math.floor(anim.currentFrame)} / ${Math.floor(anim.totalFrames)}`;
            });
            toggle.addEventListener("click", () => {
              if (anim.isPaused) {
                anim.play();
              } else {
                anim.pause();
              }
              toggle.textContent = anim.isPaused ? "▶" : "❚❚";
            });
            range.addEventListener("input", () => {
              anim.goToAndStop(Number(range.value), true);
              toggle.textContent = "▶";
              frame.textContent = `frame ${range.value} / ${Math.floor(anim.totalFrames)}`;
            });
            speed.addEventListener("change", () => anim.setSpeed(Number(speed.value)));
          },
        });
        return [stage, el("div", { class: "player" }, [toggle, range, speed]), frame];
      }
      case "shader":
      case "data":
        return [el("pre", { class: "code-full", textContent: item.preview || "" })];
      default:
        stage.append(el("div", { class: "ext", textContent: item.ext ? `.${item.ext}` : "file" }));
        return [stage];
    }
  }

  function renderDetail() {
    const panel = $("detail");
    const item = state && state.items.find((i) => i.path === view.selected);
    document.body.classList.toggle("with-detail", Boolean(item));
    if (!item) {
      panel.hidden = true;
      panel.replaceChildren();
      return;
    }
    panel.hidden = false;
    const dims = dimensions.get(item.path);
    const { undeclared } = issueOf(item);

    const status = [];
    if (item.kind === "font") {
      status.push(
        item.font?.family
          ? el("p", { class: "ok", textContent: `✓ Declared as the “${item.font.family}” font${item.font.weight ? `, weight ${item.font.weight}` : ""}${item.font.style ? `, ${item.font.style}` : ""}` })
          : el("p", { class: "bad", textContent: "✗ Not declared under flutter: fonts: in pubspec.yaml. The snippet below shows how." }),
      );
    } else if (undeclared) {
      const entry = (item.variants[0]?.path || item.path).replace(/[^/]+$/, "").replace(/\d+(\.\d+)?x\/$/, "");
      status.push(
        el("div", { class: "bad-box" }, [
          el("p", { class: "bad", textContent: "✗ Not listed in pubspec.yaml: loading it fails at runtime." }),
          el("button", { type: "button", class: "primary", textContent: `Add ${entry} to pubspec.yaml`, onclick: () => post({ type: "declare", entries: [entry] }) }),
        ]),
      );
    } else {
      status.push(el("p", { class: "ok", textContent: "✓ Listed in pubspec.yaml" }));
    }
    if (item.usage === "used") {
      status.push(el("p", { class: "ok", textContent: `✓ Used in ${item.refs.length}${item.refs.length >= 12 ? "+" : ""} ${item.refs.length === 1 ? "place" : "places"}` }));
    } else if (item.usage === "name") {
      status.push(el("p", { class: "maybe", textContent: "≈ Its file name appears in code, maybe in a path built at runtime:" }));
    } else {
      status.push(el("p", { class: "warn", textContent: "! No references in lib/. If nothing builds its path at runtime, it only makes the app bigger." }));
    }
    const refs = item.refs.length
      ? el(
          "ul",
          { class: "refs" },
          item.refs.map((ref) =>
            el("li", {}, [
              el("button", { type: "button", class: "ref", onclick: () => post({ type: "openRef", file: ref.file, line: ref.line }) }, [
                el("span", { class: "ref-file", textContent: `${ref.file}:${ref.line + 1}` }),
                el("code", { textContent: ref.text }),
              ]),
            ]),
          ),
        )
      : undefined;

    const snippets = item.snippets.map((snippet) =>
      el("div", { class: "snippet" }, [
        el("div", { class: "snippet-head" }, [
          el("span", { textContent: snippet.label }),
          el("button", {
            type: "button",
            class: "link",
            textContent: "Copy",
            onclick: (event) => {
              post({ type: "copy", text: snippet.code });
              event.currentTarget.textContent = "Copied";
            },
          }),
        ]),
        el("pre", { textContent: snippet.code }),
      ]),
    );

    const variants = item.variants.length
      ? el(
          "div",
          { class: "variant-row" },
          item.variants.map((v) =>
            el("div", { class: "variant" }, [
              item.kind === "image" ? el("img", { src: v.uri, alt: `${v.scale}x` }) : undefined,
              el("b", { textContent: `${v.scale}x` }),
              el("span", { class: "muted", textContent: formatSize(v.size) }),
            ]),
          ),
        )
      : undefined;
    const missingScales = item.kind === "image" && item.variants.length ? [1, 2, 3].filter((s) => !item.variants.some((v) => v.scale === s)) : [];

    const parts = [
      el("div", { class: "detail-head" }, [
        el("div", {}, [el("h2", { textContent: item.name }), el("span", { class: "muted", textContent: kindLabel(item.kind) })]),
        el("button", { type: "button", class: "icon", textContent: "✕", "aria-label": "Close", onclick: () => select(item.path) }),
      ]),
      ...detailPreview(item),
      variants,
      missingScales.length ? el("p", { class: "maybe small", textContent: `No ${missingScales.map((s) => `${s}x`).join(", ")} version: phones with that pixel density scale another one.` }) : undefined,
      el("dl", { class: "facts" }, [
        fact("Path", el("code", { textContent: item.path })),
        fact("Size", formatSize(item.size)),
        fact("Changed", new Date(item.modified).toLocaleString()),
        dims ? fact("Pixels", `${dims.w} × ${dims.h}`) : undefined,
        item.lottie && !item.lottie.dotLottie
          ? fact("Animation", `${item.lottie.width}×${item.lottie.height} · ${item.lottie.fps} fps · ${item.lottie.frames} frames · ${item.lottie.layers} layers`)
          : undefined,
        item.lottie?.dotLottie ? fact("Format", "dotLottie (.lottie): preview not supported yet") : undefined,
      ]),
      el("div", { class: "status" }, status),
      refs,
      el("h3", { textContent: "Use it" }),
      ...snippets,
      el("div", { class: "detail-actions" }, [
        el("button", { type: "button", class: "secondary", textContent: "Open", onclick: () => post({ type: "open", path: item.path }) }),
        el("button", { type: "button", class: "secondary", textContent: navigator.platform.startsWith("Mac") ? "Reveal in Finder" : "Show in folder", onclick: () => post({ type: "reveal", path: item.path }) }),
        el("button", { type: "button", class: "secondary", textContent: "Copy path", onclick: () => post({ type: "copy", text: item.path }) }),
        el("button", { type: "button", class: "icon danger", textContent: "🗑", title: "Move to trash", "aria-label": "Move to trash", onclick: () => post({ type: "trash", path: item.path }) }),
      ]),
    ];
    panel.replaceChildren(...parts.filter(Boolean));
    refreshAudioUi();
  }

  /* ---------- wiring ---------- */

  $("search").value = view.query;
  $("sort").value = view.sort;
  $("zoom").value = String(view.zoom);

  $("search").addEventListener("input", () => {
    view.query = $("search").value;
    persist();
    if (state) {
      renderGallery();
    }
  });
  $("sort").addEventListener("change", () => {
    view.sort = $("sort").value;
    persist();
    if (state) {
      renderGallery();
    }
  });
  $("zoom").addEventListener("input", () => {
    view.zoom = Number($("zoom").value);
    persist();
    document.documentElement.style.setProperty("--thumb", `${view.zoom}px`);
  });
  $("bg").addEventListener("click", (event) => {
    const bg = event.target.closest("[data-bg]");
    if (bg) {
      view.bg = bg.dataset.bg;
      persist();
      document.body.dataset.bg = view.bg;
      for (const button of document.querySelectorAll("#bg button")) {
        button.classList.toggle("on", button === bg);
      }
    }
  });
  $("refresh").addEventListener("click", () => post({ type: "refresh" }));
  $("declareAll").addEventListener("click", () => post({ type: "declare", entries: state.undeclaredFolders }));

  document.addEventListener("keydown", (event) => {
    if (event.key === "Escape" && view.selected) {
      select(view.selected);
    }
  });

  window.addEventListener("message", (event) => {
    const message = event.data;
    if (message.type === "scanning") {
      $("scanning").hidden = false;
    } else if (message.type === "state") {
      state = message;
      $("scanning").hidden = true;
      if (view.selected && !state.items.some((i) => i.path === view.selected)) {
        view.selected = "";
      }
      renderHeader();
      renderGallery();
      renderDetail();
    }
  });

  post({ type: "ready" });
})();
