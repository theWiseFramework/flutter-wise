import * as assert from "node:assert";
import { folderEntry, isDeclared, isLottie, kindOf, readPubspec, snippetsFor, variantOf } from "../assets/catalog";

const PUBSPEC = `
name: demo
dependencies:
  flutter:
    sdk: flutter
  flutter_svg: ^2.0.0
  flutter_soloud: ^3.0.0
flutter:
  assets:
    - assets/images/
    - assets/data/config.json
    - path: assets/dev/
      flavors: [dev]
  shaders:
    - shaders/ripple.frag
  fonts:
    - family: Inter
      fonts:
        - asset: assets/fonts/Inter-Regular.ttf
        - asset: assets/fonts/Inter-Bold.ttf
          weight: 700
`;

suite("asset catalog", () => {
  test("kinds", () => {
    assert.deepStrictEqual(
      ["a.PNG", "b.svg", "c.otf", "d.wav", "e.mp4", "f.riv", "g.frag", "h.json", "i.bin"].map(kindOf),
      ["image", "svg", "font", "audio", "video", "rive", "shader", "data", "other"],
    );
  });

  test("lottie json", () => {
    assert.ok(isLottie({ v: "5.7.4", fr: 30, layers: [] }));
    assert.ok(!isLottie({ name: "config" }));
  });

  test("resolution variants", () => {
    assert.deepStrictEqual(variantOf("assets/images/2.0x/logo.png"), { base: "assets/images/logo.png", scale: 2 });
    assert.deepStrictEqual(variantOf("assets/images/logo.png"), { base: "assets/images/logo.png", scale: 1 });
  });

  test("reads pubspec", () => {
    const p = readPubspec(PUBSPEC);
    assert.deepStrictEqual(p.assets, ["assets/images/", "assets/data/config.json", "assets/dev/"]);
    assert.deepStrictEqual(p.shaders, ["shaders/ripple.frag"]);
    assert.deepStrictEqual(p.fonts[1], { family: "Inter", asset: "assets/fonts/Inter-Bold.ttf", weight: 700, style: undefined });
    assert.ok(p.packages.includes("flutter_svg"));
  });

  test("declared: folders don't recurse, variants come along", () => {
    const p = readPubspec(PUBSPEC);
    assert.ok(isDeclared("assets/images/logo.png", p));
    assert.ok(isDeclared("assets/images/3.0x/logo.png", p));
    assert.ok(!isDeclared("assets/images/icons/star.png", p));
    assert.ok(isDeclared("assets/data/config.json", p));
    assert.ok(!isDeclared("assets/data/other.json", p));
    assert.ok(isDeclared("assets/fonts/Inter-Bold.ttf", p));
    assert.strictEqual(folderEntry("assets/images/icons/2.0x/star.png"), "assets/images/icons/");
  });

  test("snippets use the project's packages", () => {
    const p = readPubspec(PUBSPEC);
    assert.strictEqual(snippetsFor("assets/a.svg", "svg", p.packages)[0].code, "SvgPicture.asset('assets/a.svg')");
    assert.strictEqual(snippetsFor("assets/s.wav", "audio", p.packages)[0].label, "flutter_soloud");
    assert.strictEqual(snippetsFor("assets/s.wav", "audio", [])[0].code, "await AudioPlayer().play(AssetSource('s.wav'));");
    assert.strictEqual(snippetsFor("assets/fonts/Inter-Bold.ttf", "font", [], "Inter")[0].code, "TextStyle(fontFamily: 'Inter')");
  });
});
