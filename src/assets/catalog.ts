/* Sorting assets into kinds, matching them to pubspec.yaml and writing the
   Dart that loads them. Pure, so it can be unit tested. */
import { parse } from "yaml";

export type AssetKind =
  | "image"
  | "svg"
  | "font"
  | "audio"
  | "video"
  | "lottie"
  | "rive"
  | "shader"
  | "data"
  | "other";

const BY_EXTENSION: Record<string, AssetKind> = {
  png: "image",
  jpg: "image",
  jpeg: "image",
  gif: "image",
  webp: "image",
  bmp: "image",
  ico: "image",
  avif: "image",
  svg: "svg",
  ttf: "font",
  otf: "font",
  woff: "font",
  woff2: "font",
  mp3: "audio",
  wav: "audio",
  ogg: "audio",
  m4a: "audio",
  aac: "audio",
  flac: "audio",
  opus: "audio",
  mp4: "video",
  webm: "video",
  mov: "video",
  m4v: "video",
  lottie: "lottie",
  riv: "rive",
  frag: "shader",
  json: "data",
  yaml: "data",
  yml: "data",
  csv: "data",
  txt: "data",
  md: "data",
  xml: "data",
  html: "data",
};

export function extensionOf(file: string): string {
  const match = /\.([^./]+)$/.exec(file);
  return match ? match[1].toLowerCase() : "";
}

export function kindOf(file: string): AssetKind {
  return BY_EXTENSION[extensionOf(file)] ?? "other";
}

/** A Lottie animation is JSON with a version, a frame rate and layers. */
export function isLottie(value: unknown): boolean {
  if (!value || typeof value !== "object") {
    return false;
  }
  const v = value as Record<string, unknown>;
  return typeof v.v === "string" && typeof v.fr === "number" && Array.isArray(v.layers);
}

/** "assets/images/2.0x/logo.png" → base "assets/images/logo.png", scale 2. */
export function variantOf(path: string): { base: string; scale: number } {
  const match = /^(.*\/)?(\d+(?:\.\d+)?)x\/([^/]+)$/.exec(path);
  if (!match) {
    return { base: path, scale: 1 };
  }
  return { base: `${match[1] ?? ""}${match[3]}`, scale: Number(match[2]) };
}

export type FontEntry = { family: string; asset: string; weight?: number; style?: string };

export type PubspecFlutter = {
  assets: string[];
  fonts: FontEntry[];
  shaders: string[];
  /** Every package in dependencies and dev_dependencies. */
  packages: string[];
};

export function readPubspec(text: string): PubspecFlutter {
  let doc: Record<string, unknown> = {};
  try {
    doc = (parse(text) as Record<string, unknown>) ?? {};
  } catch {
    // A half-edited pubspec: nothing is declared.
  }
  const flutter = (doc.flutter ?? {}) as Record<string, unknown>;
  const list = (value: unknown) => (Array.isArray(value) ? value : []);
  const assets = list(flutter.assets).flatMap((entry) => {
    if (typeof entry === "string") {
      return [entry];
    }
    if (entry && typeof entry === "object" && typeof (entry as { path?: unknown }).path === "string") {
      return [(entry as { path: string }).path];
    }
    return [];
  });
  const fonts = list(flutter.fonts).flatMap((family) => {
    const f = family as { family?: unknown; fonts?: unknown };
    if (typeof f?.family !== "string") {
      return [];
    }
    return list(f.fonts).flatMap((font) => {
      const entry = font as { asset?: unknown; weight?: unknown; style?: unknown };
      return typeof entry?.asset === "string"
        ? [{
            family: f.family as string,
            asset: entry.asset,
            weight: typeof entry.weight === "number" ? entry.weight : undefined,
            style: typeof entry.style === "string" ? entry.style : undefined,
          }]
        : [];
    });
  });
  const shaders = list(flutter.shaders).filter((s): s is string => typeof s === "string");
  const keys = (value: unknown) => (value && typeof value === "object" ? Object.keys(value) : []);
  return { assets, fonts, shaders, packages: [...keys(doc.dependencies), ...keys(doc.dev_dependencies)] };
}

