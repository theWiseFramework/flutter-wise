import { randomBytes } from "node:crypto";
import qrcode from "qrcode-generator";
import * as vscode from "vscode";
import {
  CONNECT_SERVICE,
  PAIRING_SERVICE,
  parsePairResult,
  phoneIdOf,
} from "./parsers";
import type { DeviceService } from "./service";
import type { PairingState } from "./types";

const SCAN_POLL_MS = 1_000;
const CONNECT_TIMEOUT_MS = 20_000;
/** How long adb gets to connect by itself before it is asked to. */
const AUTO_CONNECT_MS = 4_000;

const WAITING = "Waiting for your phone to scan the code…";

/**
 * Pairs a phone by QR code. The phone scans the code, then announces a pairing
 * service under the name in the code, which adb pairs with.
 */
export class PhonePairing implements vscode.Disposable {
  private readonly changed = new vscode.EventEmitter<void>();
  readonly onDidChange = this.changed.event;

  state: PairingState = { step: "waiting", text: WAITING };
  private serviceName = "";
  private password = "";
  private visible = false;
  private running = false;

  constructor(private readonly devices: DeviceService) {
    this.reset();
  }

  dispose(): void {
    this.visible = false;
    this.changed.dispose();
  }

  /** Only looks for the phone while the code is on screen. */
  setVisible(visible: boolean): void {
    this.visible = visible;
    void this.run();
  }

  /** Shows a new code, unless one is being used right now. */
  reset(): void {
    if (this.state.step === "pairing" || this.state.step === "connecting") {
      return;
    }
    // Android requires the "studio-" prefix.
    this.serviceName = `studio-${randomText(8)}`;
    this.password = randomText(12);
    const qr = qrcode(0, "M");
    qr.addData(`WIFI:T:ADB;S:${this.serviceName};P:${this.password};;`);
    qr.make();
    this.update({
      step: "waiting",
      text: WAITING,
      qr: qr.createSvgTag({ cellSize: 4, margin: 0, scalable: true }),
    });
    void this.run();
  }

  private update(state: PairingState): void {
    this.state = state;
    this.changed.fire();
  }

  private isWaiting(): boolean {
    return this.visible && this.state.step === "waiting";
  }

  private async run(): Promise<void> {
    if (this.running || !this.isWaiting()) {
      return;
    }
    this.running = true;
    try {
      const endpoint = await this.waitForScan();
      if (endpoint) {
        await this.pairWith(endpoint);
      }
    } finally {
      this.running = false;
    }
  }

  private async waitForScan(): Promise<string | undefined> {
    const problem = await this.devices.discoveryProblem();
    if (problem) {
      this.update({ step: "error", text: problem });
      return undefined;
    }

    while (this.isWaiting()) {
      const service = (await this.devices.listServices()).find(
        (s) => s.type === PAIRING_SERVICE && s.instance === this.serviceName,
      );
      if (service) {
        return service.endpoint;
      }
      await sleep(SCAN_POLL_MS);
    }
    return undefined;
  }

  private async pairWith(endpoint: string): Promise<void> {
    this.update({ step: "pairing", text: "Code scanned. Pairing…" });
    const result = await this.devices.pair(endpoint, this.password);
    const { paired, phoneId } = parsePairResult(result.stdout);
    if (!paired) {
      const reason = (result.stderr.trim() || result.stdout.trim())
        .split("\n")[0]
        .replace(/^(failed|error): /i, "");
      this.update({
        step: "error",
        text: `Pairing failed${reason ? `: ${reason}` : "."}`,
      });
      return;
    }

    this.update({ step: "connecting", text: "Paired. Connecting…" });
    const host = endpoint.replace(/:\d+$/, "");
    const name = await this.connect(phoneId, host);
    this.update(
      name
        ? { step: "done", text: `${name} is connected.` }
        : {
            step: "error",
            text: "Your phone is paired but didn't connect. Turn Wireless debugging off and on; it then connects without a new code.",
          },
    );
  }

  /** Returns the phone's name once it is connected. */
  private async connect(
    phoneId: string | undefined,
    host: string,
  ): Promise<string | undefined> {
    const startedAt = Date.now();
    let id = phoneId;
    let asked = false;
    if (id) {
      this.devices.rememberPhone(id);
    }

    while (Date.now() - startedAt < CONNECT_TIMEOUT_MS) {
      const name = id && this.devices.connectedPhone(id);
      if (name) {
        return name;
      }

      const services = await this.devices.listServices();
      if (!id) {
        // Older versions of adb don't report which phone was paired.
        const service = services.find(
          (s) =>
            s.type === CONNECT_SERVICE &&
            s.endpoint.replace(/:\d+$/, "") === host,
        );
        id = service && phoneIdOf(service.instance);
        if (id) {
          this.devices.rememberPhone(id);
        }
      }
      if (id && !asked && Date.now() - startedAt >= AUTO_CONNECT_MS) {
        // Retried until it works: the phone can take a moment to announce itself.
        asked = !(await this.devices.connectPhone(id, services));
      }
      await sleep(SCAN_POLL_MS / 2);
    }
    return undefined;
  }
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function randomText(length: number): string {
  // 32 characters, so that every byte maps evenly.
  const alphabet = "abcdefghijkmnpqrstuvwxyz23456789";
  return Array.from(randomBytes(length), (b) => alphabet[b % 32]).join("");
}
