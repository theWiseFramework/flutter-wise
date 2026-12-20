import * as assert from "node:assert";
import {
  deleteMessage,
  localeOf,
  messageKeys,
  parseL10nYaml,
  placeholderProblems,
  placeholdersOf,
  renameMessage,
  setDescription,
  setMessage,
} from "../translations/arb";

suite("ARB translations", () => {
  test("locale from @@locale or file name", () => {
    assert.strictEqual(localeOf("app_fr.arb", { "@@locale": "fr_CA" }), "fr_CA");
    assert.strictEqual(localeOf("app_en_US.arb", {}), "en_US");
    assert.strictEqual(localeOf("intl_sw.arb", {}), "sw");
    assert.strictEqual(localeOf("app_zh_Hant.arb", {}), "zh_Hant");
  });

  test("message keys skip metadata", () => {
    assert.deepStrictEqual(messageKeys({ "@@locale": "en", hello: "Hi", "@hello": {} }), ["hello"]);
  });

  test("placeholders, including plurals and quotes", () => {
    assert.deepStrictEqual(placeholdersOf("Hello {name}, you have {count}"), ["name", "count"]);
    assert.deepStrictEqual(placeholdersOf("{count, plural, =0{No {thing}} other{{count} items}}"), ["count"]);
    assert.deepStrictEqual(placeholdersOf("Use '{braces}' and {real}"), ["real"]);
    assert.deepStrictEqual(placeholderProblems("Hi {name}", "Salut {nom}"), { missing: ["name"], extra: ["nom"] });
  });

  test("new keys follow the template's order", () => {
    const fr = { "@@locale": "fr", a: "A", "@a": { description: "x" }, c: "C" };
    const result = setMessage(fr, "b", "B", ["a", "b", "c"]);
    assert.deepStrictEqual(Object.keys(result), ["@@locale", "a", "@a", "b", "c"]);
    const first = setMessage({ "@@locale": "fr", c: "C" }, "a", "A", ["a", "b", "c"]);
    assert.deepStrictEqual(Object.keys(first), ["@@locale", "a", "c"]);
  });

  test("rename and delete carry metadata", () => {
    const values = { hi: "Hi", "@hi": { description: "Greeting" }, bye: "Bye" };
    assert.deepStrictEqual(Object.keys(renameMessage(values, "hi", "hello")), ["hello", "@hello", "bye"]);
    assert.deepStrictEqual(deleteMessage(values, "hi"), { bye: "Bye" });
  });

  test("descriptions", () => {
    const added = setDescription({ hi: "Hi", bye: "Bye" }, "hi", "Greeting");
    assert.deepStrictEqual(Object.keys(added), ["hi", "@hi", "bye"]);
    const kept = setDescription({ hi: "Hi", "@hi": { description: "x", placeholders: {} } }, "hi", "");
    assert.deepStrictEqual(kept["@hi"], { placeholders: {} });
    assert.deepStrictEqual(setDescription({ hi: "Hi", "@hi": { description: "x" } }, "hi", ""), { hi: "Hi" });
  });

  test("l10n.yaml", () => {
    assert.deepStrictEqual(parseL10nYaml("arb-dir: lib/i18n\ntemplate-arb-file: intl_en.arb # main\n"), {
      arbDir: "lib/i18n",
      templateFile: "intl_en.arb",
    });
    assert.deepStrictEqual(parseL10nYaml(""), { arbDir: "lib/l10n", templateFile: "app_en.arb" });
  });
});
