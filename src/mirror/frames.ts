import type { Size } from "./protocol";

/**
 * A device to draw around the screen, held upright. Sizes are in millimetres,
 * measured from the top left of the body. To add a device, add an entry to
 * FRAMES: everything else follows from it. Draw it from its measurements, and
 * leave out logos and other people's artwork.
 */
export type DeviceFrame = {
  id: string;
  name: string;
  /** Chosen by itself for devices whose name matches. */
  matches?: RegExp;
  body: Size & { radius: number; color: string };
  /** In the middle of the body. */
  screen: Size & { radius: number };
  camera?: { x: number; y: number; diameter: number };
  buttons: { side: "left" | "right"; top: number; length: number }[];
};

export const FRAMES: DeviceFrame[] = [
  {
    // For any device, so it has no camera and only slightly round corners:
    // those could cover something on a screen it wasn't made for.
    id: "phone",
    name: "Phone",
    body: { width: 72, height: 155, radius: 7, color: "#3c4046" },
    screen: { width: 66.5, height: 147.8, radius: 3.2 },
    buttons: [
      { side: "right", top: 42, length: 10 },
      { side: "right", top: 57, length: 20 },
    ],
  },
  {
    id: "galaxy-s24-ultra",
    name: "Galaxy S24 Ultra",
    matches: /\bSM.S928/i,
    body: { width: 79, height: 162.3, radius: 4.5, color: "#8d8a84" },
    screen: { width: 72.9, height: 157.9, radius: 1 },
    camera: { x: 39.5, y: 4.6, diameter: 2.6 },
    buttons: [
      { side: "right", top: 37, length: 19 },
      { side: "right", top: 64, length: 11 },
    ],
  },
  {
    id: "galaxy-s24",
    name: "Galaxy S24",
    matches: /\bSM.S921/i,
    body: { width: 70.6, height: 147, radius: 10.5, color: "#55565c" },
    screen: { width: 66, height: 143, radius: 8.6 },
    camera: { x: 35.3, y: 5.6, diameter: 3 },
    buttons: [
      { side: "right", top: 36, length: 17 },
      { side: "right", top: 59, length: 10 },
    ],
  },
  {
    id: "pixel-9",
    name: "Pixel 9",
    matches: /^Pixel 9$/i,
    body: { width: 72, height: 152.8, radius: 13, color: "#4a4d50" },
    screen: { width: 65.5, height: 147, radius: 10 },
    camera: { x: 36, y: 8.3, diameter: 4 },
    buttons: [
      { side: "right", top: 42, length: 9 },
      { side: "right", top: 58, length: 20 },
    ],
  },
  {
    id: "pixel-tablet",
    name: "Pixel Tablet",
    matches: /^Pixel Tablet$/i,
    body: { width: 169, height: 258, radius: 13, color: "#b9b8b0" },
    screen: { width: 147.4, height: 235.9, radius: 4 },
    // At the top when the tablet is held sideways.
    camera: { x: 163.6, y: 129, diameter: 2.6 },
    buttons: [
      { side: "right", top: 16, length: 11 },
      { side: "right", top: 32, length: 20 },
    ],
  },
];

export const DEFAULT_FRAME = FRAMES[0];

export function frameFor(deviceName: string): DeviceFrame {
  return FRAMES.find((f) => f.matches?.test(deviceName)) ?? DEFAULT_FRAME;
}

export type Drawing = Size & {
  /** Where the video goes. */
  screen: Size & { x: number; y: number; radius: number };
  /** SVG markup for behind the video and for on top of it. */
  back?: string;
  front?: string;
};

/** Space around the body, for the buttons that stick out of it. */
const MARGIN = 1.2;
const RIM = 0.9;

/**
 * Draws a frame for a video. The body is made longer or shorter where needed,
 * so the video always fits exactly.
 */
export function drawFrame(frame: DeviceFrame | undefined, video: Size): Drawing {
  if (!frame) {
    return { ...video, screen: { x: 0, y: 0, ...video, radius: 0 } };
  }

  const sideways = video.width > video.height;
  const ratio =
    Math.max(video.width, video.height) / Math.min(video.width, video.height);
  const screen = {
    width: frame.screen.width,
    height: frame.screen.width * ratio,
    radius: frame.screen.radius,
  };
  const body = {
    ...frame.body,
    height: frame.body.height - frame.screen.height + screen.height,
  };
  const size = {
    width: body.width + 2 * MARGIN,
    height: body.height + 2 * MARGIN,
  };
  const x = (size.width - screen.width) / 2;
  const y = (size.height - screen.height) / 2;

  const rect = (
    left: number,
    top: number,
    width: number,
    height: number,
    radius: number,
    fill: string,
  ) =>
    `<rect x="${n(left)}" y="${n(top)}" width="${n(width)}" height="${n(height)}" rx="${n(radius)}" fill="${fill}"/>`;
  const back = [
    '<defs><linearGradient id="rim" x1="0" x2="1" y1="0" y2="0">',
    '<stop offset="0" stop-color="#fff" stop-opacity=".35"/>',
    '<stop offset=".04" stop-color="#fff" stop-opacity="0"/>',
    '<stop offset=".96" stop-color="#000" stop-opacity="0"/>',
    '<stop offset="1" stop-color="#000" stop-opacity=".35"/>',
    "</linearGradient></defs>",
    ...frame.buttons.map(({ side, top, length }) =>
      rect(
        side === "left" ? MARGIN - 0.7 : size.width - MARGIN - 0.7,
        MARGIN + top,
        1.4,
        length,
        0.5,
        body.color,
      ),
    ),
    rect(MARGIN, MARGIN, body.width, body.height, body.radius, body.color),
    rect(MARGIN, MARGIN, body.width, body.height, body.radius, "url(#rim)"),
    rect(
      MARGIN + RIM,
      MARGIN + RIM,
      body.width - 2 * RIM,
      body.height - 2 * RIM,
      body.radius - RIM,
      "#08090a",
    ),
  ].join("");
  const { camera } = frame;
  const front = camera
    ? `<circle cx="${n(MARGIN + camera.x)}" cy="${n(MARGIN + camera.y)}" r="${n(camera.diameter / 2)}" fill="#000"/>` +
      `<circle cx="${n(MARGIN + camera.x)}" cy="${n(MARGIN + camera.y)}" r="${n(camera.diameter / 5)}" fill="#16202e"/>`
    : "";

  // Turned to the left, so the top of the phone is on the left.
  const outer = sideways ? { width: size.height, height: size.width } : size;
  const svg = (content: string) =>
    `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${n(outer.width)} ${n(outer.height)}">` +
    (sideways
      ? `<g transform="translate(0 ${n(size.width)}) rotate(-90)">${content}</g>`
      : content) +
    "</svg>";
  return {
    ...outer,
    screen: sideways
      ? { x: y, y: x, width: screen.height, height: screen.width, radius: screen.radius }
      : { x, y, ...screen },
    back: svg(back),
    front: svg(front),
  };
}

function n(value: number): string {
  return String(Math.round(value * 100) / 100);
}
