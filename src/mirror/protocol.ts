/**
 * What scrcpy's server and its client say to each other. This isn't a stable
 * protocol: it matches the copy of the server in assets/scrcpy, so check it
 * against scrcpy's source whenever that copy is updated.
 */
export const SERVER_VERSION = "5.0.1";

export type Size = { width: number; height: number };

// --- From the phone ---------------------------------------------------------

export type VideoEvent =
  /** The size of the frames that follow, sent first and after each rotation. */
  | { type: "size"; size: Size }
  /** Needed to decode the frames that follow. */
  | { type: "config"; data: Buffer }
  | { type: "frame"; key: boolean; timestamp: number; data: Buffer };

const HEADER_LENGTH = 12;
const FLAG_SESSION = 0x80000000;
const FLAG_CONFIG = 0x40000000;
const FLAG_KEY = 0x20000000;

/** Reads the video stream, however it is split into chunks. */
export function createVideoReader(
  onEvent: (event: VideoEvent) => void,
): (chunk: Buffer) => void {
  const codecLength = 4;
  let codecRead = false;
  let chunks: Buffer[] = [];
  let length = 0;
  let needed = codecLength;

  return (chunk) => {
    chunks.push(chunk);
    length += chunk.length;
    if (length < needed) {
      return; // Joining on every chunk would copy large frames many times.
    }

    let data = Buffer.concat(chunks);
    for (;;) {
      if (!codecRead) {
        needed = codecLength;
        if (data.length < needed) {
          break;
        }
        codecRead = true;
        data = data.subarray(codecLength);
        continue;
      }

      needed = HEADER_LENGTH;
      if (data.length < needed) {
        break;
      }
      const flags = data.readUInt32BE(0);
      if (flags & FLAG_SESSION) {
        const size = { width: data.readUInt32BE(4), height: data.readUInt32BE(8) };
        data = data.subarray(HEADER_LENGTH);
        onEvent({ type: "size", size });
        continue;
      }

      needed += data.readUInt32BE(8);
      if (data.length < needed) {
        break;
      }
      const packet = data.subarray(HEADER_LENGTH, needed);
      if (flags & FLAG_CONFIG) {
        onEvent({ type: "config", data: packet });
      } else {
        onEvent({
          type: "frame",
          key: Boolean(flags & FLAG_KEY),
          timestamp: (flags & 0x1fffffff) * 2 ** 32 + data.readUInt32BE(4),
          data: packet,
        });
      }
      data = data.subarray(needed);
    }
    chunks = [data];
    length = data.length;
  };
}

/** The codec name that browsers want, such as "avc1.640028". */
export function codecName(config: Buffer): string | undefined {
  // The three bytes after the start code and type of the first parameter set.
  for (let i = 0; i + 6 < config.length; i++) {
    if (config.readUIntBE(i, 3) === 1 && (config[i + 3] & 0x1f) === 7) {
      return `avc1.${config.toString("hex", i + 4, i + 7)}`;
    }
  }
  return undefined;
}

/** Reads the text the phone's clipboard holds, sent after `copyMessage`. */
export function createClipboardReader(
  onText: (text: string) => void,
): (chunk: Buffer) => void {
  let data: Buffer = Buffer.alloc(0);
  return (chunk) => {
    data = Buffer.concat([data, chunk]);
    while (data.length >= 5 && data[0] === 0) {
      const end = 5 + data.readUInt32BE(1);
      if (data.length < end) {
        return;
      }
      onText(data.toString("utf8", 5, end));
      data = data.subarray(end);
    }
  };
}

// --- To the phone -----------------------------------------------------------

export const ACTION = { down: 0, up: 1, move: 2 } as const;
export type Action = keyof typeof ACTION;

/** Android's KeyEvent.KEYCODE_ values. */
export const KEYS = {
  home: 3,
  back: 4,
  volumeUp: 24,
  volumeDown: 25,
  power: 26,
  recents: 187,
  arrowUp: 19,
  arrowDown: 20,
  arrowLeft: 21,
  arrowRight: 22,
  enter: 66,
  backspace: 67,
  pageUp: 92,
  pageDown: 93,
  escape: 111,
  delete: 112,
  moveHome: 122,
  moveEnd: 123,
} as const;
export type Key = keyof typeof KEYS;

/** A position on the screen, from 0 to 1 in each direction. */
export type Point = { x: number; y: number };

const MAX_TEXT_BYTES = 300;

export function keyMessage(key: Key): Buffer {
  return Buffer.concat(
    [ACTION.down, ACTION.up].map((action) => {
      const message = Buffer.alloc(14);
      message[0] = 0;
      message[1] = action;
      message.writeUInt32BE(KEYS[key], 2);
      return message;
    }),
  );
}

export function textMessages(text: string): Buffer[] {
  const messages: Buffer[] = [];
  let part = "";
  const flush = () => {
    if (part) {
      messages.push(Buffer.concat([Buffer.from([1]), sized(part)]));
      part = "";
    }
  };
  for (const character of text) {
    if (Buffer.byteLength(part + character) > MAX_TEXT_BYTES) {
      flush();
    }
    part += character;
  }
  flush();
  return messages;
}

export function touchMessage(action: Action, point: Point, video: Size): Buffer {
  const message = Buffer.alloc(32);
  message[0] = 2;
  message[1] = ACTION[action];
  message.writeBigInt64BE(-2n, 2); // A finger, rather than a mouse.
  writePosition(message, 10, point, video);
  message.writeUInt16BE(action === "up" ? 0 : 0xffff, 22); // Pressure
  return message;
}

/** The amounts are in wheel steps. Positive is right and up. */
export function scrollMessage(
  point: Point,
  video: Size,
  horizontal: number,
  vertical: number,
): Buffer {
  const message = Buffer.alloc(21);
  message[0] = 3;
  writePosition(message, 1, point, video);
  message.writeInt16BE(fixedPoint(horizontal / 16), 13);
  message.writeInt16BE(fixedPoint(vertical / 16), 15);
  return message;
}

/** Presses Copy on the phone, then asks for what it copied. */
export function copyMessage(): Buffer {
  return Buffer.from([8, 1]);
}

/** Puts text on the phone's clipboard, then presses Paste. */
export function pasteMessage(text: string): Buffer {
  const head = Buffer.alloc(10); // Type, then a sequence number we don't use.
  head[0] = 9;
  head[9] = 1;
  return Buffer.concat([head, sized(text)]);
}

export function rotateMessage(): Buffer {
  return Buffer.from([11]);
}

function sized(text: string): Buffer {
  const bytes = Buffer.from(text);
  const length = Buffer.alloc(4);
  length.writeUInt32BE(bytes.length);
  return Buffer.concat([length, bytes]);
}

function writePosition(
  message: Buffer,
  offset: number,
  { x, y }: Point,
  { width, height }: Size,
): void {
  const pixel = (value: number, size: number) =>
    Math.min(size - 1, Math.max(0, Math.floor(value * size)));
  message.writeInt32BE(pixel(x, width), offset);
  message.writeInt32BE(pixel(y, height), offset + 4);
  message.writeUInt16BE(width, offset + 8);
  message.writeUInt16BE(height, offset + 10);
}

function fixedPoint(value: number): number {
  return Math.min(0x7fff, Math.max(-0x8000, Math.round(value * 0x8000)));
}
