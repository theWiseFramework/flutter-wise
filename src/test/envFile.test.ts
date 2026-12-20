import * as assert from "node:assert";
import {
  coerceValue,
  compareEnvNames,
  deleteKey,
  detectIndent,
  looksSecret,
  parseEnv,
  renameKey,
  stringifyEnv,
  unionKeys,
} from "../env/envFile";

suite("env files", () => {
  test("parses an object and keeps its indent", () => {
    const parsed = parseEnv('{\n    "A": 1\n}\n');
    assert.ok(parsed.ok);
    assert.deepStrictEqual(parsed.values, { A: 1 });
    assert.strictEqual(parsed.indent, 4);
    assert.strictEqual(detectIndent('{\n\t"A": 1\n}'), "\t");
  });

  test("an empty file is an empty env", () => {
    assert.deepStrictEqual(parseEnv("  \n"), { ok: true, values: {}, indent: 2 });
  });

  test("rejects invalid JSON and non-objects", () => {
    assert.strictEqual(parseEnv("{").ok, false);
    assert.strictEqual(parseEnv("[1]").ok, false);
    assert.strictEqual(parseEnv('"x"').ok, false);
  });

  test("keeps a value's type when the text still fits it", () => {
    assert.strictEqual(coerceValue("42", 1), 42);
    assert.strictEqual(coerceValue("abc", 1), "abc");
    assert.strictEqual(coerceValue("false", true), false);
    assert.strictEqual(coerceValue("yes", true), "yes");
    assert.strictEqual(coerceValue("42", "1"), "42");
    assert.strictEqual(coerceValue("7", undefined), "7");
    assert.deepStrictEqual(coerceValue("[1,2]", [0]), [1, 2]);
  });

  test("renames a key in place", () => {
    const renamed = renameKey({ A: 1, B: 2, C: 3 }, "B", "X");
    assert.deepStrictEqual(Object.keys(renamed), ["A", "X", "C"]);
    assert.strictEqual(renamed.X, 2);
  });

  test("deletes a key and writes with a trailing newline", () => {
    assert.strictEqual(
      stringifyEnv(deleteKey({ A: 1, B: 2 }, "A"), 2),
      '{\n  "B": 2\n}\n',
    );
  });

  test("unions keys in first-seen order", () => {
    assert.deepStrictEqual(unionKeys([{ A: 1, B: 1 }, { C: 1, A: 1 }]), ["A", "B", "C"]);
  });

  test("spots secret-looking keys", () => {
    for (const key of ["API_KEY", "apiKey", "STRIPE_SECRET", "authToken", "DB_PASSWORD", "key"]) {
      assert.ok(looksSecret(key), key);
    }
    for (const key of ["BASE_URL", "KEYBOARD_LAYOUT", "MONKEY_COUNT", "FLAVOR"]) {
      assert.ok(!looksSecret(key), key);
    }
  });

  test("orders environments dev, staging, prod", () => {
    assert.deepStrictEqual(
      ["prod", "alpha", "staging", "dev"].sort(compareEnvNames),
      ["dev", "staging", "prod", "alpha"],
    );
  });
});
