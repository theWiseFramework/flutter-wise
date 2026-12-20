/** Readers for the output of adb, emulator and simctl. No side effects. */

export type AdbDevice = {
  serial: string;
  state: string;
  model?: string;
};

export type MdnsService = {
  instance: string;
  type: string;
  endpoint: string;
};

export type Simulator = {
  udid: string;
  name: string;
  /** For example "iOS 26.5". */
  runtime: string;
  state: string;
};

export const PAIRING_SERVICE = "_adb-tls-pairing._tcp";
export const CONNECT_SERVICE = "_adb-tls-connect._tcp";

const ADB_STATES =
  "device|offline|unauthorized|authorizing|connecting|no permissions|recovery|sideload|rescue|bootloader|host|detached";
// A wireless serial can contain spaces, such as "adb-X-Y (2)._adb-tls-connect._tcp".
const DEVICE_LINE = new RegExp(`^(.+?)\\s+(${ADB_STATES})(?=\\s|$)(.*)$`);

export function parseAdbDevices(text: string): AdbDevice[] {
  return text.split(/\r?\n/).flatMap((line) => {
    const match = DEVICE_LINE.exec(line.trim());
    if (!match) {
      return [];
    }
    const model = /\smodel:(\S+)/.exec(match[3])?.[1].replace(/_/g, " ");
    return [{ serial: match[1], state: match[2], model }];
  });
}

/**
 * `adb track-devices` sends the whole list on each change, as four hex digits
 * giving the byte length and then the text. Chunks can split anywhere.
 */
export function createTrackReader(
  onList: (text: string) => void,
): (chunk: Buffer) => void {
  let pending: Buffer = Buffer.alloc(0);
  return (chunk) => {
    pending = Buffer.concat([pending, chunk]);
    while (pending.length >= 4) {
      const end = 4 + parseInt(pending.toString("latin1", 0, 4), 16);
      if (Number.isNaN(end)) {
        pending = Buffer.alloc(0);
        return;
      }
      if (pending.length < end) {
        return;
      }
      const text = pending.toString("utf8", 4, end);
      pending = pending.subarray(end);
      onList(text);
    }
  };
}

export function parseMdnsServices(text: string): MdnsService[] {
  return text.split(/\r?\n/).flatMap((line) => {
    const match = /^(.+?)\s+(_adb[\w-]*\._tcp)\.?\s+(\S+)$/.exec(line.trim());
    return match
      ? [{ instance: match[1], type: match[2], endpoint: match[3] }]
      : [];
  });
}

/** The phone's stable ID, shared by its serial, service name and pairing result. */
export function phoneIdOf(serialOrInstance: string): string {
  return serialOrInstance
    .replace(/\._adb-tls-connect\._tcp\.?$/, "")
    .replace(/ \(\d+\)$/, "");
}

export function parsePairResult(text: string): {
  paired: boolean;
  phoneId?: string;
} {
  return {
    paired: /successfully paired/i.test(text),
    phoneId: /\[guid=([^\]]+)\]/.exec(text)?.[1],
  };
}

/** `adb connect` exits with 0 even when it fails, so only its text can tell. */
export function isConnected(text: string): boolean {
  return /^(already )?connected to /im.test(text);
}

export function parseAvdNames(text: string): string[] {
  // AVD names can't contain spaces or "|", unlike the log lines mixed in.
  return text
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter((line) => /^[\w.-]+$/.test(line));
}

export function parseSimulators(json: string): Simulator[] {
  const { devices } = JSON.parse(json) as {
    devices: Record<string, { udid: string; name: string; state: string }[]>;
  };
  return Object.entries(devices)
    .flatMap(([runtimeId, list]) => {
      // Flutter doesn't run on watchOS, tvOS or visionOS.
      const version = /\.iOS-([\d-]+)$/.exec(runtimeId)?.[1];
      const runtime = `iOS ${version?.replace(/-/g, ".")}`;
      return version
        ? list.map(({ udid, name, state }) => ({ udid, name, state, runtime }))
        : [];
    })
    .sort((a, b) =>
      b.runtime.localeCompare(a.runtime, undefined, { numeric: true }),
    );
}
