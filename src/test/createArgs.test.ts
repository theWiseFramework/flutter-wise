import * as assert from "node:assert";
import * as path from "node:path";
import {
  buildCreateCommand,
  formatCommand,
  parseExtraArgs,
  type NewProjectForm,
} from "../newProject/createArgs";

const base: NewProjectForm = {
  folder: "/projects",
  folderName: "my_app",
  projectName: "",
  description: "",
  appId: "",
  template: "app",
  platforms: ["android", "ios"],
  androidLanguage: "",
  iosLanguage: "",
  extraArgs: "",
};
const target = path.join("/projects", "my_app");
const build = (changes: Partial<NewProjectForm> = {}) =>
  buildCreateCommand({ ...base, ...changes });

suite("flutter create command", () => {
  test("default form", () => {
    const { errors, args } = build();
    assert.deepStrictEqual(errors, {});
    assert.deepStrictEqual(args, [
      "create",
      "--platforms",
      "android,ios",
      target,
    ]);
  });

  test("app ID sets the org and project name", () => {
    const { errors, args } = build({ appId: "com.acme.shop" });
    assert.deepStrictEqual(errors, {});
    assert.deepStrictEqual(args.slice(3, -1), [
      "--org",
      "com.acme",
      "--project-name",
      "shop",
    ]);
  });

  test("templates", () => {
    assert.ok(build({ template: "empty" }).args.includes("--empty"));
    assert.ok(!build({ template: "empty" }).args.includes("--template"));
    for (const template of ["module", "package"]) {
      assert.deepStrictEqual(build({ template }).args, [
        "create",
        "--template",
        template,
        target,
      ]);
    }
    assert.ok(
      !build({ template: "plugin_ffi", androidLanguage: "java" }).args.includes(
        "--android-language",
      ),
    );
  });

  test("invalid input is reported on its field", () => {
    const cases: [Partial<NewProjectForm>, keyof NewProjectForm][] = [
      [{ folder: " " }, "folder"],
      [{ folderName: "" }, "folderName"],
      [{ folderName: "a/b" }, "folderName"],
      [{ folderName: ".." }, "folderName"],
      [{ folderName: "My App" }, "projectName"],
      [{ projectName: "MyApp" }, "projectName"],
      [{ appId: "my_app" }, "appId"],
      [{ appId: "com..my_app" }, "appId"],
      [{ appId: "com.acme.Shop" }, "appId"],
      [{ appId: "com.acme.shop", projectName: "store" }, "appId"],
      [{ template: "nope" }, "template"],
      [{ extraArgs: "'open" }, "extraArgs"],
    ];
    for (const [changes, field] of cases) {
      assert.deepStrictEqual(
        Object.keys(build(changes).errors),
        [field],
        JSON.stringify(changes),
      );
    }
  });

  test("extra arguments are split like a shell", () => {
    assert.deepStrictEqual(parseExtraArgs(`--a "b c" d\\ e ''`), [
      "--a",
      "b c",
      "d e",
      "",
    ]);
    assert.deepStrictEqual(parseExtraArgs("  "), []);
    assert.strictEqual(parseExtraArgs('"open'), undefined);
  });

  test("display quotes only what needs it", () => {
    assert.strictEqual(
      formatCommand(["create", "--description", "My app", "/a/b"]),
      'flutter create --description "My app" /a/b',
    );
  });
});
