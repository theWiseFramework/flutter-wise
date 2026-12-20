import { randomBytes } from "node:crypto";
import qrcode from "qrcode-generator";

/** Returns SVG markup. The page adds the white margin that scanners need. */
export function qrSvg(text: string): string {
  const qr = qrcode(0, "M");
  qr.addData(text);
  qr.make();
  return qr.createSvgTag({ cellSize: 4, margin: 0, scalable: true });
}

export function randomText(length: number): string {
  // 32 characters, so that every byte maps evenly.
  const alphabet = "abcdefghijkmnpqrstuvwxyz23456789";
  return Array.from(randomBytes(length), (b) => alphabet[b % 32]).join("");
}
