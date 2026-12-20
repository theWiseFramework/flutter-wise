import * as assert from "node:assert";
import { gradleFlavors, isFlutterPubspec, schemeFlavors } from "../launch/scan";

suite("flavor scanning", () => {
  test("groovy productFlavors", () => {
    const gradle = `
android {
    flavorDimensions "app"
    productFlavors {
        // dev flavor
        dev {
            dimension "app"
            resValue "string", "app_name", "Dev"
            ndk { abiFilters "arm64-v8a" }
        }
        prod {
            dimension "app"
        }
    }
    buildTypes { release { } }
}`;
    assert.deepStrictEqual(gradleFlavors(gradle), ["dev", "prod"]);
  });

  test("kotlin productFlavors", () => {
    const kts = `
android {
    productFlavors {
        create("dev") { dimension = "app" }
        create("staging") { dimension = "app" }
        register("prod") { dimension = "app" }
    }
}`;
    assert.deepStrictEqual(gradleFlavors(kts), ["dev", "staging", "prod"]);
  });

  test("no flavors", () => {
    assert.deepStrictEqual(gradleFlavors("android { buildTypes { release {} } }"), []);
  });

  test("xcode schemes", () => {
    assert.deepStrictEqual(
      schemeFlavors(["Runner.xcscheme", "dev.xcscheme", "prod.xcscheme", "RunnerTests.xcscheme", "x.plist"]),
      ["dev", "prod"],
    );
  });

  test("pubspec", () => {
    assert.ok(isFlutterPubspec("name: a\ndependencies:\n  flutter:\n    sdk: flutter\n"));
    assert.ok(!isFlutterPubspec("name: a\ndependencies:\n  http: ^1.0.0\n"));
  });
});
