import { spawn, type ChildProcess } from "node:child_process";
import * as fs from "node:fs/promises";
import * as path from "node:path";
import * as vscode from "vscode";
import { resolveAdbPath, resolveEmulatorPath } from "../core/androidSdk";
import { execCmd, type ExecResult } from "../core/exec";
import type { HelperApp, HelperStatus } from "./helperApp";
import {
  CONNECT_SERVICE,
  createTrackReader,
  isConnected,
  parseAdbDevices,
  parseAvdNames,
  parseMdnsServices,
  parseSimulators,
  phoneIdOf,
  type AdbDevice,
  type MdnsService,
  type Simulator,
} from "./parsers";
import type { ActiveDevice, DevicesSnapshot, VirtualDevice } from "./types";

const POLL_MS = 5_000;
const COMMAND_TIMEOUT_MS = 20_000;
/** The phone can be asking the user to allow it. */
const INSTALL_TIMEOUT_MS = 120_000;
const EMULATOR_START_TIMEOUT_MS = 180_000;
const PHONES_KEY = "flutterWise.pairedPhones";
const NO_ADB =
  "Android platform-tools (adb) weren't found. Install them from Android Studio's SDK Manager.";

const IS_MAC = process.platform === "darwin";

function outputOf(result: ExecResult): string {
  return (result.stderr.trim() || result.stdout.trim()).replace(/\s+/g, " ");
}

/**
 * Keeps track of phones, emulators and simulators. adb reports its own changes;
 * the rest is polled, and only while something is watching.
 */
export class DeviceService implements vscode.Disposable {
  private readonly changed = new vscode.EventEmitter<void>();
  readonly onDidChange = this.changed.event;

  private adb?: string;
  private tracker?: ChildProcess;
  private adbProblem?: string;
  private adbDevices: AdbDevice[] = [];
  private adbUpdate = 0;
  private services: MdnsService[] = [];

  private emulatorPath?: string;
  private avds: string[] = [];
  private readonly avdBySerial = new Map<string, string>();

  private simulators: Simulator[] = [];
  private simulatorProblem?: string;

  /** AVD names, serials, UDIDs and phone IDs with a command in progress. */
  private readonly starting = new Set<string>();
  private readonly stopping = new Set<string>();
  private readonly connecting = new Set<string>();

  /** Phones not to reconnect: the user disconnected them, or it was tried. */
  private readonly disconnected = new Set<string>();
  private readonly triedEndpoints = new Set<string>();

  /** The ID of each phone that was connected by address instead of by name. */
  private readonly idByAddress = new Map<string, string>();
  private readonly helperBySerial = new Map<string, HelperStatus | undefined>();
  private readonly installing = new Set<string>();

  private readonly watchers = new Set<"sidebar" | "page">();
  private timer?: NodeJS.Timeout;
  private currentPoll?: Promise<void>;
  private lastSnapshot = "";
  private disposed = false;

  constructor(
    private readonly memento: vscode.Memento,
    private readonly logFolder: string,
    private readonly helper: HelperApp,
  ) {}

  dispose(): void {
    this.disposed = true;
    clearInterval(this.timer);
    this.tracker?.kill();
    this.changed.dispose();
  }

  /** Turns polling on while any of the named watchers is visible. */
  watch(name: "sidebar" | "page", visible: boolean): void {
    if (visible) {
      this.watchers.add(name);
      void this.poll();
      this.timer ??= setInterval(() => void this.poll(), POLL_MS);
    } else {
      this.watchers.delete(name);
      if (this.watchers.size === 0) {
        clearInterval(this.timer);
        this.timer = undefined;
      }
    }
  }

  /** For the Refresh button, so it also retries phones that didn't reconnect. */
  async refresh(): Promise<void> {
    this.triedEndpoints.clear();
    await this.currentPoll;
    await this.poll();
  }

