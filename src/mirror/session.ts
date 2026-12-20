import { spawn, type ChildProcess } from "node:child_process";
import { randomInt } from "node:crypto";
import * as net from "node:net";
import { setTimeout as sleep } from "node:timers/promises";
import { execCmd } from "../core/exec";
import {
  codecName,
  createClipboardReader,
  createVideoReader,
  SERVER_VERSION,
  type Size,
  type VideoEvent,
} from "./protocol";

const START_TIMEOUT_MS = 20_000;
const ADB_TIMEOUT_MS = 20_000;

const SERVER_OPTIONS = [
  "tunnel_forward=true",
  "audio=false",
  "send_device_meta=false",
  // Copying on the phone shouldn't change the computer's clipboard unasked.
  "clipboard_autosync=false",
  "max_size=1600",
  "max_fps=60",
  "video_bit_rate=8000000",
];

export type SessionEvents = {
  onSize(size: Size): void;
  /** `codec` is set on the first frame after each change of size. */
  onFrame(frame: Frame): void;
  onClipboard(text: string): void;
  /** The phone shows its screen but refuses taps and keys. */
  onControlBlocked(): void;
  /** Not called after `stop`. */
  onEnd(problem: string): void;
};

export type Frame = {
  key: boolean;
  timestamp: number;
  data: Uint8Array;
  codec?: string;
};

/** Runs scrcpy's server on one phone. Nothing stays on the phone afterwards. */
export class ScreenSession {
  private server?: ChildProcess;
  private video?: net.Socket;
  private control?: net.Socket;
  private log = "";
  private config?: Buffer;
  private ended = false;

  constructor(
    private readonly adb: string,
    private readonly serial: string,
    private readonly serverFile: string,
    private readonly events: SessionEvents,
  ) {}

  async start(): Promise<void> {
    try {
      await this.connect();
    } catch (error) {
      this.end(error instanceof Error ? error.message : String(error));
    }
  }

  send(message: Buffer): void {
    if (!this.ended) {
      this.control?.write(message);
    }
  }

  stop(): void {
    this.ended = true;
    // The server stops and cleans up by itself once these close.
    this.video?.destroy();
    this.control?.destroy();
    const server = this.server;
    setTimeout(() => server?.kill(), 2_000).unref();
  }

  private end(problem: string): void {
    if (!this.ended) {
      this.stop();
      this.events.onEnd(problem);
    }
  }

  private async connect(): Promise<void> {
    const id = randomInt(0x10000000, 0x7fffffff).toString(16);
    const remote = `/data/local/tmp/flutter-wise-${id}.jar`;
    await this.run("push", this.serverFile, remote);
    const port = Number(
      await this.run("forward", "tcp:0", `localabstract:scrcpy_${id}`),
    );
    try {
      if (this.ended) {
        await this.run("shell", "rm", "-f", remote);
        return;
      }
      this.startServer(id, remote);
      this.video = await this.openVideo(port);
      this.control = await open(port);
    } finally {
      // Open connections keep working without it.
      await this.run("forward", "--remove", `tcp:${port}`).catch(() => {});
    }
    if (this.ended) {
      this.stop();
      return;
    }

    this.control.setNoDelay(true);
    this.control.on("error", () => {}); // "close" follows on the video.
    this.control.on("data", createClipboardReader(this.events.onClipboard));
    const closed = () => this.end("The phone stopped sharing its screen.");
    this.video.on("error", closed);
    this.video.on("close", closed);
    this.video.on("data", createVideoReader((event) => this.onVideo(event)));
  }

  private startServer(id: string, remote: string): void {
    const server = spawn(
      this.adb,
      [
        "-s",
        this.serial,
        "shell",
        `CLASSPATH=${remote}`,
        "app_process",
        "/",
        "com.genymobile.scrcpy.Server",
        SERVER_VERSION,
        `scid=${id}`,
        ...SERVER_OPTIONS,
      ],
      { stdio: ["ignore", "pipe", "pipe"] },
    );
    this.server = server;
    const onOutput = (chunk: Buffer) => {
      this.log = (this.log + chunk.toString()).slice(-4_000);
      if (/INJECT_EVENTS/.test(this.log)) {
        this.log = "";
        this.events.onControlBlocked();
      }
    };
    server.stdout.on("data", onOutput);
    server.stderr.on("data", onOutput);
    server.on("error", (error) => this.end(error.message));
    server.on("exit", () =>
      this.end(
        /^.*ERROR: (.*)$/m.exec(this.log)?.[1] ??
          "The phone stopped sharing its screen.",
      ),
    );
  }

  /** adb accepts connections before the server does, then closes them again. */
  private async openVideo(port: number): Promise<net.Socket> {
    const deadline = Date.now() + START_TIMEOUT_MS;
    while (!this.ended && Date.now() < deadline) {
      const socket = await open(port);
      const first = await firstByte(socket, deadline - Date.now());
      if (first) {
        return socket;
      }
      socket.destroy();
      await sleep(100);
    }
    throw new Error("The phone took too long to share its screen.");
  }

  private onVideo(event: VideoEvent): void {
    switch (event.type) {
      case "size":
        this.events.onSize(event.size);
        break;
      case "config":
        this.config = event.data;
        break;
      case "frame": {
        const { key, timestamp } = event;
        const config = this.config;
        this.config = undefined;
        this.events.onFrame({
          key,
          timestamp,
          // Also copies it out of the larger buffer it was read into.
          data: new Uint8Array(
            config ? Buffer.concat([config, event.data]) : event.data,
          ),
          codec: config && codecName(config),
        });
      }
    }
  }

  private async run(...args: string[]): Promise<string> {
    const result = await execCmd(
      this.adb,
      ["-s", this.serial, ...args],
      undefined,
      ADB_TIMEOUT_MS,
    );
    if (result.code !== 0) {
      throw new Error(
        (result.stderr.trim() || result.stdout.trim() || "adb failed.").replace(
          /^adb: (error: )?/,
          "",
        ),
      );
    }
    return result.stdout.trim();
  }
}

function open(port: number): Promise<net.Socket> {
  return new Promise((resolve, reject) => {
    const socket = net.connect(port, "127.0.0.1");
    socket.once("error", reject);
    socket.once("connect", () => {
      socket.off("error", reject);
      resolve(socket);
    });
  });
}

/** Takes the byte that the server sends first, and leaves the rest. */
function firstByte(socket: net.Socket, timeoutMs: number): Promise<boolean> {
  return new Promise((resolve) => {
    const finish = (found: boolean) => {
      clearTimeout(timer);
      socket.off("readable", onReadable);
      socket.off("error", onEnd);
      socket.off("close", onEnd);
      socket.off("end", onEnd);
      resolve(found);
    };
    const onReadable = () => {
      if (socket.read(1)) {
        finish(true);
      }
    };
    const onEnd = () => finish(false);
    const timer = setTimeout(onEnd, timeoutMs);
    socket.on("readable", onReadable);
    socket.on("error", onEnd);
    socket.on("close", onEnd);
    socket.on("end", onEnd);
  });
}
