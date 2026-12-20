import * as assert from "node:assert";
import { addAssetEntries } from "../pubspec/edit";
import {
  bumpVersion,
  compareVersions,
  importedPackages,
  isBreaking,
  moveDependency,
  readLock,
  readModel,
  readOutdated,
  setConstraint,
  setVersion,
} from "../pubspec/model";

const PUBSPEC = `name: demo # the app
description: "A demo."
version: 1.2.3+7

environment:
  sdk: ^3.5.0

dependencies:
  flutter:
    sdk: flutter
  # HTTP client
  http: ^1.2.0
  local_pkg:
    path: ../local_pkg
  from_git:
    git:
      url: https://github.com/a/b.git
      ref: main
  hosted_map:
    hosted: https://pub.example.com
    version: ^2.0.0

dev_dependencies:
  flutter_test:
    sdk: flutter
  lints: ^4.0.0

flutter:
  uses-material-design: true
  assets:
    - assets/images/
`;

suite("pubspec", () => {
  test("reads the model", () => {
    const model = readModel(PUBSPEC);
    assert.strictEqual(model.version, "1.2.3+7");
    assert.ok(model.isFlutter);
    assert.deepStrictEqual(
      model.dependencies.map((d) => [d.name, d.section, d.source, d.constraint]),
      [
        ["flutter", "dependencies", "sdk", "flutter"],
        ["http", "dependencies", "hosted", "^1.2.0"],
        ["local_pkg", "dependencies", "path", "../local_pkg"],
        ["from_git", "dependencies", "git", "https://github.com/a/b.git#main"],
        ["hosted_map", "dependencies", "hosted", "^2.0.0"],
        ["flutter_test", "dev_dependencies", "sdk", "flutter"],
        ["lints", "dev_dependencies", "hosted", "^4.0.0"],
      ],
    );
    assert.strictEqual(model.flutter.assets, 1);
  });

  test("marks workspace members", () => {
    const model = readModel("name: app\nworkspace:\n  - packages/core/\ndependencies:\n  core: any\n  http: ^1.0.0\n");
    assert.deepStrictEqual(model.dependencies.map((d) => d.source), ["workspace", "hosted"]);
    assert.deepStrictEqual(model.workspace, ["packages/core/"]);
  });

  test("edits keep comments", () => {
    const out = setConstraint(PUBSPEC, "dependencies", "http", "^1.3.0");
    assert.ok(out.includes("# HTTP client"));
    assert.ok(out.includes("name: demo # the app"));
    assert.ok(out.includes("http: ^1.3.0"));
    assert.ok(setConstraint(PUBSPEC, "dependencies", "hosted_map", "^3.0.0").includes("version: ^3.0.0"));
    assert.ok(setVersion(PUBSPEC, "1.3.0+8").includes("version: 1.3.0+8"));
  });

  test("moves a dependency to dev", () => {
    const out = moveDependency(PUBSPEC, "http", "dependencies", "dev_dependencies");
    const model = readModel(out);
    assert.strictEqual(model.dependencies.find((d) => d.name === "http")?.section, "dev_dependencies");
    assert.strictEqual(model.dependencies.find((d) => d.name === "http")?.constraint, "^1.2.0");
  });

  test("bumps versions and the build number", () => {
    assert.strictEqual(bumpVersion("1.2.3+7", "patch"), "1.2.4+8");
    assert.strictEqual(bumpVersion("1.2.3+7", "minor"), "1.3.0+8");
    assert.strictEqual(bumpVersion("1.2.3+7", "major"), "2.0.0+8");
    assert.strictEqual(bumpVersion("1.2.3+7", "build"), "1.2.3+8");
    assert.strictEqual(bumpVersion("1.2.3", "patch"), "1.2.4");
    assert.strictEqual(bumpVersion("1.2.3", "build"), "1.2.3+1");
    assert.throws(() => bumpVersion("one", "patch"));
  });

  test("compares versions", () => {
    assert.ok(compareVersions("1.10.0", "1.9.9") > 0);
    assert.ok(isBreaking("1.2.0", "2.0.0"));
    assert.ok(isBreaking("0.3.1", "0.4.0"));
    assert.ok(!isBreaking("1.2.0", "1.9.0"));
  });

  test("reads lock and outdated output", () => {
    const lock = readLock("packages:\n  http:\n    dependency: \"direct main\"\n    version: \"1.2.2\"\n");
    assert.deepStrictEqual(lock.get("http"), { version: "1.2.2", kind: "direct main" });
    const outdated = readOutdated(
      'Resolving...\n{"packages":[{"package":"http","kind":"direct","isDiscontinued":false,"current":{"version":"1.2.2"},"upgradable":{"version":"1.2.2"},"resolvable":{"version":"1.3.0"},"latest":{"version":"2.0.0"}}]}',
    );
    assert.deepStrictEqual(outdated.get("http"), {
      current: "1.2.2",
      upgradable: "1.2.2",
      resolvable: "1.3.0",
      latest: "2.0.0",
      discontinued: false,
      advisory: false,
      retracted: false,
    });
  });

  test("finds imports", () => {
    const names = importedPackages(["import 'package:http/http.dart' as http;\nexport \"package:demo/a.dart\";\nimport 'dart:io';"]);
    assert.deepStrictEqual([...names], ["http", "demo"]);
  });

  test("adds asset folders without duplicates", () => {
    const out = addAssetEntries(PUBSPEC, ["assets/images/", "assets/audio/"]);
    assert.ok(out.includes("- assets/audio/"));
    assert.strictEqual(out.split("assets/images/").length, 2);
    assert.ok(addAssetEntries("name: x\n", ["a/"]).includes("flutter:\n  assets:\n    - a/"));
  });
});