  snapshot(): DevicesSnapshot {
    const active = [
      ...this.activeAndroid(),
      ...this.simulators.flatMap<ActiveDevice>((simulator) => {
        const state = this.simulatorState(simulator);
        return state === "off"
          ? []
          : [{ kind: "simulator", id: simulator.udid, name: simulator.name, state }];
      }),
    ];

    const connected = new Set(this.adbDevices.map((d) => this.phoneOf(d.serial)));
    const nearbyIds = new Set(
      this.connectServices().map((s) => phoneIdOf(s.instance)),
    );

    return {
      active,
      helperPhones: active.flatMap(({ id, name, kind, state }) => {
        const helper = this.installing.has(id)
          ? "installing"
          : this.helperBySerial.get(id);
        return helper && state === "ready" && (kind === "usb" || kind === "wifi")
          ? [{ id, name, helper }]
          : [];
      }),
      nearby: [...nearbyIds].flatMap((id) => {
        const name = this.savedName(id);
        return name && !connected.has(id)
          ? [{ id, name, connecting: this.connecting.has(id) }]
          : [];
      }),
      emulators: this.avds.map((avd) => this.virtualEmulator(avd)),
      simulators: IS_MAC
        ? this.simulators.map((simulator) => ({
            id: simulator.udid,
            name: simulator.name,
            detail: simulator.runtime,
            state: this.simulatorState(simulator),
          }))
        : undefined,
      adbProblem: this.adbProblem,
      emulatorProblem: this.emulatorPath
        ? undefined
        : "The Android Emulator isn't installed. Add it from Android Studio's SDK Manager.",
      simulatorProblem: this.simulatorProblem,
    };
  }

  // --- Phones ---------------------------------------------------------------

  async listServices(): Promise<MdnsService[]> {
    const result = await this.runAdb(["mdns", "services"]);
    return result.code === 0 ? parseMdnsServices(result.stdout) : [];
  }

  /** Explains why phones can't be discovered, if they can't be. */
  async discoveryProblem(): Promise<string | undefined> {
    this.adb ??= await resolveAdbPath();
    if (!this.adb) {
      return NO_ADB;
    }
    const result = await this.runAdb(["mdns", "check"]);
    return result.code === 0 && /mdns daemon version/i.test(result.stdout)
      ? undefined
      : "This version of adb can't find phones on the network. Update Android platform-tools, then try again.";
  }

  pair(endpoint: string, code: string): Promise<ExecResult> {
    return this.runAdb(["pair", endpoint, code]);
  }

  rememberPhone(id: string, name?: string): void {
    const phones = this.pairedPhones();
    const next = name ?? phones[id] ?? "Android phone";
    if (phones[id] !== next) {
      void this.memento.update(PHONES_KEY, { ...phones, [id]: next });
    }
  }

  /** The name of a phone that is connected and ready over Wi-Fi. */
  connectedPhone(id: string): string | undefined {
    const device = this.adbDevices.find(
      (d) =>
        d.state === "device" &&
        isWifi(d.serial) &&
        this.phoneOf(d.serial) === id,
    );
    return device && (device.model ?? "Android phone");
  }

  /** Connects to a paired phone. Returns the reason if it fails. */
  async connectPhone(
    id: string,
    services = this.services,
  ): Promise<string | undefined> {
    const service = services.find(
      (s) => s.type === CONNECT_SERVICE && phoneIdOf(s.instance) === id,
    );
    if (!service) {
      return "The phone isn't on this network. Check that Wireless debugging is on.";
    }

    this.disconnected.delete(id);
    this.connecting.add(id);
    this.emit();
    try {
      // By name first: adb's own auto-connect uses it, so this can't add the
      // same phone a second time under its address.
      const name = `${service.instance}.${CONNECT_SERVICE}`;
      let result = await this.runAdb(["connect", name]);
      if (!isConnected(result.stdout)) {
        result = await this.runAdb(["connect", service.endpoint]);
      }
      return isConnected(result.stdout)
        ? undefined
        : outputOf(result) || "adb couldn't connect.";
    } finally {
      this.connecting.delete(id);
      this.emit();
    }
  }

  /** Connects to an address the helper app sent. Returns the reason if it fails. */
  async connectAddress(
    id: string,
    name: string,
    endpoint: string,
  ): Promise<string | undefined> {
    this.disconnected.delete(id);
    if (this.connectedPhone(id)) {
      return undefined;
    }
    this.rememberPhone(id, name);

    // Its name is the better way if it leads to the same address: adb can then
    // reconnect to it, and won't list it twice. Any other address it announces
    // may be unreachable, while this one just worked for the app.
    const services = await this.listServices();
    if (
      services.some(
        (s) => phoneIdOf(s.instance) === id && s.endpoint === endpoint,
      ) &&
      !(await this.connectPhone(id, services))
    ) {
      return undefined;
    }

    this.idByAddress.set(endpoint, id);
    const result = await this.runAdb(["connect", endpoint]);
    if (isConnected(result.stdout)) {
      return undefined;
    }
    this.idByAddress.delete(endpoint);
    return /authenticate/i.test(result.stdout)
      ? "This phone isn't paired with this computer yet. Pair it with the QR code first."
      : outputOf(result) || "adb couldn't connect.";
  }

