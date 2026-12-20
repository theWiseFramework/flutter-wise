import * as assert from "node:assert";
import * as fs from "node:fs";
import * as path from "node:path";
import {
  addGradleFlavor,
  addPermission,
  addPodfileFlavor,
  addXcodeFlavor,
  flavorScheme,
  readGradle,
  readManifest,
  readPlist,
  readXcode,
  removePermission,
  removePlistKey,
  setBundleId,
  setDeploymentTarget,
  setGradleDefault,
  setManifestLabel,
  setPlistString,
  setPodfilePlatform,
  xcodeConfigs,
  xcodeFlavors,
} from "../identity/native";

const fixture = (name: string) =>
  fs.readFileSync(path.join(__dirname, "..", "..", "src", "test", "fixtures", "identity", name), "utf8");

const GROOVY = `android {
    namespace "com.example.app"
    compileSdkVersion flutter.compileSdkVersion

    defaultConfig {
        applicationId "com.example.app"
        minSdkVersion 21 // the lowest
        targetSdkVersion flutter.targetSdkVersion
    }

    flavorDimensions "env"
    productFlavors {
        dev {
            dimension "env"
            applicationIdSuffix ".dev"
        }
        prod {
            dimension "env"
        }
    }
}
`;

suite("identity: Gradle", () => {
  test("reads KTS", () => {
    const info = readGradle(fixture("build.gradle.kts"), true);
    assert.strictEqual(info.namespace, "com.wiseframework.block_wise");
    assert.strictEqual(info.applicationId?.value, "com.wiseframework.block_wise");
    assert.deepStrictEqual(info.minSdk, { raw: "flutter.minSdkVersion" });
    assert.deepStrictEqual(info.flavors, []);
  });

  test("reads Groovy flavors", () => {
    const info = readGradle(GROOVY, false);
    assert.strictEqual(info.minSdk?.value, "21");
    assert.deepStrictEqual(info.dimensions, ["env"]);
    assert.deepStrictEqual(info.flavors, [
      { name: "dev", applicationId: undefined, applicationIdSuffix: ".dev" },
      { name: "prod", applicationId: undefined, applicationIdSuffix: undefined },
    ]);
  });

  test("sets defaults, keeping the style", () => {
    const kts = setGradleDefault(fixture("build.gradle.kts"), "minSdk", "24", true);
    assert.ok(kts.includes("        minSdk = 24\n"));
    assert.strictEqual(readGradle(kts, true).minSdk?.value, "24");
    const groovy = setGradleDefault(GROOVY, "applicationId", "com.example.next", false);
    assert.ok(groovy.includes('        applicationId "com.example.next"\n'));
    assert.ok(groovy.includes('namespace "com.example.app"'));
  });

  test("adds a flavor to a new block (KTS)", () => {
    const out = addGradleFlavor(fixture("build.gradle.kts"), true, "dev", ".dev");
    assert.ok(out.includes('    flavorDimensions += "app"\n    productFlavors {\n        create("dev") {\n            dimension = "app"\n            applicationIdSuffix = ".dev"\n        }\n    }\n}'));
    assert.deepStrictEqual(readGradle(out, true).flavors.map((f) => f.name), ["dev"]);
    const twice = addGradleFlavor(out, true, "prod", "");
    assert.deepStrictEqual(readGradle(twice, true).flavors.map((f) => f.name), ["dev", "prod"]);
    assert.strictEqual(twice.split("flavorDimensions").length, 2);
  });

  test("adds a flavor to an existing block (Groovy)", () => {
    const out = addGradleFlavor(GROOVY, false, "staging", ".staging");
    assert.deepStrictEqual(readGradle(out, false).flavors.map((f) => f.name), ["dev", "prod", "staging"]);
    assert.ok(out.includes('        staging {\n            dimension "env"\n            applicationIdSuffix ".staging"\n        }\n    }'));
  });
});

