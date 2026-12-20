import { execFile } from "node:child_process";
import * as os from "node:os";
import * as path from "node:path";
import * as vscode from "vscode";
import { resolveAdbPath } from "../core/androidSdk";
import { execCmd, type ExecResult } from "../core/exec";
import { createNonce } from "../sidebar/shared/webview";
import { drawFrame, frameFor, FRAMES, type DeviceFrame } from "./frames";
import { getMirrorHtml } from "./html";
import {
  copyMessage,
  keyMessage,
  pasteMessage,
  rotateMessage,
  scrollMessage,
  textMessages,
  touchMessage,
  type Size,
} from "./protocol";
import { ScreenSession } from "./session";
import type { MirrorMessage, MirrorUpdate } from "./types";

/** The frame chosen for each device name: the ID of a frame, or "none". */
const FRAMES_KEY = "flutterWise.mirrorFrames";
const NO_FRAME = "none";
const PNG_START = Buffer.from([0x89, 0x50, 0x4e, 0x47]);

export type MirrorDevice = { id: string; name: string };

/** One tab that shows a device's screen and controls it. */
export class MirrorPanel implements vscode.Disposable {
  private readonly panel: vscode.WebviewPanel;
  private readonly closed = new vscode.EventEmitter<void>();
  readonly onDidClose = this.closed.event;

  private adb?: string;
  private session?: ScreenSession;
  private video?: Size;
  private toldBlocked = false;
  /** The phone's own rotation setting, once Rotate has changed it. */
  private ownRotation?: string[];
  private finishFramed?: (png?: Uint8Array) => void;

  constructor(
    private readonly context: vscode.ExtensionContext,
    private readonly device: MirrorDevice,
  ) {
    const { extensionUri } = context;
    const media = vscode.Uri.joinPath(extensionUri, "media");
    this.panel = vscode.window.createWebviewPanel(
      "flutterWise.mirror",
      device.name,
      vscode.ViewColumn.Beside,
      { enableScripts: true, localResourceRoots: [media] },
    );
    this.panel.iconPath = vscode.Uri.joinPath(
      extensionUri,
      "assets",
      "product",
      "logo.png",
    );
    const { webview } = this.panel;
    const uri = (file: string) =>
      webview.asWebviewUri(vscode.Uri.joinPath(media, file)).toString();
    webview.onDidReceiveMessage((message: MirrorMessage) =>
      this.onMessage(message),
    );
    this.panel.onDidChangeViewState(() => {
      // VS Code drops the page while it's hidden. It asks for the video again
      // once it's back, so the phone isn't kept busy for nothing.
      if (!this.panel.visible) {
        this.stop();
      }
    });
    this.panel.onDidDispose(() => {
      this.stop();
      this.restoreRotation();
      this.closed.fire();
      this.closed.dispose();
    });
    webview.html = getMirrorHtml({
      nonce: createNonce(),
      cspSource: webview.cspSource,
      styleUri: uri("mirror.css"),
      scriptUri: uri("mirror.js"),
    });
  }

  reveal(): void {
    this.panel.reveal();
  }

  dispose(): void {
    this.panel.dispose();
  }

  // --- Session --------------------------------------------------------------

  private async start(): Promise<void> {
    this.stop();
    this.post({ type: "status", text: `Connecting to ${this.device.name}…` });
    this.adb = await resolveAdbPath();
    if (!this.adb) {
      this.showProblem("Android platform-tools (adb) weren't found.");
      return;
    }
    if (!this.panel.visible) {
      return;
    }
    this.stop(); // Another start can have come first in the meantime.
    const session = new ScreenSession(
      this.adb,
      this.device.id,
      this.context.asAbsolutePath(
        path.join("assets", "scrcpy", "scrcpy-server"),
      ),
      {
        onSize: (size) => {
          this.video = size;
          this.postDrawing();
        },
        onFrame: (frame) => this.post({ type: "video", ...frame }),
        onClipboard: (text) => void vscode.env.clipboard.writeText(text),
        onControlBlocked: () => this.tellBlocked(),
        onEnd: (problem) => this.showProblem(problem),
      },
    );
    this.session = session;
    await session.start();
  }

  private stop(): void {
    this.session?.stop();
    this.session = undefined;
    this.finishFramed?.();
  }

  private showProblem(text: string): void {
    this.stop();
    this.post({ type: "status", text, canReconnect: true });
  }

  private tellBlocked(): void {
    if (!this.toldBlocked) {
      this.toldBlocked = true;
      void vscode.window.showWarningMessage(
        `Flutter Wise: ${this.device.name} blocks control from a computer. In Developer options, turn on "USB debugging (Security settings)", then restart the phone.`,
      );
    }
  }

  // --- Page -----------------------------------------------------------------

  private post(message: MirrorUpdate): void {
    void this.panel.webview.postMessage(message);
  }

  private async onMessage(message: MirrorMessage): Promise<void> {
    const { session, video } = this;
    switch (message.type) {
      case "ready":
      case "reconnect":
        await this.start();
        break;
      case "problem":
        this.showProblem(message.text);
        break;
      case "frame":
        await this.chooseFrame();
        break;
      case "screenshot":
        await this.takeScreenshot();
        break;
      case "framed":
        this.finishFramed?.(message.data);
        break;
      case "touch":
        if (video) {
          session?.send(touchMessage(message.action, message, video));
        }
        break;
      case "scroll":
        if (video) {
          session?.send(
            scrollMessage(message, video, message.horizontal, message.vertical),
          );
        }
        break;
      case "key":
        session?.send(keyMessage(message.key));
        break;
      case "text":
        this.type(message.text);
        break;
      case "copy":
        session?.send(copyMessage());
        break;
      case "paste": {
        const text = await vscode.env.clipboard.readText();
        if (text) {
          session?.send(pasteMessage(text));
        }
        break;
      }
      case "rotate":
        await this.rotate();
        break;
    }
  }