  async disconnectPhone(serial: string): Promise<void> {
    const id = this.phoneOf(serial);
    // First, so that a poll can't reconnect it in between.
    this.disconnected.add(id);
    const helper = this.helperBySerial.get(serial);
    if (helper === "installed" || helper === "outdated") {
      // The helper app can turn it back on, so don't leave it on. This cuts the
      // connection it runs over, so its own result means nothing.
      await this.runAdb(
        ["-s", serial, "shell", "settings", "put", "global", "adb_wifi_enabled", "0"],
        5_000,
      );
    }
    // adb can be connected to it by name and by address at once.
    const serials = this.adbDevices
      .map((d) => d.serial)
      .filter((other) => isWifi(other) && this.phoneOf(other) === id);
    for (const each of new Set([serial, ...serials])) {
      const result = await this.runAdb(["disconnect", each]);
      // It can be gone already, after the step above.
      if (result.code !== 0 && !/no such device/i.test(outputOf(result))) {
        this.disconnected.delete(id);
        this.showError("Couldn't disconnect the phone", outputOf(result));
      }
    }
  }

  async installHelper(serial: string): Promise<void> {
    if (this.installing.has(serial)) {
      return;
    }
    this.installing.add(serial);
    this.emit();
    const problem = await this.helper.install((...args) =>
      this.runAdb(["-s", serial, ...args], INSTALL_TIMEOUT_MS),
    );
    if (!problem && !isWifi(serial)) {
      // A phone this computer may use by cable is trusted over Wi-Fi too, so it
      // never needs pairing. Its Wi-Fi ID starts with its serial.
      const { model } = this.adbDevices.find((d) => d.serial === serial) ?? {};
      this.rememberPhone(`adb-${serial}`, model);
    }
    await this.checkHelper(serial);
    this.installing.delete(serial);
    this.emit();
    if (problem) {
      this.showError("Couldn't set up the helper app", problem);
    }
  }

  private async checkHelper(serial: string): Promise<void> {
    const status = await this.helper.status((...args) =>
      this.runAdb(["-s", serial, ...args]),
    );
    if (this.adbDevices.some((d) => d.serial === serial)) {
      this.helperBySerial.set(serial, status);
      this.emit();
    }
  }

  // --- Android emulators ----------------------------------------------------

  async startEmulator(avd: string): Promise<void> {
    const emulator = this.emulatorPath;
    if (!emulator || this.virtualEmulator(avd).state !== "off") {
      return;
    }

    this.starting.add(avd);
    this.emit();

    const logPath = path.join(this.logFolder, `emulator-${avd}.log`);
    const finish = async (problem?: string) => {
      clearTimeout(timeout);
      // Only a start that never finished is a failure: the process also ends
      // when the user closes a running emulator.
      if (!this.starting.delete(avd) || this.disposed) {
        return;
      }
      this.emit();
      if (problem !== undefined) {
        const log = await fs.readFile(logPath, "utf8").catch(() => "");
        const reason = log
          .split(/\r?\n/)
          .filter((line) => /error|fatal|panic/i.test(line))
          .pop();
        this.showError(`Couldn't start ${avd}`, reason?.trim() || problem);
      }
    };
    const timeout = setTimeout(
      () => void finish("It took too long to start."),
      EMULATOR_START_TIMEOUT_MS,
    );

    try {
      await fs.mkdir(this.logFolder, { recursive: true });
      const log = await fs.open(logPath, "w");
      try {
        // Detached and logging to a file, so it outlives VS Code.
        const child = spawn(emulator, ["-avd", avd], {
          detached: true,
          stdio: ["ignore", log.fd, log.fd],
        });
        child.on("error", (error) => void finish(error.message));
        child.on("exit", (code) => void finish(`It exited with code ${code}.`));
        child.unref();
      } finally {
        await log.close();
      }
    } catch (error) {
      await finish(error instanceof Error ? error.message : String(error));
    }
  }

