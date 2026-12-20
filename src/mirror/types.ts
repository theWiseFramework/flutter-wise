import type { Drawing } from "./frames";
import type { Action, Key } from "./protocol";
import type { Frame } from "./session";


/** From the page. Positions are from 0 to 1 across the video. */
export type MirrorMessage =
  | { type: "ready" | "reconnect" | "rotate" | "screenshot" | "frame" }
  | { type: "touch"; action: Action; x: number; y: number }
  | { type: "scroll"; x: number; y: number; horizontal: number; vertical: number }
  | { type: "key"; key: Key }
  | { type: "text"; text: string }
  | { type: "copy" | "paste" }
  | { type: "problem"; text: string }
  /** Undefined if the picture couldn't be made. */
  | { type: "framed"; data?: Uint8Array };

/** To the page. */
export type MirrorUpdate =
  | { type: "status"; text: string; canReconnect?: boolean }
  | { type: "drawing"; drawing: Drawing }
  | ({ type: "video" } & Frame)
  /** Asks for a full-size screenshot to be put in the current frame. */
  | { type: "compose"; data: Uint8Array };
