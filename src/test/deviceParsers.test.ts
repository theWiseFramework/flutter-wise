import * as assert from "node:assert";
import {
  createTrackReader,
  isConnected,
  parseAdbDevices,
  parseAvdNames,
  parseMdnsServices,
  parsePairResult,
  parseSimulators,
  phoneIdOf,
} from "../devices/parsers";

suite("Device parsers", () => {
  test("reads adb devices in every state", () => {
    const text = [
      "List of devices attached",
      "R5CT1234567            device usb:1-1 product:dm1q model:SM_S911B device:dm1q transport_id:3",
      "0A041JEC201234         unauthorized usb:1-2 transport_id:4",
      "emulator-5554\toffline transport_id:5",
      "FA123 no permissions (missing udev rules?); see [http://developer.android.com]",
      "",
    ].join("\r\n");
    assert.deepStrictEqual(parseAdbDevices(text), [
      { serial: "R5CT1234567", state: "device", model: "SM S911B" },
      { serial: "0A041JEC201234", state: "unauthorized", model: undefined },
      { serial: "emulator-5554", state: "offline", model: undefined },
      { serial: "FA123", state: "no permissions", model: undefined },
    ]);
  });

  test("reads wireless serials that contain spaces", () => {
    const serial = "adb-39AX05-vWgJpq (2)._adb-tls-connect._tcp";
    const [device] = parseAdbDevices(`${serial} device model:Pixel_8`);
    assert.strictEqual(device.serial, serial);
    assert.strictEqual(phoneIdOf(serial), "adb-39AX05-vWgJpq");
  });

  test("reassembles track-devices lists from split chunks", () => {
    const lists: string[] = [];
    const read = createTrackReader((text) => lists.push(text));
    const body = "caf\u00e9 device\n";
    const size = Buffer.byteLength(body).toString(16).padStart(4, "0");
    for (const byte of Buffer.from(`0000${size}${body}0000`)) {
      read(Buffer.from([byte]));
    }
    assert.deepStrictEqual(lists, ["", body, ""]);
  });

  test("reads mDNS services and skips the header", () => {
    const text =
      "List of discovered mdns services\n" +
      "studio-abc\t_adb-tls-pairing._tcp\t192.168.1.5:45999\n" +
      "adb-X-Y (2)\t_adb-tls-connect._tcp.\t192.168.1.5:45998\n\n";
    assert.deepStrictEqual(parseMdnsServices(text), [
      {
        instance: "studio-abc",
        type: "_adb-tls-pairing._tcp",
        endpoint: "192.168.1.5:45999",
      },
      {
        instance: "adb-X-Y (2)",
        type: "_adb-tls-connect._tcp",
        endpoint: "192.168.1.5:45998",
      },
    ]);
  });

  test("tells success from failure by the text of pair and connect", () => {
    assert.deepStrictEqual(
      parsePairResult("Successfully paired to 192.168.1.5:41915 [guid=adb-X-Y]"),
      { paired: true, phoneId: "adb-X-Y" },
    );
    assert.strictEqual(
      parsePairResult("Failed: Wrong password or connection was dropped.").paired,
      false,
    );
    assert.ok(isConnected("connected to 192.168.1.5:5555"));
    assert.ok(isConnected("already connected to 192.168.1.5:5555"));
    assert.ok(
      !isConnected("failed to connect to '127.0.0.1:1': Connection refused"),
    );
  });

  test("ignores log lines among AVD names", () => {
    assert.deepStrictEqual(
      parseAvdNames(
        "INFO    | Storing crashdata in: /tmp/x, detection is enabled\nMedium_Phone\nPixel_10a\n",
      ),
      ["Medium_Phone", "Pixel_10a"],
    );
  });

  test("keeps only iOS simulators, newest first", () => {
    const device = (name: string) => [{ udid: name, name, state: "Shutdown" }];
    const runtime = "com.apple.CoreSimulator.SimRuntime.";
    const json = JSON.stringify({
      devices: {
        [`${runtime}iOS-9-3`]: device("old"),
        [`${runtime}watchOS-26-0`]: device("watch"),
        [`${runtime}iOS-26-5`]: device("new"),
      },
    });
    assert.deepStrictEqual(
      parseSimulators(json).map((s) => [s.name, s.runtime]),
      [
        ["new", "iOS 26.5"],
        ["old", "iOS 9.3"],
      ],
    );
  });
});
