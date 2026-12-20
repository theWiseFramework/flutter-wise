import { timingSafeEqual } from "node:crypto";
import * as net from "node:net";
import * as os from "node:os";
import * as vscode from "vscode";
import { phoneIdOf } from "./parsers";
import { qrSvg, randomText } from "./qr";
import type { DeviceService } from "./service";
import type { PairingState } from "./types";

const MAX_MESSAGE = 4_096;
const MESSAGE_TIMEOUT_MS = 10_000;

export type PhoneMessage = {
  token: string;
  /** The current port of Wireless debugging on the phone. */
  port: number;
  id: string;
  name: string;
};

/**
 * A code for the helper app, for networks where phones can't be discovered.
 * The app scans it and sends back where to connect. The computer only listens
 * while the code is on screen, and each code works once.
 */
export class ConnectCode implements vscode.Disposable {
  private readonly changed = new vscode.EventEmitter<void>();
  readonly onDidChange = this.changed.event;

  /** Undefined while the user hasn't asked for a code. */
  state?: PairingState;
  private server?: net.Server;
  private token = "";

  constructor(private readonly devices: DeviceService) {}

  dispose(): void {
    this.stop();
    this.changed.dispose();
  }

  setVisible(visible: boolean): void {
    if (this.state?.step === "waiting") {
      if (visible) {
        this.show();
      } else {
        this.stop();
      }
    }
  }

  hide(): void {
    this.stop();
    this.update(undefined);
  }

  /** Always makes a new code. */
  show(): void {
    this.stop();
    const hosts = localAddresses();
    if (hosts.length === 0) {
      this.update({ step: "error", text: "Connect this computer to a network first." });
      return;
    }

    this.update({ step: "waiting", text: "Preparing a code…" });
    this.token = randomText(26);
    const server = net.createServer((socket) => this.receive(socket));
    this.server = server;
    server.maxConnections = 8;
    server.on("error", (error) => {
      if (this.server === server) {
        this.stop();
        this.update({ step: "error", text: `Couldn't make a code: ${error.message}` });
      }
    });
    server.listen(0, () => {
      if (this.server !== server) {
        return;
      }
      const { port } = server.address() as net.AddressInfo;
      this.update({
        step: "waiting",
        text: "Waiting for the helper app to scan the code…",
        qr: qrSvg(connectUri(hosts, port, this.token, os.hostname())),
      });
    });
  }

  private stop(): void {
    this.server?.close();
    this.server = undefined;
    this.token = "";
  }

  private update(state: PairingState | undefined): void {
    this.state = state;
    this.changed.fire();
  }

  private receive(socket: net.Socket): void {
    let text = "";
    socket.setEncoding("utf8");
    socket.setTimeout(MESSAGE_TIMEOUT_MS, () => socket.destroy());
    socket.on("error", () => socket.destroy());
    const onData = (chunk: string) => {
      text += chunk;
      const end = text.indexOf("\n");
      if (end < 0 && text.length < MAX_MESSAGE) {
        return;
      }
      socket.off("data", onData);
      const message = parsePhoneMessage(text.slice(0, end), this.token);
      if (!message || !socket.remoteAddress) {
        socket.destroy();
        return;
      }
      // Connecting can take longer than sending the message may.
      socket.setTimeout(0);
      void this.connect(message, socket.remoteAddress).then((problem) =>
        socket.end(`${problem ?? "ok"}\n`),
      );
    };
    socket.on("data", onData);
  }

  private async connect(
    message: PhoneMessage,
    address: string,
  ): Promise<string | undefined> {
    this.stop();
    this.update({ step: "connecting", text: `Connecting to ${message.name}…` });
    const problem = await this.devices.connectAddress(
      message.id,
      message.name,
      // IPv4 addresses arrive as "::ffff:192.168.1.5".
      `${address.replace(/^::ffff:/, "")}:${message.port}`,
    );
    this.update(
      problem
        ? { step: "error", text: problem }
        : { step: "done", text: `${message.name} is connected.` },
    );
    return problem;
  }
}

export function connectUri(
  hosts: string[],
  port: number,
  token: string,
  name: string,
): string {
  const query = new URLSearchParams({
    h: hosts.join(","),
    p: String(port),
    t: token,
    n: name.replace(/\.local$/, ""),
  });
  // Android's Uri doesn't read "+" as a space in every version.
  return `flutterwise://connect?${query.toString().replace(/\+/g, "%20")}`;
}

/** Returns undefined unless the message is valid and has the right token. */
export function parsePhoneMessage(
  text: string,
  token: string,
): PhoneMessage | undefined {
  let message: Partial<PhoneMessage> | null;
  try {
    message = JSON.parse(text) as Partial<PhoneMessage> | null;
  } catch {
    return undefined;
  }
  const { token: given, port, id, name } = message ?? {};
  const expected = Buffer.from(token);
  const actual = Buffer.from(typeof given === "string" ? given : "");
  if (
    expected.length === 0 ||
    actual.length !== expected.length ||
    !timingSafeEqual(actual, expected) ||
    typeof port !== "number" ||
    !Number.isInteger(port) ||
    port < 1 ||
    port > 65_535 ||
    typeof id !== "string" ||
    !/^adb-[\w-]+( \(\d+\))?$/.test(id) ||
    typeof name !== "string"
  ) {
    return undefined;
  }
  return {
    token: given as string,
    port,
    // Android can add " (2)" to the name it announces.
    id: phoneIdOf(id),
    // Device names often have underscores, like the models adb reports.
    name: name.slice(0, 60).replace(/_/g, " ") || "Android phone",
  };
}

function localAddresses(): string[] {
  const isPrivate = (address: string) =>
    /^(192\.168|10|172\.(1[6-9]|2\d|3[01]))\./.test(address);
  return Object.values(os.networkInterfaces())
    .flatMap((addresses) => addresses ?? [])
    .filter(
      ({ family, internal, address }) =>
        family === "IPv4" && !internal && !address.startsWith("169.254."),
    )
    .map(({ address }) => address)
    .sort((a, b) => Number(isPrivate(b)) - Number(isPrivate(a)))
    .slice(0, 4);
}
