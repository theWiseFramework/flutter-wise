// @ts-check
(function () {
  // @ts-ignore
  const vscode = acquireVsCodeApi();
  const $ = (id) => /** @type {any} */ (document.getElementById(id));
  const post = (message) => vscode.postMessage(message);

  const stage = $("stage");
  const device = $("device");
  const screen = $("screen");
  const context = screen.getContext("2d", { alpha: false });
  const deviceButtons = document.querySelectorAll("#toolbar button");

  let live = false;

  // --- Layout ---------------------------------------------------------------

  /** @type {any} */
  let drawing;

  function layout() {
    if (!drawing) {
      return;
    }
    const scale = Math.min(
      stage.clientWidth / drawing.width,
      stage.clientHeight / drawing.height,
    );
    const px = (value) => `${value * scale}px`;
    device.style.width = px(drawing.width);
    device.style.height = px(drawing.height);
    // Next to the device, rather than at the edge of a wide tab.
    const spare = (stage.clientWidth - drawing.width * scale) / 2;
    $("toolbar").style.transform = `translateX(${-spare}px)`;
    screen.style.left = px(drawing.screen.x);
    screen.style.top = px(drawing.screen.y);
    screen.style.width = px(drawing.screen.width);
    screen.style.height = px(drawing.screen.height);
    screen.style.borderRadius = px(drawing.screen.radius);
  }
  new ResizeObserver(layout).observe(stage);

  function setDrawing(next) {
    drawing = next;
    $("back").innerHTML = next.back ?? "";
    $("front").innerHTML = next.front ?? "";
    layout();
  }

  function setStatus(text, canReconnect) {
    live = !text;
    $("status").hidden = live;
    $("status-text").textContent = text;
    $("reconnect").hidden = !canReconnect;
    device.classList.toggle("stale", !live);
    for (const button of deviceButtons) {
      // The frame can be changed at any time.
      button.disabled = !live && button.dataset.message !== "frame";
    }
  }

  // --- Video ----------------------------------------------------------------

  /** @type {VideoDecoder | undefined} */
  let decoder;
  /** @type {VideoFrame | undefined} */
  let latest;

  function draw() {
    const frame = latest;
    latest = undefined;
    if (!frame) {
      return;
    }
    const { displayWidth: width, displayHeight: height } = frame;
    if (screen.width !== width || screen.height !== height) {
      screen.width = width;
      screen.height = height;
    }
    context.drawImage(frame, 0, 0);
    frame.close();
    if (!live) {
      device.hidden = false;
      setStatus("");
      layout();
    }
  }

  function fail(text) {
    if (decoder && decoder.state !== "closed") {
      decoder.close();
    }
    decoder = undefined;
    post({ type: "problem", text });
  }

  function startDecoder(codec) {
    if (decoder && decoder.state !== "closed") {
      decoder.close();
    }
    if (typeof VideoDecoder === "undefined") {
      fail("This version of VS Code can't play the video. Update VS Code.");
      return;
    }
    decoder = new VideoDecoder({
      output(frame) {
        // Only the newest one is worth drawing.
        if (latest) {
          latest.close();
        } else {
          requestAnimationFrame(draw);
        }
        latest = frame;
      },
      error: (error) => fail(`The video couldn't be played: ${error.message}`),
    });
    try {
      decoder.configure({ codec, optimizeForLatency: true });
    } catch (error) {
      fail(`The video couldn't be played: ${error}`);
    }
  }

  function showVideo({ codec, key, timestamp, data }) {
    if (codec) {
      startDecoder(codec);
    }
    if (decoder?.state === "configured") {
      decoder.decode(
        new EncodedVideoChunk({ type: key ? "key" : "delta", timestamp, data }),
      );
    }
  }

  // --- Screenshots ----------------------------------------------------------

  async function layerImage(svg, width, height) {
    // Without a size of its own, an SVG is drawn blurred.
    const sized = svg.replace("<svg ", `<svg width="${width}" height="${height}" `);
    const url = URL.createObjectURL(new Blob([sized], { type: "image/svg+xml" }));
    try {
      const image = new Image();
      image.src = url;
      await image.decode();
      return image;
    } finally {
      URL.revokeObjectURL(url);
    }
  }

  /** Puts a full-size screenshot in the frame that is showing. */
  async function compose(png) {
    const picture = await createImageBitmap(new Blob([png], { type: "image/png" }));
    const { screen: area, back, front } = drawing;
    const scale = picture.width / area.width;
    const width = Math.round(drawing.width * scale);
    const height = Math.round(drawing.height * scale);
    const canvas = document.createElement("canvas");
    canvas.width = width;
    canvas.height = height;
    const output = /** @type {CanvasRenderingContext2D} */ (canvas.getContext("2d"));
    output.drawImage(await layerImage(back, width, height), 0, 0);
    output.save();
    output.beginPath();
    const rect = [area.x, area.y, area.width, area.height].map((v) => v * scale);
    output.roundRect(rect[0], rect[1], rect[2], rect[3], area.radius * scale);
    output.clip();
    output.drawImage(picture, rect[0], rect[1], rect[2], rect[3]);
    output.restore();
    output.drawImage(await layerImage(front, width, height), 0, 0);
    const blob = /** @type {Blob} */ (
      await new Promise((resolve) => canvas.toBlob(resolve, "image/png"))
    );
    return new Uint8Array(await blob.arrayBuffer());
  }

  // --- Touch and keys -------------------------------------------------------

  function point(event) {
    const box = screen.getBoundingClientRect();
    const part = (value) => Math.min(1, Math.max(0, value));
    return {
      x: part((event.clientX - box.left) / box.width),
      y: part((event.clientY - box.top) / box.height),
    };
  }

  let pressed = false;
  const touch = (action, event) => post({ type: "touch", action, ...point(event) });

  screen.addEventListener("pointerdown", (event) => {
    if (live && event.isPrimary && event.button === 0) {
      screen.setPointerCapture(event.pointerId);
      pressed = true;
      touch("down", event);
    }
  });
  screen.addEventListener("pointermove", (event) => {
    if (pressed && event.isPrimary) {
      touch("move", event);
    }
  });
  for (const type of ["pointerup", "pointercancel"]) {
    screen.addEventListener(type, (event) => {
      if (pressed && event.isPrimary) {
        pressed = false;
        touch("up", event);
      }
    });
  }
  screen.addEventListener("contextmenu", (event) => event.preventDefault());

  screen.addEventListener(
    "wheel",
    (event) => {
      event.preventDefault();
      if (live) {
        // About 100 pixels or 3 lines are one step of a wheel.
        const step = event.deltaMode === 0 ? 100 : 3;
        post({
          type: "scroll",
          ...point(event),
          horizontal: -event.deltaX / step,
          vertical: -event.deltaY / step,
        });
      }
    },
    { passive: false },
  );

  // Tab isn't sent, so that the keyboard can still leave the screen.
  const KEYS = {
    ArrowUp: "arrowUp",
    ArrowDown: "arrowDown",
    ArrowLeft: "arrowLeft",
    ArrowRight: "arrowRight",
    Enter: "enter",
    Backspace: "backspace",
    Delete: "delete",
    Escape: "escape",
    PageUp: "pageUp",
    PageDown: "pageDown",
    Home: "moveHome",
    End: "moveEnd",
  };

  screen.addEventListener("keydown", (event) => {
    if (!live || event.isComposing) {
      return;
    }
    let message;
    const command = event.ctrlKey || event.metaKey;
    // With AltGr, which also sets ctrlKey, a key still types a character.
    if (command && !event.getModifierState("AltGraph")) {
      const key = event.key.toLowerCase();
      if (key === "c" || key === "v") {
        message = { type: key === "c" ? "copy" : "paste" };
      }
    } else if (KEYS[event.key]) {
      message = { type: "key", key: KEYS[event.key] };
    } else if ([...event.key].length === 1) {
      message = { type: "text", text: event.key };
    }
    if (message) {
      event.preventDefault();
      // Keeps VS Code from also acting on it.
      event.stopPropagation();
      post(message);
    }
  });

  for (const button of deviceButtons) {
    button.addEventListener("click", () => {
      const { key, message } = button.dataset;
      post(key ? { type: "key", key } : { type: message });
    });
  }
  $("reconnect").addEventListener("click", () => post({ type: "reconnect" }));

  // --- Messages -------------------------------------------------------------

  window.addEventListener("message", async ({ data: message }) => {
    switch (message.type) {
      case "status":
        setStatus(message.text, message.canReconnect);
        break;
      case "drawing":
        setDrawing(message.drawing);
        break;
      case "video":
        showVideo(message);
        break;
      case "compose":
        post({
          type: "framed",
          data: await compose(message.data).catch(() => undefined),
        });
        break;
    }
  });

  setStatus("Connecting…", false);
  post({ type: "ready" });
})();