  async stopEmulator(id: string): Promise<void> {
    // The page knows emulators by AVD name, the sidebar by serial.
    const serial = this.avdBySerial.has(id)
      ? id
      : [...this.avdBySerial].find(([, avd]) => avd === id)?.[0];
    if (!serial || this.stopping.has(serial)) {
      return;
    }

    this.stopping.add(serial);
    this.emit();
    const result = await this.runAdb(["-s", serial, "emu", "kill"]);
    if (result.code !== 0) {
      this.stopping.delete(serial);
      this.emit();
      this.showError("Couldn't stop the emulator", outputOf(result));
    }
    // Otherwise it stays "stopping" until adb reports that it's gone.
  }

  // --- iOS simulators -------------------------------------------------------

  async startSimulator(udid: string): Promise<void> {
    await this.runSimulator(this.starting, udid, "start", async () => {
      const boot = await execCmd("xcrun", ["simctl", "boot", udid]);
      if (boot.code !== 0 && !/current state: Booted/i.test(boot.stderr)) {
        return boot;
      }
      // Booting alone shows no window.
      return execCmd("open", ["-a", await simulatorApp()]);
    });
  }

  async stopSimulator(udid: string): Promise<void> {
    await this.runSimulator(this.stopping, udid, "stop", () =>
      execCmd("xcrun", ["simctl", "shutdown", udid]),
    );
  }

  private async runSimulator(
    busy: Set<string>,
    udid: string,
    verb: string,
    action: () => Promise<ExecResult>,
  ): Promise<void> {
    if (
      !this.simulators.some((s) => s.udid === udid) ||
      this.starting.has(udid) ||
      this.stopping.has(udid)
    ) {
      return;
    }
    busy.add(udid);
    this.emit();
    const result = await action();
    await this.updateSimulators();
    busy.delete(udid);
    this.emit();
    if (result.code !== 0) {
      this.showError(`Couldn't ${verb} the simulator`, outputOf(result));
    }
  }

  // --- State ----------------------------------------------------------------

  private activeAndroid(): ActiveDevice[] {
    const names = new Set(
      this.adbDevices
        .filter((d) => d.serial.includes(CONNECT_SERVICE))
        .map((d) => phoneIdOf(d.serial)),
    );
    const devices = this.adbDevices
      // Connected both by name and by address: one phone, so one row.
      .filter((d) => !names.has(this.idByAddress.get(d.serial) ?? ""))
      .map<ActiveDevice>((device) => {
      const { serial, model } = device;
      if (serial.startsWith("emulator-")) {
        return {
          kind: "emulator",
          id: serial,
          name: avdLabel(this.avdBySerial.get(serial) ?? serial),
          state: this.emulatorState(device),
        };
      }
      const wifi = isWifi(serial);
      const saved = this.savedName(this.phoneOf(serial));
      const advice = adviceFor(device.state, wifi);
      return {
        kind: wifi ? "wifi" : "usb",
        id: serial,
        name: model ?? saved ?? (wifi ? "Android phone" : serial),
        state: advice
          ? "attention"
          : device.state === "device"
            ? "ready"
            : "starting",
        advice,
      };
    });

    const listed = new Set(this.avdBySerial.values());
    for (const avd of this.avds) {
      if (this.starting.has(avd) && !listed.has(avd)) {
        devices.push({
          kind: "emulator",
          id: avd,
          name: avdLabel(avd),
          state: "starting",
        });
      }
    }
    return devices;
  }

  private emulatorState(device: AdbDevice): "ready" | "starting" | "stopping" {
    if (this.stopping.has(device.serial)) {
      return "stopping";
    }
    return device.state === "device" ? "ready" : "starting";
  }

  private virtualEmulator(avd: string): VirtualDevice {
    const device = this.adbDevices.find(
      (d) => this.avdBySerial.get(d.serial) === avd,
    );
    return {
      id: avd,
      name: avdLabel(avd),
      state: device
        ? this.emulatorState(device)
        : this.starting.has(avd)
          ? "starting"
          : "off",
    };
  }

  private simulatorState({ udid, state }: Simulator): VirtualDevice["state"] {
    if (this.stopping.has(udid) || state === "Shutting Down") {
      return "stopping";
    }
    if (this.starting.has(udid) || state === "Booting") {
      return "starting";
    }
    return state === "Booted" ? "ready" : "off";
  }

  private connectServices(): MdnsService[] {
    return this.services.filter((s) => s.type === CONNECT_SERVICE);
  }

  private phoneOf(serial: string): string {
    return this.idByAddress.get(serial) ?? phoneIdOf(serial);
  }

