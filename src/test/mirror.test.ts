import * as assert from "node:assert";
import { drawFrame, frameFor, FRAMES } from "../mirror/frames";
import {
  codecName,
  createClipboardReader,
  createVideoReader,
  keyMessage,
  pasteMessage,
  scrollMessage,
  textMessages,
  touchMessage,
  type VideoEvent,
} from "../mirror/protocol";

suite("Mirror", () => {
  const video = { width: 720, height: 1600 };
  const hex = (text: string) => Buffer.from(text.replace(/\s/g, ""), "hex");

  test("reads the video stream from chunks of any size", () => {
    const stream = hex(
      "68323634" + // Codec
        "80000000 000002d0 00000640" + // Size
        "4000000000000000 00000002 aabb" + // Config
        "2000000100000005 00000003 010203" + // Key frame
        "0000000000000007 00000001 04",
    );
    const expected: VideoEvent[] = [
      { type: "size", size: video },
      { type: "config", data: hex("aabb") },
      { type: "frame", key: true, timestamp: 2 ** 32 + 5, data: hex("010203") },
      { type: "frame", key: false, timestamp: 7, data: hex("04") },
    ];
    for (const length of [1, 5, 13, stream.length]) {
      const events: VideoEvent[] = [];
      const read = createVideoReader((event) => events.push(event));
      for (let i = 0; i < stream.length; i += length) {
        read(stream.subarray(i, i + length));
      }
      assert.deepStrictEqual(events, expected, `chunks of ${length}`);
    }
  });

  test("names the codec", () => {
    assert.strictEqual(codecName(hex("00000001 6764002a ac")), "avc1.64002a");
    assert.strictEqual(codecName(hex("00000001 68ee3c80 00")), undefined);
  });

  test("reads the clipboard", () => {
    const texts: string[] = [];
    const read = createClipboardReader((text) => texts.push(text));
    const message = hex("00 00000003 c3a961 00 00000001 62");
    read(message.subarray(0, 4));
    read(message.subarray(4));
    assert.deepStrictEqual(texts, ["éa", "b"]);
  });

  test("writes touches and scrolling inside the screen", () => {
    assert.strictEqual(
      touchMessage("down", { x: 0.5, y: 1 }, video).toString("hex"),
      "0200fffffffffffffffe000001680000063f02d00640ffff0000000000000000",
    );
    assert.strictEqual(
      scrollMessage({ x: 0, y: 0 }, video, 0, -1).toString("hex"),
      "03000000000000000002d006400000f80000000000",
    );
    // Far more than the format can hold.
    assert.strictEqual(
      scrollMessage({ x: 0, y: 0 }, video, 99, -99).toString("hex", 13, 17),
      "7fff8000",
    );
  });

  test("writes keys and text", () => {
    assert.strictEqual(
      keyMessage("back").toString("hex"),
      "0000000000040000000000000000" + "0001000000040000000000000000",
    );
    assert.strictEqual(textMessages("hi")[0].toString("hex"), "01000000026869");
    assert.deepStrictEqual(
      textMessages("é".repeat(151)).map((m) => m.length),
      [305, 7],
    );
    assert.strictEqual(
      pasteMessage("a").toString("hex"),
      "09" + "0000000000000000" + "01" + "00000001" + "61",
    );
  });

  test("picks a frame by device name", () => {
    assert.strictEqual(frameFor("SM S928B").id, "galaxy-s24-ultra");
    assert.strictEqual(frameFor("Pixel 9").id, "pixel-9");
    assert.strictEqual(frameFor("Pixel 9 Pro").id, "phone");
    assert.strictEqual(new Set(FRAMES.map((f) => f.id)).size, FRAMES.length);
  });

  test("every frame fits every video without stretching it", () => {
    const sideways = { width: 1600, height: 720 };
    for (const frame of [undefined, ...FRAMES]) {
      for (const size of [video, sideways, { width: 1200, height: 1600 }]) {
        const { screen, ...drawing } = drawFrame(frame, size);
        const ratio = screen.width / screen.height;
        assert.ok(Math.abs(ratio - size.width / size.height) < 1e-9);
        assert.ok(screen.x >= 0 && screen.x + screen.width <= drawing.width);
        assert.ok(screen.y >= 0 && screen.y + screen.height <= drawing.height);
      }
    }
  });
});
