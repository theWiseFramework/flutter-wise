// @ts-check
(function () {
  // @ts-ignore: provided by VS Code.
  const vscode = acquireVsCodeApi();

  const SVG = {
    phone:
      '<rect x="4.5" y="1.5" width="7" height="13" rx="1.5"/><path d="M7 12.5h2"/>',
    vm: '<rect x="1.5" y="2.5" width="13" height="9" rx="1"/><path d="M5.5 14.5h5M8 11.5v3"/>',
    warning: '<path d="M8 1.8 15 14H1z"/><path d="M8 6.5v3.5M8 12v.2"/>',
    loading: '<path d="M8 1.5a6.5 6.5 0 1 0 6.5 6.5"/>',
    mirror:
      '<path d="M2 5.5v-3h3M14 5.5v-3h-3M2 10.5v3h3M14 10.5v3h-3"/>',
    disconnect:
      '<path d="M6 10 2 14M10 6l4-4M4.5 7.5 3 9a2.8 2.8 0 0 0 4 4l1.5-1.5M11.5 8.5 13 7a2.8 2.8 0 0 0-4-4L7.5 4.5"/>',
    stop: '<rect x="3.5" y="3.5" width="9" height="9" rx="1"/>',
  };

  const KINDS = {
    usb: { glyph: "phone", text: "USB" },
    wifi: { glyph: "phone", text: "Wi-Fi" },
    emulator: { glyph: "vm", text: "Android emulator" },
    simulator: { glyph: "vm", text: "iOS simulator" },
  };

  /** @param {string} name */
  function svg(name) {
    return `<svg viewBox="0 0 16 16" aria-hidden="true">${SVG[name]}</svg>`;
  }

  // Buttons with a data-action outside the lists.
  document.querySelectorAll("button[data-action]").forEach((button) => {
    button.addEventListener("click", () => {
      vscode.postMessage({ type: button.getAttribute("data-action") });
    });
  });

  const deviceList = /** @type {HTMLElement} */ (
    document.getElementById("devices")
  );
  const noDevices = /** @type {HTMLElement} */ (
    document.getElementById("no-devices")
  );
  const settingsRoot = /** @type {HTMLElement} */ (
    document.getElementById("settings")
  );

  /**
   * @param {string} type
   * @param {string} id
   * @param {string} label
   */
  function deviceButton(type, id, label) {
    const button = document.createElement("button");
    button.className = "icon";
    button.title = label;
    button.setAttribute("aria-label", label);
    button.innerHTML = svg(type);
    button.addEventListener("click", () =>
      vscode.postMessage({ type, id }),
    );
    return button;
  }

  function renderDevices(devices) {
    noDevices.hidden = devices.length > 0;
    deviceList.replaceChildren(
      ...devices.map((device) => {
        const kind = KINDS[device.kind];
        const item = document.createElement("li");
        item.className = "device";

        let glyph = kind.glyph;
        let detail = kind.text;
        if (device.state === "attention") {
          item.classList.add("attention");
          glyph = "warning";
          detail = device.advice || kind.text;
        } else if (device.state !== "ready") {
          item.classList.add("pending");
          glyph = "loading";
          detail = device.state === "stopping" ? "Stopping…" : "Starting…";
        }
        item.title = [device.name, kind.text, device.id, device.advice]
          .filter(Boolean)
          .join("\n");

        const icon = document.createElement("span");
        icon.className = "glyph";
        icon.innerHTML = svg(glyph);

        const text = document.createElement("span");
        text.className = "text";
        const name = document.createElement("span");
        name.className = "name";
        name.textContent = device.name;
        const sub = document.createElement("span");
        sub.className = "detail";
        sub.textContent = detail;
        text.append(name, sub);

        const buttons = document.createElement("span");
        buttons.className = "buttons";
        if (device.canMirror) {
          buttons.append(deviceButton("mirror", device.id, "Mirror screen"));
        }
        if (device.canDisconnect) {
          buttons.append(deviceButton("disconnect", device.id, "Disconnect"));
        }
        if (device.canStop) {
          buttons.append(deviceButton("stop", device.id, "Stop"));
        }

        item.append(icon, text, buttons);
        return item;
      }),
    );
  }

  // Setting rows are updated in place so that a switch keeps keyboard focus.
  const settingRows = new Map();

  /**
   * @param {HTMLElement} parent
   * @param {string} className
   */
  function addText(parent, className) {
    const element = document.createElement("span");
    element.className = className;
    parent.appendChild(element);
    return element;
  }

  /** @param {string} id */
  function createSettingRow(id) {
    const row = document.createElement("label");
    row.className = "setting";
    const text = document.createElement("span");
    text.className = "text";
    row.appendChild(text);

    const input = document.createElement("input");
    input.type = "checkbox";
    input.setAttribute("role", "switch");
    input.addEventListener("change", () => {
      vscode.postMessage({ type: "toggle", id, on: input.checked });
    });
    row.appendChild(input);
    settingsRoot.appendChild(row);

    return {
      row,
      input,
      label: addText(text, "label"),
      desc: addText(text, "desc"),
      note: addText(text, "note"),
    };
  }

  function renderSettings(settings) {
    for (const item of settings) {
      if (!settingRows.has(item.id)) {
        settingRows.set(item.id, createSettingRow(item.id));
      }
      const { row, input, label, desc, note } = settingRows.get(item.id);
      label.textContent = item.label;
      desc.textContent = item.description;
      note.textContent = item.note || "";
      note.hidden = !item.note;
      row.classList.toggle("busy", item.busy);
      input.disabled = item.busy;
      // While busy, keep showing what the user picked.
      if (!item.busy) {
        input.checked = item.on;
      }
    }
  }

  window.addEventListener("message", (event) => {
    if (event.data?.type !== "state") {
      return;
    }
    renderDevices(event.data.payload.devices);
    renderSettings(event.data.payload.settings);
  });

  vscode.postMessage({ type: "ready" });
})();