  /** Undefined for phones that were never paired or set up here. */
  private savedName(id: string): string | undefined {
    const phones = this.pairedPhones();
    // Saved without the last part when the phone was set up by cable.
    return phones[id] ?? phones[id.replace(/-[^-]+$/, "")];
  }

  private pairedPhones(): Record<string, string> {
    return this.memento.get<Record<string, string>>(PHONES_KEY, {});
  }

  private emit(): void {
    if (this.disposed) {
      return;
    }
    const snapshot = JSON.stringify(this.snapshot());
    if (snapshot !== this.lastSnapshot) {
      this.lastSnapshot = snapshot;
      this.changed.fire();
    }
  }

  private showError(title: string, reason: string): void {
    void vscode.window.showErrorMessage(
      `Flutter Wise: ${title}${reason ? `: ${reason}` : "."}`,
    );
  }

  // --- Updates --------------------------------------------------------------

  private runAdb(
    args: string[],
    timeoutMs = COMMAND_TIMEOUT_MS,
  ): Promise<ExecResult> {
    return this.adb
      ? execCmd(this.adb, args, undefined, timeoutMs)
      : Promise.resolve({ stdout: "", stderr: NO_ADB, code: 1 });
  }

  private poll(): Promise<void> {
    // A slow poll is shared rather than overlapped.
    this.currentPoll ??= Promise.all([
      this.updatePhones(),
      // Only the page lists the emulators that are off.
      this.watchers.has("page") ? this.updateEmulators() : undefined,
      this.updateSimulators(),
    ])
      .then(() => this.emit())
      .finally(() => {
        this.currentPoll = undefined;
      });
    return this.currentPoll;
  }

  private async updatePhones(): Promise<void> {
    if (!this.tracker) {
      await this.startTracker();
    }
    if (!this.tracker) {
      this.services = [];
      return;
    }
    if (this.adbDevices.some((d) => this.needsAvdName(d))) {
      await this.updateAvdNames(this.adbDevices);
    }
    this.services = await this.listServices();
    // Once Wireless debugging has been off, turning it on again means the user
    // wants the phone back.
    const announced = new Set(
      this.connectServices().map((s) => phoneIdOf(s.instance)),
    );
    for (const id of this.disconnected) {
      if (!announced.has(id)) {
        this.disconnected.delete(id);
      }
    }
    this.reconnectPhones();
  }

  /** adb usually does this by itself, so each address is only tried once. */
  private reconnectPhones(): void {
    const present = new Set(this.adbDevices.map((d) => this.phoneOf(d.serial)));
    for (const { instance, endpoint } of this.connectServices()) {
      const id = phoneIdOf(instance);
      if (
        this.savedName(id) &&
        !present.has(id) &&
        !this.disconnected.has(id) &&
        !this.connecting.has(id) &&
        !this.triedEndpoints.has(endpoint)
      ) {
        this.triedEndpoints.add(endpoint);
        void this.connectPhone(id);
      }
    }
  }

  private async startTracker(): Promise<void> {
    this.adb = await resolveAdbPath();
    if (this.disposed) {
      return;
    }
    if (!this.adb) {
      this.adbProblem = NO_ADB;
      return;
    }

    // Also starts the adb server when it isn't running.
    const tracker = spawn(this.adb, ["track-devices", "-l"], {
      stdio: ["ignore", "pipe", "pipe"],
    });
    this.tracker = tracker;
    let errors = "";
    tracker.stderr.on("data", (chunk: Buffer) => {
      errors = (errors + chunk.toString()).slice(-500);
    });
    tracker.stdout.on(
      "data",
      createTrackReader((text) => {
        this.adbProblem = undefined;
        void this.onAdbDevices(parseAdbDevices(text));
      }),
    );

    // The next poll starts it again, for example after `adb kill-server`.
    const ended = (problem?: string) => {
      if (this.tracker !== tracker) {
        return;
      }
      this.tracker = undefined;
      this.adbProblem = problem && `adb isn't working: ${problem}`;
      void this.onAdbDevices([]);
    };
    tracker.on("error", (error) => ended(error.message));
    tracker.on("exit", (code) =>
      ended(code ? errors.trim().replace(/\s+/g, " ") : undefined),
    );
  }

