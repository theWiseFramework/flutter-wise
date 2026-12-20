export type ActiveDevice = {
  kind: "usb" | "wifi" | "emulator" | "simulator";
  /** adb serial or simulator UDID. An emulator with no serial yet has its AVD name. */
  id: string;
  name: string;
  state: "ready" | "starting" | "stopping" | "attention";
  /** What the user should do, when `state` is "attention". */
  advice?: string;
};

/** An emulator or simulator that can be started. */
export type VirtualDevice = {
  id: string;
  name: string;
  detail?: string;
  state: "off" | "starting" | "ready" | "stopping";
};

/** A phone that was paired before and is on the network, but isn't connected. */
export type NearbyPhone = { id: string; name: string; connecting: boolean };

/** A connected phone, and whether it has the helper app. */
export type HelperPhone = {
  id: string;
  name: string;
  helper: "missing" | "outdated" | "installed" | "installing";
};

export type DevicesSnapshot = {
  active: ActiveDevice[];
  /** Leaves out phones that haven't been checked yet. */
  helperPhones: HelperPhone[];
  nearby: NearbyPhone[];
  emulators: VirtualDevice[];
  /** Undefined where simulators can't exist, so the section is hidden. */
  simulators?: VirtualDevice[];
  adbProblem?: string;
  emulatorProblem?: string;
  simulatorProblem?: string;
};

export type PairingState = {
  step: "waiting" | "pairing" | "connecting" | "done" | "error";
  text: string;
  /** SVG markup, while there is a code to scan. */
  qr?: string;
};

export type AddDeviceMessage =
  | { type: "ready" }
  | { type: "pairAgain" | "showCode" | "hideCode" }
  | { type: "installHelper"; id: string }
  | { type: "connect"; id: string }
  | { type: "startEmulator" | "stopEmulator"; id: string }
  | { type: "startSimulator" | "stopSimulator"; id: string };
