import * as assert from "node:assert";
import * as fs from "node:fs";
import * as path from "node:path";
import {
  defaultIconParentDir,
  fileAssociations,
  folderAssociations,
  iconCopies,
  isOurIconFile,
  mergeAssociations,
  withoutOurs,
} from "../icons/associations";

const assetsDir = path.join(__dirname, "..", "..", "assets", "icons");

suite("vscode-icons associations", () => {
  test("every shipped icon is used and every used icon is shipped", () => {
    const used = new Set(iconCopies().map(({ asset }) => asset));
    assert.deepStrictEqual([...used].sort(), fs.readdirSync(assetsDir).sort());
  });

  test("every association has the files vscode-icons looks for", () => {
    const targets = new Set(iconCopies().map(({ target }) => target));
    for (const { icon, format } of fileAssociations()) {
      assert.ok(targets.has(`file_type_${icon}.${format}`), icon);
    }
    for (const { icon, format } of folderAssociations()) {
      assert.ok(targets.has(`folder_type_${icon}.${format}`), icon);
      assert.ok(targets.has(`folder_type_${icon}_opened.${format}`), icon);
    }
    assert.ok([...targets].every(isOurIconFile));
  });

  test("merging keeps the user's entries last and is repeatable", () => {
    const user = [{ icon: "mine", extensions: ["pubspec.yaml"], filename: true }];
    const once = mergeAssociations(user, fileAssociations());
    assert.deepStrictEqual(once.at(-1), user[0]);
    assert.deepStrictEqual(mergeAssociations(once, fileAssociations()), once);
    assert.deepStrictEqual(withoutOurs(once), user);
  });

  test("default folder matches vscode-icons", () => {
    const dir = (app: string, env = {}, platform: NodeJS.Platform = "linux") =>
      defaultIconParentDir(app, env, platform, "/home/me");
    assert.strictEqual(dir("Visual Studio Code"), path.join("/home/me/.config/Code/User"));
    assert.strictEqual(
      dir("Visual Studio Code - Insiders", {}, "darwin"),
      path.join("/home/me/Library/Application Support/Code - Insiders/User"),
    );
    assert.strictEqual(
      dir("Visual Studio Code", { VSCODE_PORTABLE: "/p" }),
      path.join("/p/user-data/User"),
    );
  });
});
