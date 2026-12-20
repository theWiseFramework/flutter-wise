import * as assert from "node:assert";
import {
  envMatchesFlavor,
  flutterCommand,
  fromForm,
  parseToolArgs,
  quickSetupConfigs,
  splitArgs,
  toForm,
} from "../launch/flutterConfig";

suite("flutter launch configs", () => {
  test("parses managed flags in both forms", () => {
    assert.deepStrictEqual(
      parseToolArgs([
        "--flavor",
        "dev",
        "--dart-define-from-file=env/dev.json",
        "--dart-define",
        "A=1=2",
        "--dart-define=B",
        "--web-port=8080",
      ]),
      {
        flavor: "dev",
        envFiles: ["env/dev.json"],
        defines: [
          ["A", "1=2"],
          ["B", ""],
        ],
        rest: ["--web-port=8080"],
      },
    );
  });

  test("reads flavor from args and moves it to toolArgs", () => {
    const form = toForm({
      name: "Dev",
      type: "dart",
      request: "launch",
      args: ["--flavor", "dev", "--verbose"],
    });
    assert.strictEqual(form.flavor, "dev");
    assert.strictEqual(form.args, "--verbose");
    const patch = fromForm(form);
    assert.deepStrictEqual(patch.toolArgs, ["--flavor", "dev"]);
    assert.deepStrictEqual(patch.args, ["--verbose"]);
  });

  test("empty fields are removed", () => {
    const patch = fromForm(toForm({ name: "X", type: "dart", program: "lib/main.dart" }));
    assert.strictEqual(patch.program, "lib/main.dart");
    assert.strictEqual(patch.flutterMode, undefined);
    assert.strictEqual(patch.toolArgs, undefined);
    assert.ok("toolArgs" in patch);
  });

  test("splits quoted arguments", () => {
    assert.deepStrictEqual(splitArgs(`--a "b c" 'd e' f\\"g ""`), ["--a", "b c", "d e", 'f"g', ""]);
  });

  test("builds the equivalent command", () => {
    const form = toForm({
      name: "Prod",
      type: "dart",
      program: "lib/main_prod.dart",
      flutterMode: "release",
      toolArgs: ["--flavor", "prod", "--dart-define-from-file=env/prod.json"],
    });
    assert.strictEqual(
      flutterCommand(form),
      "flutter run --release -t lib/main_prod.dart --flavor prod --dart-define-from-file=env/prod.json",
    );
  });

  test("matches env files to flavors", () => {
    assert.ok(envMatchesFlavor("env/prod.json", "production"));
    assert.ok(envMatchesFlavor("env/Staging.json", "stg"));
    assert.ok(!envMatchesFlavor("env/dev.json", "prod"));
  });

  test("quick setup pairs flavors with env files", () => {
    const configs = quickSetupConfigs(
      { flavors: ["dev", "prod"], modes: ["debug", "release"], program: "lib/main.dart", matchEnvs: true, envFiles: [] },
      ["env/dev.json", "env/production.json"],
    );
    assert.deepStrictEqual(
      configs.map((c) => [c.name, c.toolArgs]),
      [
        ["Dev (debug)", ["--flavor", "dev", "--dart-define-from-file=env/dev.json"]],
        ["Dev (release)", ["--flavor", "dev", "--dart-define-from-file=env/dev.json"]],
        ["Prod (debug)", ["--flavor", "prod", "--dart-define-from-file=env/production.json"]],
        ["Prod (release)", ["--flavor", "prod", "--dart-define-from-file=env/production.json"]],
      ],
    );
  });

  test("quick setup without flavors makes one set per env file", () => {
    const configs = quickSetupConfigs(
      { flavors: [], modes: ["debug"], program: "", matchEnvs: true, envFiles: ["env/dev.json"] },
      ["env/dev.json"],
    );
    assert.deepStrictEqual(configs, [
      {
        name: "Dev (debug)",
        type: "dart",
        request: "launch",
        flutterMode: "debug",
        toolArgs: ["--dart-define-from-file=env/dev.json"],
      },
    ]);
  });
});
