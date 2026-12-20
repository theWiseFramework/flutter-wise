import * as assert from "node:assert";
import { connectUri, parsePhoneMessage } from "../devices/connectCode";
import { helperStatus, installProblem } from "../devices/helperApp";

suite("Phone helper", () => {
  const message = { token: "secret", port: 37001, id: "adb-X1-ab", name: "Pixel 8" };
  const parse = (change: object, token = "secret") =>
    parsePhoneMessage(JSON.stringify({ ...message, ...change }), token);

  test("accepts a phone's message", () => {
    assert.deepStrictEqual(parse({}), message);
    assert.strictEqual(parse({ id: "adb-X1-ab (2)" })?.id, "adb-X1-ab");
    assert.strictEqual(parse({ name: "sdk_phone" })?.name, "sdk phone");
  });

  test("rejects wrong tokens and invalid values", () => {
    assert.strictEqual(parse({ token: "guess!" }), undefined);
    assert.strictEqual(parse({ token: undefined }), undefined);
    // After a code is used, no token is right, not even an empty one.
    assert.strictEqual(parse({ token: "" }, ""), undefined);
    assert.strictEqual(parse({ port: 0 }), undefined);
    assert.strictEqual(parse({ port: "37001" }), undefined);
    assert.strictEqual(parse({ id: "-s other" }), undefined);
    assert.strictEqual(parsePhoneMessage("not json", "secret"), undefined);
    assert.strictEqual(parsePhoneMessage("null", "secret"), undefined);
  });

  test("makes a link that the app can read", () => {
    const uri = connectUri(["10.0.0.2", "192.168.1.2"], 5000, "abc", "Ann's Mac & co.local");
    assert.ok(uri.startsWith("flutterwise://connect?"));
    assert.ok(!uri.includes("+"));
    const query = new URL(uri).searchParams;
    assert.strictEqual(query.get("h"), "10.0.0.2,192.168.1.2");
    assert.strictEqual(query.get("n"), "Ann's Mac & co");
  });

  test("reads the app's version and permission", () => {
    const granted =
      "versionCode=2 minSdk=30\n android.permission.WRITE_SECURE_SETTINGS: granted=true";
    assert.strictEqual(helperStatus(granted, 2), "installed");
    assert.strictEqual(helperStatus(granted, 3), "outdated");
    assert.strictEqual(helperStatus("versionCode=2 minSdk=30", 2), "missing");
    assert.strictEqual(helperStatus("Unable to find package", 2), "missing");
  });

  test("explains installs that fail", () => {
    assert.match(
      installProblem("Failure [INSTALL_FAILED_USER_RESTRICTED: canceled]"),
      /Install via USB/,
    );
    assert.strictEqual(
      installProblem("Failure [INSTALL_FAILED_INSUFFICIENT_STORAGE]"),
      "INSTALL_FAILED_INSUFFICIENT_STORAGE",
    );
  });
});