  /**
   * Locks the other rotation. Without the lock, a phone with auto-rotate on
   * turns straight back.
   */
  private async rotate(): Promise<void> {
    const setting = await this.userRotation();
    const [mode, rotation] = setting.stdout.trim().split(/\s+/);
    if (mode !== "free" && mode !== "lock") {
      // Android 10 and older don't have the command.
      this.session?.send(rotateMessage());
      return;
    }
    this.ownRotation ??= mode === "lock" ? [mode, rotation] : [mode];
    await this.userRotation("lock", mode === "lock" && rotation === "1" ? "0" : "1");
  }

  private restoreRotation(): void {
    if (this.ownRotation) {
      void this.userRotation(...this.ownRotation);
      this.ownRotation = undefined;
    }
  }

  private userRotation(...args: string[]): Promise<ExecResult> {
    return execCmd(
      this.adb ?? "adb",
      ["-s", this.device.id, "shell", "cmd", "window", "user-rotation", ...args],
      undefined,
      5_000,
    );
  }

  private type(text: string): void {
    if (/^[\x20-\x7e]*$/.test(text)) {
      for (const message of textMessages(text)) {
        this.session?.send(message);
      }
    } else {
      // Android can only press keys that its virtual keyboard has.
      this.session?.send(pasteMessage(text));
    }
  }

  // --- Frame ----------------------------------------------------------------

  private get frame(): DeviceFrame | undefined {
    const id = this.chosenFrames()[this.device.name];
    return id === NO_FRAME
      ? undefined
      : (FRAMES.find((f) => f.id === id) ?? frameFor(this.device.name));
  }

  private chosenFrames(): Record<string, string> {
    return this.context.globalState.get<Record<string, string>>(FRAMES_KEY, {});
  }

  private postDrawing(): void {
    if (this.video) {
      this.post({
        type: "drawing",
        drawing: drawFrame(this.frame, this.video),
      });
    }
  }

  private async chooseFrame(): Promise<void> {
    const current = this.frame?.id ?? NO_FRAME;
    const suggested = frameFor(this.device.name).id;
    const choice = await vscode.window.showQuickPick(
      [...FRAMES, { id: NO_FRAME, name: "No frame" }].map(({ id, name }) => ({
        id,
        label: name,
        description: [
          id === current && "current",
          id === suggested && "suggested for this device",
        ]
          .filter(Boolean)
          .join(", "),
      })),
      { title: `Frame for ${this.device.name}` },
    );
    if (choice) {
      await this.context.globalState.update(FRAMES_KEY, {
        ...this.chosenFrames(),
        [this.device.name]: choice.id,
      });
      this.postDrawing();
    }
  }

  // --- Screenshots ----------------------------------------------------------

  private async takeScreenshot(): Promise<void> {
    try {
      const png = await this.capture();
      const picture = this.frame ? await this.putInFrame(png) : png;
      const folder =
        vscode.workspace.workspaceFolders?.[0]?.uri ??
        vscode.Uri.file(os.homedir());
      const time = new Date().toISOString().slice(0, 19).replace(/[T:]/g, "-");
      const name = this.device.name.replace(/[^\p{L}\p{N}]+/gu, "-");
      const target = await vscode.window.showSaveDialog({
        title: "Save Screenshot",
        defaultUri: vscode.Uri.joinPath(folder, `${name}-${time}.png`),
        filters: { Images: ["png"] },
      });
      if (!target) {
        return;
      }
      await vscode.workspace.fs.writeFile(target, picture);
      const open = "Open";
      const choice = await vscode.window.showInformationMessage(
        `Screenshot saved to ${path.basename(target.fsPath)}.`,
        open,
      );
      if (choice === open) {
        await vscode.commands.executeCommand("vscode.open", target);
      }
    } catch (error) {
      void vscode.window.showErrorMessage(
        `Flutter Wise: Couldn't take the screenshot: ${error instanceof Error ? error.message : error}`,
      );
    }
  }

  /** Taken by the phone itself, so it's sharper than the video. */
  private capture(): Promise<Buffer> {
    return new Promise((resolve, reject) => {
      execFile(
        this.adb ?? "adb",
        ["-s", this.device.id, "exec-out", "screencap", "-p"],
        { encoding: "buffer", maxBuffer: 64 * 1024 * 1024, timeout: 20_000 },
        (error, stdout) => {
          // Phones with two screens print a warning first.
          const start = stdout.indexOf(PNG_START);
          if (error || start < 0) {
            reject(new Error(error?.message ?? "The phone sent no picture."));
          } else {
            resolve(stdout.subarray(start));
          }
        },
      );
    });
  }

  private async putInFrame(png: Buffer): Promise<Uint8Array> {
    const framed = await new Promise<Uint8Array | undefined>((resolve) => {
      this.finishFramed = resolve;
      this.post({ type: "compose", data: new Uint8Array(png) });
    });
    this.finishFramed = undefined;
    if (!framed) {
      throw new Error("The frame couldn't be added.");
    }
    return framed;
  }
}
