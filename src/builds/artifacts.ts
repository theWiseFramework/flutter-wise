/* Recognising Flutter build outputs from their paths inside build/. Pure, so
   it can be unit tested; scan.ts walks the folder. */

export type Platform = "android" | "ios" | "macos" | "web" | "windows" | "linux";
export type BuildMode = "debug" | "profile" | "release";

export type ArtifactKind =
  | "apk"
  | "aab"
  | "ipa"
  | "xcarchive"
  | "ios-app"
  | "simulator-app"
  | "macos-app"
  | "web"
  | "windows"
  | "linux";

export type Artifact = {
  /** Path inside build/, with forward slashes. */
  path: string;
  platform: Platform;
  kind: ArtifactKind;
  mode?: BuildMode;
  flavor?: string;
  /** For split APKs. */
  abi?: string;
  /** Lower is preferred when two paths are the same build (Flutter copies some outputs). */
  rank: number;
};

const ABIS = ["armeabi-v7a", "arm64-v8a", "x86_64", "x86"];

function asMode(text: string | undefined): BuildMode | undefined {
  const lower = text?.toLowerCase();
  return lower === "debug" || lower === "profile" || lower === "release" ? lower : undefined;
}

/** "prodRelease" → { flavor: "prod", mode: "release" }; "release" → { mode: "release" }. */
export function splitVariant(variant: string): { flavor?: string; mode?: BuildMode } {
  const match = /^(.*?)(Debug|Profile|Release)$/.exec(variant);
  if (match && match[1]) {
    return { flavor: match[1], mode: asMode(match[2]) };
  }
  return { mode: asMode(variant) };
}

/** "app-arm64-v8a-prod-release.apk" → abi, flavor, mode. */
export function parseApkName(name: string): { abi?: string; flavor?: string; mode?: BuildMode } {
  let rest = name.replace(/\.apk$/, "").replace(/^app-/, "");
  let abi: string | undefined;
  for (const candidate of ABIS) {
    if (rest.startsWith(`${candidate}-`)) {
      abi = candidate;
      rest = rest.slice(candidate.length + 1);
      break;
    }
  }
  const parts = rest.split("-");
  const mode = asMode(parts[parts.length - 1]);
  const flavor = mode && parts.length > 1 ? parts.slice(0, -1).join("-") : undefined;
  return { abi, flavor, mode };
}

/** What a path inside build/ is, or undefined if it isn't an output. */
export function classify(path: string): Artifact | undefined {
  const p = path.replace(/\\/g, "/");
  let m: RegExpExecArray | null;

  if ((m = /^app\/outputs\/flutter-apk\/([^/]+\.apk)$/.exec(p))) {
    return { path: p, platform: "android", kind: "apk", ...parseApkName(m[1]), rank: 0 };
  }
  if ((m = /^app\/outputs\/apk\/(?:([^/]+)\/)?(debug|profile|release)\/([^/]+\.apk)$/.exec(p))) {
    const name = parseApkName(m[3]);
    return { path: p, platform: "android", kind: "apk", ...name, flavor: m[1] ?? name.flavor, mode: asMode(m[2]), rank: 1 };
  }
  if ((m = /^app\/outputs\/bundle\/([^/]+)\/[^/]+\.aab$/.exec(p))) {
    return { path: p, platform: "android", kind: "aab", ...splitVariant(m[1]), rank: 0 };
  }
  if (/^ios\/ipa\/[^/]+\.ipa$/.test(p)) {
    return { path: p, platform: "ios", kind: "ipa", rank: 0 };
  }
  if (/^ios\/archive\/[^/]+\.xcarchive$/.test(p)) {
    return { path: p, platform: "ios", kind: "xcarchive", rank: 0 };
  }
  if ((m = /^ios\/(iphoneos|iphonesimulator)\/[^/]+\.app$/.exec(p))) {
    return { path: p, platform: "ios", kind: m[1] === "iphoneos" ? "ios-app" : "simulator-app", rank: 1 };
  }
  if ((m = /^ios\/(Debug|Profile|Release)(?:-([^/]+?))?-(iphoneos|iphonesimulator)\/[^/]+\.app$/.exec(p))) {
    return {
      path: p,
      platform: "ios",
      kind: m[3] === "iphoneos" ? "ios-app" : "simulator-app",
      mode: asMode(m[1]),
      flavor: m[2],
      rank: 0,
    };
  }
  if ((m = /^macos\/Build\/Products\/(Debug|Profile|Release)(?:-([^/]+))?\/[^/]+\.app$/.exec(p))) {
    return { path: p, platform: "macos", kind: "macos-app", mode: asMode(m[1]), flavor: m[2], rank: 0 };
  }
  if (p === "web") {
    return { path: p, platform: "web", kind: "web", rank: 0 };
  }
  if ((m = /^windows\/(?:[^/]+\/)?runner\/(Debug|Profile|Release)$/.exec(p))) {
    return { path: p, platform: "windows", kind: "windows", mode: asMode(m[1]), rank: 0 };
  }
  if ((m = /^linux\/(?:[^/]+\/)?(debug|profile|release)\/bundle$/.exec(p))) {
    return { path: p, platform: "linux", kind: "linux", mode: asMode(m[1]), rank: 0 };
  }
  return undefined;
}

