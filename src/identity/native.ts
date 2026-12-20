/* Reading and editing the native project files of a Flutter app: Gradle,
   AndroidManifest.xml, Info.plist, project.pbxproj, schemes and the Podfile.
   Text in, text out, keeping everything it doesn't touch, so it can be unit
   tested and the user's formatting survives. */

/* ---------- shared ---------- */

function escapeXml(text: string): string {
  return text.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
}

function unescapeXml(text: string): string {
  return text
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'")
    .replace(/&amp;/g, "&");
}

function escapeRegex(text: string): string {
  return text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

/** The index of the brace closing the one at `open`, skipping strings and comments. */
export function matchingBrace(text: string, open: number): number {
  let depth = 0;
  for (let i = open; i < text.length; i++) {
    const c = text[i];
    if (c === '"' || c === "'") {
      const quote = c;
      for (i++; i < text.length && text[i] !== quote && text[i] !== "\n"; i++) {
        if (text[i] === "\\") {
          i++;
        }
      }
    } else if (c === "/" && text[i + 1] === "/") {
      while (i < text.length && text[i] !== "\n") {
        i++;
      }
    } else if (c === "/" && text[i + 1] === "*") {
      const end = text.indexOf("*/", i + 2);
      i = end === -1 ? text.length : end + 1;
    } else if (c === "{") {
      depth++;
    } else if (c === "}") {
      depth--;
      if (depth === 0) {
        return i;
      }
    }
  }
  return -1;
}

type Block = { start: number; open: number; close: number };

/** The first `name {` block within [from, to). */
function findBlock(text: string, name: string, from = 0, to = text.length): Block | undefined {
  const pattern = new RegExp(`(^|[\\s{;])${escapeRegex(name)}\\s*\\{`, "g");
  pattern.lastIndex = from;
  for (let match = pattern.exec(text); match && match.index < to; match = pattern.exec(text)) {
    const open = match.index + match[0].length - 1;
    const lineStart = text.lastIndexOf("\n", match.index) + 1;
    if (/^\s*\/\//.test(text.slice(lineStart, match.index + match[1].length))) {
      continue;
    }
    const close = matchingBrace(text, open);
    if (close !== -1 && close < to) {
      return { start: match.index + match[1].length, open, close };
    }
  }
  return undefined;
}

function indentAt(text: string, index: number): string {
  const lineStart = text.lastIndexOf("\n", index - 1) + 1;
  return /^[ \t]*/.exec(text.slice(lineStart))![0];
}

/* ---------- Gradle ---------- */

export type GradleValue = { raw: string; value?: string };

export type GradleFlavor = { name: string; applicationId?: string; applicationIdSuffix?: string };

export type GradleInfo = {
  kts: boolean;
  namespace?: string;
  applicationId?: GradleValue;
  minSdk?: GradleValue;
  targetSdk?: GradleValue;
  compileSdk?: GradleValue;
  dimensions: string[];
  flavors: GradleFlavor[];
};

const KEY_ALIASES: Record<string, string[]> = {
  applicationId: ["applicationId"],
  minSdk: ["minSdk", "minSdkVersion"],
  targetSdk: ["targetSdk", "targetSdkVersion"],
  compileSdk: ["compileSdk", "compileSdkVersion"],
  namespace: ["namespace"],
};

function settingPattern(keys: string[]): RegExp {
  return new RegExp(`^([ \\t]*)(${keys.join("|")})(\\s*=\\s*|[ \\t]+)(.+?)[ \\t]*$`, "m");
}

function readSetting(body: string, key: string): GradleValue | undefined {
  const match = settingPattern(KEY_ALIASES[key] ?? [key]).exec(body);
  if (!match) {
    return undefined;
  }
  const raw = match[4].replace(/\s*\/\/.*$/, "").trim();
  const quoted = /^["']([^"']*)["']$/.exec(raw);
  if (quoted) {
    return { raw, value: quoted[1] };
  }
  return /^\d+$/.test(raw) ? { raw, value: raw } : { raw };
}

function flavorBlocks(text: string, flavors: Block): { name: string; block: Block }[] {
  const inner = text.slice(flavors.open + 1, flavors.close);
  const header = /(?:create\(\s*["']([\w-]+)["']\s*\)|maybeCreate\(\s*["']([\w-]+)["']\s*\)|\b([A-Za-z_][\w]*))\s*\{/g;
  const out: { name: string; block: Block }[] = [];
  for (let match = header.exec(inner); match; match = header.exec(inner)) {
    const open = flavors.open + 1 + match.index + match[0].length - 1;
    const close = matchingBrace(text, open);
    if (close === -1) {
      break;
    }
    out.push({ name: match[1] ?? match[2] ?? match[3], block: { start: flavors.open + 1 + match.index, open, close } });
    header.lastIndex = close - flavors.open; // skip the flavor's own body
  }
  return out;
}

export function readGradle(text: string, kts: boolean): GradleInfo {
  const android = findBlock(text, "android");
  const scope = android ? text.slice(android.open, android.close) : text;
  const defaults = findBlock(text, "defaultConfig", android?.open, android?.close);
  const defaultBody = defaults ? text.slice(defaults.open, defaults.close) : "";
  const flavorsBlock = findBlock(text, "productFlavors", android?.open, android?.close);
  const flavors = flavorsBlock
    ? flavorBlocks(text, flavorsBlock).map(({ name, block }) => {
        const body = text.slice(block.open, block.close);
        return {
          name,
          applicationId: readSetting(body, "applicationId")?.value,
          applicationIdSuffix: readSetting(body, "applicationIdSuffix")?.value,
        };
      })
    : [];
  const dimensionMatch = /flavorDimensions\s*(?:\+=|=|\.add\(|\(|\s)\s*(?:listOf\(|\[)?([^\n)\]]*)/.exec(scope);
  const dimensions = dimensionMatch ? [...dimensionMatch[1].matchAll(/["']([^"']+)["']/g)].map((m) => m[1]) : [];
  return {
    kts,
    namespace: readSetting(scope, "namespace")?.value,
    applicationId: readSetting(defaultBody, "applicationId"),
    minSdk: readSetting(defaultBody, "minSdk"),
    targetSdk: readSetting(defaultBody, "targetSdk"),
    compileSdk: readSetting(scope, "compileSdk"),
    dimensions,
    flavors,
  };
}

/** Sets a defaultConfig value: a string (applicationId) or a number (sdk levels). */
export function setGradleDefault(text: string, key: "applicationId" | "minSdk" | "targetSdk", value: string, kts: boolean): string {
  const defaults = findBlock(text, "defaultConfig", findBlock(text, "android")?.open);
  if (!defaults) {
    throw new Error("No defaultConfig block in build.gradle.");
  }
  const literal = key === "applicationId" ? `"${value}"` : value;
  const body = text.slice(defaults.open, defaults.close);
  const match = settingPattern(KEY_ALIASES[key]).exec(body);
  if (match) {
    const at = defaults.open + match.index;
    const line = `${match[1]}${match[2]}${match[3]}${literal}`;
    return text.slice(0, at) + line + text.slice(at + match[0].length);
  }
  const indent = indentAt(text, defaults.start) + "    ";
  const lineEnd = text.indexOf("\n", defaults.open);
  return `${text.slice(0, lineEnd + 1)}${indent}${key}${kts ? " = " : " "}${literal}\n${text.slice(lineEnd + 1)}`;
}

export function addGradleFlavor(text: string, kts: boolean, name: string, suffix: string): string {
  const android = findBlock(text, "android");
  if (!android) {
    throw new Error("No android block in build.gradle.");
  }
  const info = readGradle(text, kts);
  if (info.flavors.some((f) => f.name === name)) {
    return text;
  }
  const dimension = info.dimensions[0] ?? "app";
  const flavorsBlock = findBlock(text, "productFlavors", android.open, android.close);
  const base = flavorsBlock ? indentAt(text, flavorsBlock.start) : indentAt(text, android.start) + "    ";
  const inner = base + "    ";
  const body = kts
    ? [`${inner}create("${name}") {`, `${inner}    dimension = "${dimension}"`, suffix ? `${inner}    applicationIdSuffix = "${suffix}"` : "", `${inner}}`]
    : [`${inner}${name} {`, `${inner}    dimension "${dimension}"`, suffix ? `${inner}    applicationIdSuffix "${suffix}"` : "", `${inner}}`];
  const entry = body.filter(Boolean).join("\n") + "\n";

  if (flavorsBlock) {
    const lineStart = text.lastIndexOf("\n", flavorsBlock.close) + 1;
    return text.slice(0, lineStart) + entry + text.slice(lineStart);
  }
  const dimensionLine = info.dimensions.length ? "" : kts ? `${base}flavorDimensions += "${dimension}"\n` : `${base}flavorDimensions "${dimension}"\n`;
  const block = `\n${dimensionLine}${base}productFlavors {\n${entry}${base}}\n`;
  const lineStart = text.lastIndexOf("\n", android.close) + 1;
  return text.slice(0, lineStart) + block + text.slice(lineStart);
}

/* ---------- AndroidManifest.xml ---------- */

export type ManifestInfo = { label?: string; labelRef?: string; permissions: string[] };

export function readManifest(text: string): ManifestInfo {
  const application = /<application\b[^>]*>/.exec(text)?.[0] ?? "";
  const label = /android:label="([^"]*)"/.exec(application)?.[1];
  const permissions = [...text.matchAll(/<uses-permission(?:-sdk-23)?\b[^>]*android:name="([^"]+)"/g)].map((m) => m[1]);
  return {
    label: label !== undefined && !label.startsWith("@") ? unescapeXml(label) : undefined,
    labelRef: label?.startsWith("@string/") ? label.slice("@string/".length) : undefined,
    permissions: [...new Set(permissions)],
  };
}

export function setManifestLabel(text: string, label: string): string {
  return text.replace(/<application\b[^>]*>/, (tag) =>
    /android:label="[^"]*"/.test(tag)
      ? tag.replace(/android:label="[^"]*"/, `android:label="${escapeXml(label)}"`)
      : tag.replace(/<application\b/, `<application\n        android:label="${escapeXml(label)}"`),
  );
}

export function addPermission(text: string, permission: string): string {
  if (readManifest(text).permissions.includes(permission)) {
    return text;
  }
  const application = /^([ \t]*)<application\b/m.exec(text);
  if (application) {
    return `${text.slice(0, application.index)}${application[1]}<uses-permission android:name="${permission}" />\n${text.slice(application.index)}`;
  }
  return text.replace(/(<manifest\b[^>]*>\r?\n?)/, `$1    <uses-permission android:name="${permission}" />\n`);
}

export function removePermission(text: string, permission: string): string {
  const name = escapeRegex(permission);
  return text
    .replace(new RegExp(`^[ \\t]*<uses-permission(?:-sdk-23)?\\b[^>]*android:name="${name}"[^>]*/>[ \\t]*\\r?\\n?`, "gm"), "")
    .replace(new RegExp(`^[ \\t]*<uses-permission(?:-sdk-23)?\\b[^>]*android:name="${name}"[^>]*>[\\s\\S]*?</uses-permission(?:-sdk-23)?>[ \\t]*\\r?\\n?`, "gm"), "");
}

/** `<string name="app_name">` in res/values/strings.xml. */
export function readStringResource(text: string, name: string): string | undefined {
  const match = new RegExp(`<string\\s+name="${escapeRegex(name)}"[^>]*>([\\s\\S]*?)</string>`).exec(text);
  return match ? unescapeXml(match[1]) : undefined;
}

export function setStringResource(text: string, name: string, value: string): string {
  return text.replace(
    new RegExp(`(<string\\s+name="${escapeRegex(name)}"[^>]*>)[\\s\\S]*?(</string>)`),
    (_m, open: string, close: string) => `${open}${escapeXml(value).replace(/'/g, "\\'")}${close}`,
  );
}

/* ---------- Info.plist ---------- */

type PlistEntry = { key: string; value?: string; start: number; end: number; valueStart?: number; valueEnd?: number };

/** Top-level keys of an XML plist, with string values where they are strings. */
export function plistEntries(text: string): PlistEntry[] {
  const out: PlistEntry[] = [];
  const token = /<(\/?)(dict|array)>|<(dict|array)\/>|<key>([^<]*)<\/key>/g;
  let depth = 0;
  for (let match = token.exec(text); match; match = token.exec(text)) {
    if (match[2]) {
      depth += match[1] ? -1 : 1;
      continue;
    }
    if (match[3] || depth !== 1) {
      continue;
    }
    const key = unescapeXml(match[4]);
    const after = text.slice(token.lastIndex);
    const value = /^\s*<string>([^<]*)<\/string>/.exec(after) ?? /^\s*<string\/>/.exec(after);
    const lineStart = text.lastIndexOf("\n", match.index) + 1;
    if (value) {
      const valueEnd = token.lastIndex + value[0].length;
      out.push({
        key,
        value: unescapeXml(value[1] ?? ""),
        start: lineStart,
        end: valueEnd,
        valueStart: token.lastIndex + value[0].indexOf("<"),
        valueEnd,
      });
      token.lastIndex = valueEnd;
    } else {
      out.push({ key, start: lineStart, end: token.lastIndex });
    }
  }
  return out;
}

export function readPlist(text: string): Map<string, string | undefined> {
  return new Map(plistEntries(text).map((e) => [e.key, e.value]));
}

export function setPlistString(text: string, key: string, value: string): string {
  const entry = plistEntries(text).find((e) => e.key === key);
  const string = `<string>${escapeXml(value)}</string>`;
  if (entry?.valueStart !== undefined) {
    return text.slice(0, entry.valueStart) + string + text.slice(entry.valueEnd);
  }
  if (entry) {
    throw new Error(`${key} in Info.plist isn't text.`);
  }
  const close = text.lastIndexOf("</dict>");
  if (close === -1) {
    throw new Error("Info.plist has no top-level dict.");
  }
  const indent = /\n([ \t]+)<key>/.exec(text)?.[1] ?? "\t";
  const lineStart = text.lastIndexOf("\n", close) + 1;
  return `${text.slice(0, lineStart)}${indent}<key>${escapeXml(key)}</key>\n${indent}${string}\n${text.slice(lineStart)}`;
}

export function removePlistKey(text: string, key: string): string {
  const entry = plistEntries(text).find((e) => e.key === key);
  if (!entry || entry.valueEnd === undefined) {
    return text;
  }
  const end = text[entry.end] === "\n" ? entry.end + 1 : entry.end;
  return text.slice(0, entry.start) + text.slice(end);
}

/* ---------- project.pbxproj ---------- */

export type XcodeConfig = { id: string; name: string; start: number; end: number; body: string };
export type XcodeList = { id: string; comment: string; configIds: string[] };

export function xcodeConfigs(text: string): XcodeConfig[] {
  const out: XcodeConfig[] = [];
  const pattern = /^\t\t([0-9A-F]{24}) \/\* ([^*]+?) \*\/ = \{\n\t\t\tisa = XCBuildConfiguration;[\s\S]*?\n\t\t\};\n/gm;
  for (const match of text.matchAll(pattern)) {
    const name = /\n\t\t\tname = "?([^";]+)"?;/.exec(match[0])?.[1] ?? match[2];
    out.push({ id: match[1], name, start: match.index!, end: match.index! + match[0].length, body: match[0] });
  }
  return out;
}

export function xcodeLists(text: string): XcodeList[] {
  const out: XcodeList[] = [];
  const pattern = /^\t\t([0-9A-F]{24}) \/\* ([^*]+?) \*\/ = \{\n\t\t\tisa = XCConfigurationList;\n\t\t\tbuildConfigurations = \(\n([\s\S]*?)\t\t\t\);/gm;
  for (const match of text.matchAll(pattern)) {
    out.push({ id: match[1], comment: match[2], configIds: [...match[3].matchAll(/([0-9A-F]{24})/g)].map((m) => m[1]) });
  }
  return out;
}

function setting(body: string, key: string): string | undefined {
  return new RegExp(`\\n\\t+${key} = "?([^";]*)"?;`).exec(body)?.[1];
}

export type XcodeInfo = {
  /** The app's bundle id: Runner's Release configuration. */
  bundleId?: string;
  deploymentTarget?: string;
  /** Runner target configurations by name, with their bundle ids. */
  configs: { name: string; bundleId?: string }[];
};

export function readXcode(text: string): XcodeInfo {
  const configs = xcodeConfigs(text);
  const runnerList = xcodeLists(text).find((l) => /PBXNativeTarget "Runner"/.test(l.comment));
  const runnerConfigs = runnerList
    ? runnerList.configIds.map((id) => configs.find((c) => c.id === id)).filter((c): c is XcodeConfig => Boolean(c))
    : [];
  const release = runnerConfigs.find((c) => c.name === "Release") ?? runnerConfigs[0];
  return {
    bundleId: release ? setting(release.body, "PRODUCT_BUNDLE_IDENTIFIER") : undefined,
    deploymentTarget: /IPHONEOS_DEPLOYMENT_TARGET = "?([\d.]+)"?;/.exec(text)?.[1],
    configs: runnerConfigs.map((c) => ({ name: c.name, bundleId: setting(c.body, "PRODUCT_BUNDLE_IDENTIFIER") })),
  };
}

/** Replaces a bundle id and every id under it (Foo.RunnerTests, Foo.dev…). */
export function setBundleId(text: string, from: string, to: string): string {
  const pattern = new RegExp(`(PRODUCT_BUNDLE_IDENTIFIER = )"?${escapeRegex(from)}((?:\\.[^";]*)?)"?;`, "g");
  return text.replace(pattern, (_m, prefix: string, rest: string) => {
    const value = to + rest;
    return `${prefix}${/^[A-Za-z0-9_.]+$/.test(value) ? value : `"${value}"`};`;
  });
}

export function setDeploymentTarget(text: string, version: string): string {
  return text.replace(/IPHONEOS_DEPLOYMENT_TARGET = "?[\d.]+"?;/g, `IPHONEOS_DEPLOYMENT_TARGET = ${version};`);
}

function newId(taken: Set<string>): string {
  for (;;) {
    let id = "";
    for (let i = 0; i < 24; i++) {
      id += "0123456789ABCDEF"[Math.floor(Math.random() * 16)];
    }
    if (!taken.has(id)) {
      taken.add(id);
      return id;
    }
  }
}

export const BASE_CONFIGS = ["Debug", "Release", "Profile"];

/**
 * Adds Debug-<flavor>, Release-<flavor> and Profile-<flavor> to every
 * configuration list, copied from Debug, Release and Profile. The app target's
 * copies get bundleId + suffix. Flutter picks these by name for --flavor.
 */
export function addXcodeFlavor(text: string, flavor: string, bundleSuffix: string): string {
  const configs = xcodeConfigs(text);
  const lists = xcodeLists(text);
  const taken = new Set([...text.matchAll(/\b([0-9A-F]{24})\b/g)].map((m) => m[1]));
  const appBundle = readXcode(text).bundleId;
  type Insert = { at: number; text: string };
  const inserts: Insert[] = [];

  for (const list of lists) {
    const names = new Set(list.configIds.map((id) => configs.find((c) => c.id === id)?.name));
    for (const id of list.configIds) {
      const base = configs.find((c) => c.id === id);
      if (!base || !BASE_CONFIGS.includes(base.name) || names.has(`${base.name}-${flavor}`)) {
        continue;
      }
      const name = `${base.name}-${flavor}`;
      const copyId = newId(taken);
      let body = base.body
        .replace(`\t\t${base.id} /* ${base.name} */ = {`, `\t\t${copyId} /* ${name} */ = {`)
        .replace(/\n\t\t\tname = "?[^";]+"?;/, `\n\t\t\tname = "${name}";`);
      if (appBundle && bundleSuffix) {
        body = body.replace(
          new RegExp(`(PRODUCT_BUNDLE_IDENTIFIER = )"?${escapeRegex(appBundle)}"?;`),
          `$1${appBundle}${bundleSuffix};`,
        );
      }
      inserts.push({ at: base.end, text: body });
      // In the list, after the base configuration's line.
      const listStart = text.indexOf(`\t\t${list.id} /* `);
      const line = new RegExp(`^\\t+${base.id} /\\* [^*]+ \\*/,\\n`, "m");
      const inList = line.exec(text.slice(listStart));
      if (inList) {
        const indent = /^\t+/.exec(inList[0])![0];
        inserts.push({ at: listStart + inList.index + inList[0].length, text: `${indent}${copyId} /* ${name} */,\n` });
      }
    }
  }
  inserts.sort((a, b) => b.at - a.at);
  let out = text;
  for (const insert of inserts) {
    out = out.slice(0, insert.at) + insert.text + out.slice(insert.at);
  }
  return out;
}

/** Flavor names that have all three configurations in the Runner target. */
export function xcodeFlavors(text: string): string[] {
  const names = readXcode(text).configs.map((c) => c.name);
  const flavors = new Set<string>();
  for (const name of names) {
    const match = /^(?:Debug|Release|Profile)-(.+)$/.exec(name);
    if (match) {
      flavors.add(match[1]);
    }
  }
  return [...flavors].filter((f) => BASE_CONFIGS.every((base) => names.includes(`${base}-${f}`)));
}

/** A scheme for the flavor, from Runner.xcscheme. */
export function flavorScheme(runnerScheme: string, flavor: string): string {
  return runnerScheme.replace(/buildConfiguration = "(Debug|Release|Profile)"/g, `buildConfiguration = "$1-${flavor}"`);
}

/* ---------- Podfile ---------- */

export function readPodfilePlatform(text: string): string | undefined {
  return /^\s*platform\s+:ios,\s*['"]([\d.]+)['"]/m.exec(text)?.[1];
}

export function setPodfilePlatform(text: string, version: string): string {
  if (/^\s*platform\s+:ios,/m.test(text)) {
    return text.replace(/^(\s*platform\s+:ios,\s*)['"][\d.]+['"]/m, `$1'${version}'`);
  }
  return text.replace(/^#\s*platform\s+:ios,\s*['"][\d.]+['"]/m, `platform :ios, '${version}'`);
}

/** Maps the flavor's configurations in `project 'Runner', {...}`. */
export function addPodfileFlavor(text: string, flavor: string): string {
  const match = /project\s+'Runner',\s*\{([\s\S]*?)\}/.exec(text);
  if (!match || match[1].includes(`'Debug-${flavor}'`)) {
    return text;
  }
  const indent = /\n([ \t]+)'/.exec(match[1])?.[1] ?? "  ";
  const lines = [`'Debug-${flavor}' => :debug`, `'Profile-${flavor}' => :release`, `'Release-${flavor}' => :release`]
    .map((l) => `${indent}${l},\n`)
    .join("");
  const closeAt = match.index + match[0].length - 1;
  const lineStart = text.lastIndexOf("\n", closeAt) + 1;
  const before = text.slice(0, lineStart);
  const trimmed = before.replace(/\s+$/, "");
  const head = trimmed.endsWith(",") || trimmed.endsWith("{") ? before : `${trimmed},\n`;
  return head + lines + text.slice(lineStart);
}

/* ---------- permissions ---------- */

export type Capability = {
  id: string;
  label: string;
  android: string[];
  ios?: string;
  /** Shown under the row. */
  note?: string;
  iosHint?: string;
};

export const CAPABILITIES: Capability[] = [
  {
    id: "internet",
    label: "Internet",
    android: ["android.permission.INTERNET"],
    note: "Debug builds get it automatically, so a missing one only breaks release builds.",
  },
  { id: "camera", label: "Camera", android: ["android.permission.CAMERA"], ios: "NSCameraUsageDescription", iosHint: "Take photos for your profile." },
  { id: "microphone", label: "Microphone", android: ["android.permission.RECORD_AUDIO"], ios: "NSMicrophoneUsageDescription", iosHint: "Record voice notes." },
  {
    id: "location",
    label: "Location while in use",
    android: ["android.permission.ACCESS_FINE_LOCATION", "android.permission.ACCESS_COARSE_LOCATION"],
    ios: "NSLocationWhenInUseUsageDescription",
    iosHint: "Show places near you.",
  },
  {
    id: "locationAlways",
    label: "Location in background",
    android: ["android.permission.ACCESS_BACKGROUND_LOCATION"],
    ios: "NSLocationAlwaysAndWhenInUseUsageDescription",
    iosHint: "Track your route while the app is closed.",
  },
  { id: "photos", label: "Photo library", android: ["android.permission.READ_MEDIA_IMAGES"], ios: "NSPhotoLibraryUsageDescription", iosHint: "Pick photos to share." },
  { id: "photosAdd", label: "Save to photos", android: [], ios: "NSPhotoLibraryAddUsageDescription", iosHint: "Save images you create." },
  { id: "contacts", label: "Contacts", android: ["android.permission.READ_CONTACTS"], ios: "NSContactsUsageDescription", iosHint: "Find friends who use the app." },
  {
    id: "calendar",
    label: "Calendar",
    android: ["android.permission.READ_CALENDAR", "android.permission.WRITE_CALENDAR"],
    ios: "NSCalendarsFullAccessUsageDescription",
    iosHint: "Add events to your calendar.",
  },
  {
    id: "bluetooth",
    label: "Bluetooth",
    android: ["android.permission.BLUETOOTH_SCAN", "android.permission.BLUETOOTH_CONNECT"],
    ios: "NSBluetoothAlwaysUsageDescription",
    iosHint: "Connect to nearby devices.",
  },
  {
    id: "notifications",
    label: "Notifications",
    android: ["android.permission.POST_NOTIFICATIONS"],
    note: "iOS asks at runtime: no Info.plist key.",
  },
  { id: "vibrate", label: "Vibration", android: ["android.permission.VIBRATE"] },
  { id: "biometrics", label: "Face ID / fingerprint", android: ["android.permission.USE_BIOMETRIC"], ios: "NSFaceIDUsageDescription", iosHint: "Unlock the app with Face ID." },
  { id: "speech", label: "Speech recognition", android: [], ios: "NSSpeechRecognitionUsageDescription", iosHint: "Turn your voice into text." },
  { id: "motion", label: "Motion & fitness", android: ["android.permission.ACTIVITY_RECOGNITION"], ios: "NSMotionUsageDescription", iosHint: "Count your steps." },
  { id: "tracking", label: "Ad tracking", android: ["com.google.android.gms.permission.AD_ID"], ios: "NSUserTrackingUsageDescription", iosHint: "Show ads that fit you better." },
];