/**
 * Whether pubspec.yaml makes this file loadable. A folder entry covers the
 * files directly in it, not its subfolders: Flutter doesn't recurse. Variant
 * folders (2.0x/) come along with their base image's folder.
 */
export function isDeclared(path: string, declared: PubspecFlutter): boolean {
  const { base } = variantOf(path);
  const dir = base.includes("/") ? base.slice(0, base.lastIndexOf("/") + 1) : "";
  const entries = [...declared.assets, ...declared.shaders];
  if (entries.some((entry) => entry === path || entry === base || (entry.endsWith("/") && entry === dir))) {
    return true;
  }
  return declared.fonts.some((font) => font.asset === path);
}

/** The folder entry that would make this file loadable. */
export function folderEntry(path: string): string {
  const { base } = variantOf(path);
  return base.includes("/") ? base.slice(0, base.lastIndexOf("/") + 1) : base;
}

export type Snippet = { label: string; code: string };

/** Dart that loads the asset, preferring the packages the project already has. */
export function snippetsFor(path: string, kind: AssetKind, packages: string[], fontFamily?: string): Snippet[] {
  const has = (name: string) => packages.includes(name);
  const q = `'${path.replace(/'/g, "\\'")}'`;
  const noAssetsPrefix = `'${path.replace(/^assets\//, "")}'`;
  switch (kind) {
    case "image":
      return [
        { label: "Image", code: `Image.asset(${q})` },
        { label: "ImageProvider", code: `const AssetImage(${q})` },
      ];
    case "svg":
      return [
        { label: has("flutter_svg") ? "flutter_svg" : "flutter_svg (not installed)", code: `SvgPicture.asset(${q})` },
        { label: "Image (vector_graphics)", code: `Image.asset(${q})` },
      ].slice(0, has("flutter_svg") ? 1 : 2);
    case "lottie":
      return [{ label: has("lottie") ? "lottie" : "lottie (not installed)", code: `Lottie.asset(${q})` }];
    case "rive":
      return [{ label: has("rive") ? "rive" : "rive (not installed)", code: `RiveAnimation.asset(${q})` }];
    case "audio": {
      const options: Snippet[] = [];
      if (has("flutter_soloud")) {
        options.push({ label: "flutter_soloud", code: `final source = await SoLoud.instance.loadAsset(${q});\nawait SoLoud.instance.play(source);` });
      }
      if (has("audioplayers")) {
        options.push({ label: "audioplayers", code: `await AudioPlayer().play(AssetSource(${noAssetsPrefix}));` });
      }
      if (has("just_audio")) {
        options.push({ label: "just_audio", code: `final player = AudioPlayer();\nawait player.setAsset(${q});\nplayer.play();` });
      }
      if (!options.length) {
        options.push({ label: "audioplayers", code: `await AudioPlayer().play(AssetSource(${noAssetsPrefix}));` });
      }
      return options;
    }
    case "video":
      return [{ label: "video_player", code: `final controller = VideoPlayerController.asset(${q});\nawait controller.initialize();` }];
    case "font":
      return fontFamily
        ? [{ label: "TextStyle", code: `TextStyle(fontFamily: '${fontFamily}')` }]
        : [{ label: "Declare in pubspec.yaml", code: `fonts:\n  - family: ${guessFamily(path)}\n    fonts:\n      - asset: ${path}` }];
    case "shader":
      return [{ label: "FragmentProgram", code: `final program = await FragmentProgram.fromAsset(${q});` }];
    case "data":
      return [{ label: "rootBundle", code: `final text = await rootBundle.loadString(${q});` }];
    default:
      return [{ label: "rootBundle", code: `final bytes = await rootBundle.load(${q});` }];
  }
}

/** "assets/fonts/Inter-Bold.ttf" → "Inter". */
export function guessFamily(path: string): string {
  const name = path.split("/").pop()!.replace(/\.[^.]+$/, "");
  return name.split(/[-_ ]/)[0] || name;
}