/**
 * Drops copies: Flutter copies outputs to a second, friendlier path (an APK to
 * flutter-apk/, a Runner.app to ios/iphonesimulator/). Two artifacts of the
 * same kind and size are taken as one; the better-ranked path stays, with
 * whatever mode and flavor either one knew.
 */
export function dedupe<T extends Artifact & { size: number }>(artifacts: T[]): T[] {
  const kept: T[] = [];
  for (const artifact of [...artifacts].sort((a, b) => a.rank - b.rank)) {
    const twin = kept.find(
      (k) =>
        k.kind === artifact.kind &&
        k.size === artifact.size &&
        k.abi === artifact.abi &&
        (!k.mode || !artifact.mode || k.mode === artifact.mode) &&
        (!k.flavor || !artifact.flavor || k.flavor === artifact.flavor),
    );
    if (twin) {
      twin.mode ??= artifact.mode;
      twin.flavor ??= artifact.flavor;
    } else {
      kept.push({ ...artifact });
    }
  }
  return kept;
}

/** The `flutter build` arguments that make this kind of artifact again. */
export function buildArgs(target: {
  kind: ArtifactKind;
  mode?: BuildMode;
  flavor?: string;
  envFile?: string;
}): string[] {
  const sub: Record<ArtifactKind, string[]> = {
    apk: ["apk"],
    aab: ["appbundle"],
    ipa: ["ipa"],
    xcarchive: ["ipa"],
    "ios-app": ["ios"],
    "simulator-app": ["ios", "--simulator"],
    "macos-app": ["macos"],
    web: ["web"],
    windows: ["windows"],
    linux: ["linux"],
  };
  const args = ["build", ...sub[target.kind]];
  // Release is flutter build's default. Simulator builds can only be debug.
  const mode = target.kind === "simulator-app" ? "debug" : (target.mode ?? "release");
  if (mode !== "release") {
    args.push(`--${mode}`);
  }
  if (target.flavor) {
    args.push("--flavor", target.flavor);
  }
  if (target.envFile) {
    args.push(`--dart-define-from-file=${target.envFile}`);
  }
  return args;
}

export const KIND_LABELS: Record<ArtifactKind, string> = {
  apk: "APK",
  aab: "App Bundle",
  ipa: "IPA",
  xcarchive: "Xcode archive",
  "ios-app": "iOS app",
  "simulator-app": "Simulator app",
  "macos-app": "macOS app",
  web: "Web",
  windows: "Windows app",
  linux: "Linux bundle",
};
