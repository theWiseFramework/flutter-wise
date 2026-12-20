// Builds the Android helper app and puts it in dist/helper, where the extension
// looks for it. Uses Android Studio's Java when JAVA_HOME isn't set.
import { spawnSync } from "node:child_process";
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { fileURLToPath } from "node:url";

const root = path.join(path.dirname(fileURLToPath(import.meta.url)), "..");
const project = path.join(root, "phone-helper");
const output = path.join(project, "app", "build", "outputs", "apk", "release");
const target = path.join(root, "dist", "helper");
const windows = process.platform === "win32";

const env = { ...process.env };
env.JAVA_HOME ??= [
  "/Applications/Android Studio.app/Contents/jbr/Contents/Home",
  "C:\\Program Files\\Android\\Android Studio\\jbr",
  "/opt/android-studio/jbr",
].find((dir) => fs.existsSync(dir));
if (!env.JAVA_HOME) {
  delete env.JAVA_HOME; // Gradle then looks for java in PATH.
}
env.ANDROID_HOME ??= [
  path.join(os.homedir(), "Library", "Android", "sdk"),
  path.join(os.homedir(), "Android", "Sdk"),
  path.join(env.LOCALAPPDATA ?? "", "Android", "Sdk"),
].find((dir) => fs.existsSync(dir));

const result = spawnSync(
  windows ? "gradlew.bat" : "./gradlew",
  [":app:assembleRelease", "--quiet"],
  { cwd: project, env, stdio: "inherit", shell: windows },
);
if (result.status !== 0) {
  process.exit(result.status ?? 1);
}

const { elements } = JSON.parse(
  fs.readFileSync(path.join(output, "output-metadata.json"), "utf8"),
);
const [{ versionCode, outputFile }] = elements;
fs.mkdirSync(target, { recursive: true });
fs.copyFileSync(path.join(output, outputFile), path.join(target, "helper.apk"));
fs.writeFileSync(path.join(target, "helper.json"), JSON.stringify({ versionCode }));

if (!fs.existsSync(path.join(project, "key.properties"))) {
  const message =
    "The helper app is signed with this computer's debug key. Set up a release key before publishing: see phone-helper/README.md.";
  // A release with a different key can't update the app on people's phones.
  if (process.env.CI) {
    console.error(`\n${message}\n`);
    process.exit(1);
  }
  console.warn(`\n${message}\n`);
}