suite("identity: manifest and plist", () => {
  test("label and permissions", () => {
    const manifest = fixture("AndroidManifest.xml");
    assert.strictEqual(readManifest(manifest).label, "Block Wise");
    const renamed = setManifestLabel(manifest, "Block & Co");
    assert.strictEqual(readManifest(renamed).label, "Block & Co");
    assert.ok(renamed.includes('android:label="Block &amp; Co"'));

    const added = addPermission(manifest, "android.permission.CAMERA");
    assert.ok(added.includes('    <uses-permission android:name="android.permission.CAMERA" />\n    <application'));
    assert.deepStrictEqual(readManifest(added).permissions, ["android.permission.CAMERA"]);
    assert.strictEqual(removePermission(added, "android.permission.CAMERA"), manifest);
  });

  test("plist strings, top level only", () => {
    const plist = fixture("Info.plist");
    const values = readPlist(plist);
    assert.strictEqual(values.get("CFBundleDisplayName"), "Block Wise");
    assert.ok(!values.has("UISceneClassName"), "nested keys are skipped");

    const renamed = setPlistString(plist, "CFBundleDisplayName", "Blocks");
    assert.strictEqual(readPlist(renamed).get("CFBundleDisplayName"), "Blocks");

    const added = setPlistString(plist, "NSCameraUsageDescription", "Scan <codes>");
    assert.ok(added.includes("\t<key>NSCameraUsageDescription</key>\n\t<string>Scan &lt;codes&gt;</string>\n</dict>\n</plist>"));
    assert.strictEqual(readPlist(added).get("NSCameraUsageDescription"), "Scan <codes>");
    assert.strictEqual(removePlistKey(added, "NSCameraUsageDescription"), plist);
  });
});

suite("identity: Xcode", () => {
  test("reads bundle id and target", () => {
    const info = readXcode(fixture("project.pbxproj"));
    assert.strictEqual(info.bundleId, "com.wiseframework.blockWise");
    assert.strictEqual(info.deploymentTarget, "15.0");
    assert.deepStrictEqual(info.configs.map((c) => c.name), ["Debug", "Release", "Profile"]);
  });

  test("renames the bundle id with its children", () => {
    const out = setBundleId(fixture("project.pbxproj"), "com.wiseframework.blockWise", "com.acme.blocks");
    assert.strictEqual(readXcode(out).bundleId, "com.acme.blocks");
    assert.ok(out.includes("PRODUCT_BUNDLE_IDENTIFIER = com.acme.blocks.RunnerTests;"));
    assert.ok(!out.includes("blockWise"));
    assert.ok(setDeploymentTarget(out, "16.0").includes("IPHONEOS_DEPLOYMENT_TARGET = 16.0;"));
  });

  test("adds flavor configurations", () => {
    const pbx = fixture("project.pbxproj");
    const out = addXcodeFlavor(pbx, "dev", ".dev");
    assert.deepStrictEqual(xcodeFlavors(out), ["dev"]);
    // Three lists, three new configurations each.
    assert.strictEqual(xcodeConfigs(out).length, xcodeConfigs(pbx).length + 9);
    const info = readXcode(out);
    assert.strictEqual(info.configs.find((c) => c.name === "Release-dev")?.bundleId, "com.wiseframework.blockWise.dev");
    assert.strictEqual(info.configs.find((c) => c.name === "Release")?.bundleId, "com.wiseframework.blockWise");
    // Every new id is unique and listed once.
    const ids = [...out.matchAll(/^\t\t([0-9A-F]{24}) \/\*/gm)].map((m) => m[1]);
    assert.strictEqual(new Set(ids).size, ids.length);
    // Running it again changes nothing.
    assert.strictEqual(addXcodeFlavor(out, "dev", ".dev"), out);
  });

  test("scheme and Podfile", () => {
    const scheme = flavorScheme(fixture("Runner.xcscheme"), "dev");
    assert.ok(scheme.includes('buildConfiguration = "Debug-dev"'));
    assert.ok(!scheme.includes('buildConfiguration = "Release"'));

    const podfile = "platform :ios, '13.0'\n\nproject 'Runner', {\n  'Debug' => :debug,\n  'Profile' => :release,\n  'Release' => :release,\n}\n";
    const out = addPodfileFlavor(podfile, "dev");
    assert.ok(out.includes("  'Release' => :release,\n  'Debug-dev' => :debug,\n  'Profile-dev' => :release,\n  'Release-dev' => :release,\n}"));
    assert.strictEqual(addPodfileFlavor(out, "dev"), out);
    assert.ok(setPodfilePlatform(podfile, "15.0").startsWith("platform :ios, '15.0'"));
    assert.ok(setPodfilePlatform("# platform :ios, '12.0'\n", "15.0").startsWith("platform :ios, '15.0'"));
  });
});