  private async onAdbDevices(devices: AdbDevice[]): Promise<void> {
    const update = ++this.adbUpdate;
    // Names first, so that a starting emulator isn't briefly listed twice.
    await this.updateAvdNames(devices);
    if (update !== this.adbUpdate || this.disposed) {
      return;
    }

    const previous = new Set(this.adbDevices.map((d) => d.serial));
    this.adbDevices = devices;
    const serials = new Set(devices.map((d) => d.serial));
    for (const serial of this.avdBySerial.keys()) {
      if (!serials.has(serial)) {
        this.avdBySerial.delete(serial);
        this.stopping.delete(serial);
      }
    }
    for (const known of [this.helperBySerial, this.idByAddress]) {
      for (const serial of known.keys()) {
        if (previous.has(serial) && !serials.has(serial)) {
          known.delete(serial);
        }
      }
    }
    for (const device of devices) {
      if (!previous.has(device.serial)) {
        this.disconnected.delete(this.phoneOf(device.serial));
      }
      if (device.state !== "device") {
        continue;
      }
      if (
        !device.serial.startsWith("emulator-") &&
        !this.helperBySerial.has(device.serial)
      ) {
        this.helperBySerial.set(device.serial, undefined);
        void this.checkHelper(device.serial);
      }
      this.starting.delete(this.avdBySerial.get(device.serial) ?? "");
      if (device.serial.includes(CONNECT_SERVICE)) {
        this.rememberPhone(phoneIdOf(device.serial), device.model);
      }
    }
    this.emit();
  }

  private needsAvdName({ serial }: AdbDevice): boolean {
    return serial.startsWith("emulator-") && !this.avdBySerial.has(serial);
  }

  private async updateAvdNames(devices: AdbDevice[]): Promise<void> {
    await Promise.all(
      devices
        .filter((device) => this.needsAvdName(device))
        .map(async ({ serial, state }) => {
          const result = await this.runAdb(["-s", serial, "emu", "avd", "name"]);
          const name = result.stdout.split(/\r?\n/)[0].trim();
          if (result.code === 0 && name) {
            this.avdBySerial.set(serial, name);
            if (state === "device") {
              this.starting.delete(name);
            }
          }
        }),
    );
  }

  private async updateEmulators(): Promise<void> {
    this.emulatorPath = await resolveEmulatorPath();
    if (!this.emulatorPath) {
      this.avds = [];
      return;
    }
    const result = await execCmd(
      this.emulatorPath,
      ["-list-avds"],
      undefined,
      COMMAND_TIMEOUT_MS,
    );
    if (result.code === 0) {
      this.avds = parseAvdNames(result.stdout);
    }
  }

  private async updateSimulators(): Promise<void> {
    if (!IS_MAC) {
      return;
    }
    // Without this check, xcrun can open a dialog offering to install Xcode.
    const xcode = await execCmd("xcode-select", ["-p"]);
    const result =
      xcode.code === 0
        ? await execCmd(
            "xcrun",
            ["simctl", "list", "devices", "available", "--json"],
            undefined,
            COMMAND_TIMEOUT_MS,
          )
        : xcode;
    if (result.code !== 0) {
      this.simulators = [];
      this.simulatorProblem =
        "iOS simulators need Xcode. Install it from the App Store, then open it once.";
      return;
    }
    this.simulators = parseSimulators(result.stdout);
    this.simulatorProblem = undefined;
  }
}

function isWifi(serial: string): boolean {
  return serial.includes(CONNECT_SERVICE) || /:\d+$/.test(serial);
}

/** Xcode 27 replaced Simulator.app with DeviceHub.app, in another folder. */
async function simulatorApp(): Promise<string> {
  const developer = (await execCmd("xcode-select", ["-p"])).stdout.trim();
  const deviceHub = path.join(developer, "..", "Applications", "DeviceHub.app");
  const exists = await fs.stat(deviceHub).catch(() => undefined);
  return exists
    ? deviceHub
    : path.join(developer, "Applications", "Simulator.app");
}

function avdLabel(avd: string): string {
  return avd.replace(/_/g, " ");
}

function adviceFor(state: string, wifi: boolean): string | undefined {
  switch (state) {
    case "device":
    case "connecting":
    case "authorizing":
      return undefined;
    case "unauthorized":
      return "Accept the debugging prompt on your phone";
    case "offline":
      return wifi
        ? "Turn Wireless debugging off and on"
        : "Reconnect the cable";
    case "no permissions":
      return "Your user can't access USB devices. Set up the Android udev rules";
    default:
      return `The phone is in ${state} mode`;
  }
}
