import * as os from "node:os";
import * as path from "node:path";

/** Entry format of `vsicons.associations.files` and `vsicons.associations.folders`. */
export type VsiconsAssociation = {
  icon?: string;
  extensions?: string[];
  filename?: boolean;
  format?: string;
  [key: string]: unknown;
};

type IconFormat = "svg" | "png";

type IconSource = {
  name: string;
  /** File in `assets/icons`. */
  asset: string;
  /** File or folder names that get this icon. */
  matches: string[];
};

export type IconCopy = { asset: string; target: string };

/**
 * Marks entries and files as ours. It must not collide with vscode-icons' own
 * icon names, otherwise its built-in mappings would pick up our files too.
 */
const PREFIX = "flutterwise_";

const FILE_ICONS: IconSource[] = [
  { name: "shorebird", asset: "file_type_shorebird.svg", matches: ["shorebird.yaml"] },
  { name: "firebase", asset: "file_type_firebase.svg", matches: ["firebase.json"] },
  { name: "flutter", asset: "file_type_flutter.svg", matches: [".metadata"] },
  { name: "package", asset: "file_type_package.svg", matches: ["pubspec.yaml"] },
  { name: "git", asset: "file_type_git.svg", matches: [".gitignore"] },
  { name: "fvm", asset: "file_type_fvm.png", matches: [".fvmrc"] },
  { name: "readme", asset: "file_type_readme.svg", matches: ["readme.md"] },
  { name: "router", asset: "file_type_router.svg", matches: ["router.dart", "routes.dart"] },
  { name: "common", asset: "file_type_common.svg", matches: ["common.dart"] },
];

const FOLDER_ICONS: IconSource[] = [
  { name: "test", asset: "file_type_test.svg", matches: ["test"] },
  { name: "github", asset: "file_type_github.svg", matches: [".github"] },
  { name: "dash", asset: "file_type_dash.png", matches: ["lib"] },
  { name: "android", asset: "file_type_android.svg", matches: ["android"] },
  { name: "ios", asset: "file_type_ios.svg", matches: ["ios"] },
  { name: "web", asset: "folder_type_web.svg", matches: ["web"] },
  { name: "macos", asset: "folder_type_macos.svg", matches: ["macos"] },
  { name: "linux", asset: "folder_type_linux.svg", matches: ["linux"] },
  { name: "windows", asset: "folder_type_windows.svg", matches: ["windows"] },
  { name: "xcode", asset: "folder_type_xcode.svg", matches: ["runner"] },
  { name: "config", asset: "folder_type_config.svg", matches: ["config"] },
  { name: "firebase", asset: "file_type_firebase.svg", matches: ["firebase"] },
];

function formatOf(asset: string): IconFormat {
  return asset.endsWith(".png") ? "png" : "svg";
}

export function fileAssociations(): VsiconsAssociation[] {
  return FILE_ICONS.map(({ name, asset, matches }) => ({
    icon: PREFIX + name,
    extensions: [...matches],
    filename: true,
    format: formatOf(asset),
  }));
}

export function folderAssociations(): VsiconsAssociation[] {
  return FOLDER_ICONS.map(({ name, asset, matches }) => ({
    icon: PREFIX + name,
    extensions: [...matches],
    format: formatOf(asset),
  }));
}

/** Files to copy, renamed to the names vscode-icons looks for. */
export function iconCopies(): IconCopy[] {
  const files = FILE_ICONS.map(({ name, asset }) => ({
    asset,
    target: `file_type_${PREFIX}${name}.${formatOf(asset)}`,
  }));
  // vscode-icons needs an "_opened" file for every folder icon.
  const folders = FOLDER_ICONS.flatMap(({ name, asset }) =>
    ["", "_opened"].map((suffix) => ({
      asset,
      target: `folder_type_${PREFIX}${name}${suffix}.${formatOf(asset)}`,
    })),
  );
  return [...files, ...folders];
}

export function isOurAssociation(entry: VsiconsAssociation): boolean {
  return typeof entry?.icon === "string" && entry.icon.startsWith(PREFIX);
}

export function isOurIconFile(fileName: string): boolean {
  return new RegExp(`^(file|folder)_type_${PREFIX}`).test(fileName);
}

export function withoutOurs(existing: VsiconsAssociation[]): VsiconsAssociation[] {
  return existing.filter((entry) => !isOurAssociation(entry));
}

/** Ours go first: vscode-icons lets later entries win, so the user's do. */
export function mergeAssociations(
  existing: VsiconsAssociation[],
  ours: VsiconsAssociation[],
): VsiconsAssociation[] {
  return [...ours, ...withoutOurs(existing)];
}

/**
 * Where vscode-icons looks for custom icons when `vsicons.customIconFolderPath`
 * is empty. Mirrors its `getAppUserDirPath`, which hardcodes these names.
 */
export function defaultIconParentDir(
  appName: string,
  env: NodeJS.ProcessEnv = process.env,
  platform: NodeJS.Platform = process.platform,
  home: string = os.homedir(),
): string {
  if (env.VSCODE_PORTABLE) {
    return path.join(env.VSCODE_PORTABLE, "user-data", "User");
  }

  const isDev = /dev/i.test(appName);
  const product = /insiders/i.test(appName)
    ? "Code - Insiders"
    : !isDev && /oss/i.test(appName)
      ? "Code - OSS"
      : isDev
        ? "code-oss-dev"
        : "Code";
  const appData =
    platform === "darwin"
      ? path.join(home, "Library", "Application Support")
      : platform === "win32"
        ? (env.APPDATA ?? path.join(home, "AppData", "Roaming"))
        : path.join(home, ".config");

  return path.join(appData, product, "User");
}
