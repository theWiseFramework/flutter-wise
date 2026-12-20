import * as assert from "node:assert";
import { buildArgs, classify, dedupe, parseApkName, splitVariant } from "../builds/artifacts";

suite("build artifacts", () => {
  test("apk names", () => {
    assert.deepStrictEqual(parseApkName("app-release.apk"), { abi: undefined, flavor: undefined, mode: "release" });
    assert.deepStrictEqual(parseApkName("app-arm64-v8a-prod-release.apk"), { abi: "arm64-v8a", flavor: "prod", mode: "release" });
    assert.deepStrictEqual(parseApkName("app-dev-debug.apk"), { abi: undefined, flavor: "dev", mode: "debug" });
  });

  test("variants", () => {
    assert.deepStrictEqual(splitVariant("prodRelease"), { flavor: "prod", mode: "release" });
    assert.deepStrictEqual(splitVariant("release"), { mode: "release" });
  });

  test("classifies outputs", () => {
    const kinds = [
      "app/outputs/flutter-apk/app-release.apk",
      "app/outputs/apk/dev/debug/app-dev-debug.apk",
      "app/outputs/bundle/prodRelease/app-prod-release.aab",
      "ios/ipa/Block.ipa",
      "ios/archive/Runner.xcarchive",
      "ios/iphoneos/Runner.app",
      "ios/Debug-dev-iphonesimulator/Runner.app",
      "macos/Build/Products/Release/block.app",
      "web",
      "windows/x64/runner/Release",
      "linux/x64/release/bundle",
      "app/intermediates/foo.apk",
    ].map((p) => {
      const a = classify(p);
      return a && [a.kind, a.mode, a.flavor];
    });
    assert.deepStrictEqual(kinds, [
      ["apk", "release", undefined],
      ["apk", "debug", "dev"],
      ["aab", "release", "prod"],
      ["ipa", undefined, undefined],
      ["xcarchive", undefined, undefined],
      ["ios-app", undefined, undefined],
      ["simulator-app", "debug", "dev"],
      ["macos-app", "release", undefined],
      ["web", undefined, undefined],
      ["windows", "release", undefined],
      ["linux", "release", undefined],
      undefined,
    ]);
  });

  test("drops Flutter's copies", () => {
    const found = [
      { ...classify("app/outputs/apk/release/app-release.apk")!, size: 10 },
      { ...classify("app/outputs/flutter-apk/app-release.apk")!, size: 10 },
      { ...classify("app/outputs/flutter-apk/app-debug.apk")!, size: 99 },
      { ...classify("ios/iphonesimulator/Runner.app")!, size: 5 },
      { ...classify("ios/Debug-iphonesimulator/Runner.app")!, size: 5 },
    ];
    assert.deepStrictEqual(
      dedupe(found).map((a) => [a.path, a.mode]),
      [
        ["app/outputs/flutter-apk/app-release.apk", "release"],
        ["app/outputs/flutter-apk/app-debug.apk", "debug"],
        ["ios/Debug-iphonesimulator/Runner.app", "debug"],
      ],
    );
  });

  test("rebuild arguments", () => {
    assert.deepStrictEqual(buildArgs({ kind: "aab", mode: "release", flavor: "prod" }), ["build", "appbundle", "--flavor", "prod"]);
    assert.deepStrictEqual(buildArgs({ kind: "apk", mode: "debug", envFile: "env/dev.json" }), [
      "build",
      "apk",
      "--debug",
      "--dart-define-from-file=env/dev.json",
    ]);
    assert.deepStrictEqual(buildArgs({ kind: "simulator-app", mode: "release" }), ["build", "ios", "--simulator", "--debug"]);
  });
});
