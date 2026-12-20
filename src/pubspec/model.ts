/* Reading pubspec.yaml, pubspec.lock and `pub outdated`, and the edits the
   pubspec page makes. Pure, so it can be unit tested. */
import { isMap, isScalar, parse } from "yaml";
import { editYaml } from "./edit";

export type Section = "dependencies" | "dev_dependencies" | "dependency_overrides";
export const SECTIONS: Section[] = ["dependencies", "dev_dependencies", "dependency_overrides"];

export type Dependency = {
  name: string;
  section: Section;
  source: "hosted" | "sdk" | "path" | "git" | "workspace";
  /** The version constraint, or what stands for it (a path, a git url). */
  constraint: string;
};

export type PubspecModel = {
  name: string;
  description: string;
  version: string;
  publishTo: string;
  sdk: string;
  flutterSdk: string;
  isFlutter: boolean;
  dependencies: Dependency[];
  workspace: string[];
  isWorkspaceMember: boolean;
  flutter: { assets: number; fonts: string[]; generate: boolean; materialDesign: boolean; shaders: number };
};

function str(value: unknown): string {
  return typeof value === "string" || typeof value === "number" ? String(value) : "";
}

function describe(value: unknown): Pick<Dependency, "source" | "constraint"> {
  if (value === null || value === undefined) {
    return { source: "hosted", constraint: "any" };
  }
  if (typeof value === "string" || typeof value === "number") {
    return { source: "hosted", constraint: String(value) };
  }
  const v = value as Record<string, unknown>;
  if ("sdk" in v) {
    return { source: "sdk", constraint: str(v.sdk) };
  }
  if ("path" in v) {
    return { source: "path", constraint: str(v.path) };
  }
  if ("git" in v) {
    const git = v.git;
    const url = typeof git === "string" ? git : str((git as Record<string, unknown>)?.url);
    const ref = typeof git === "object" ? str((git as Record<string, unknown>)?.ref) : "";
    return { source: "git", constraint: ref ? `${url}#${ref}` : url };
  }
  return { source: "hosted", constraint: str(v.version) || "any" };
}

export function readModel(text: string): PubspecModel {
  const doc = (parse(text) ?? {}) as Record<string, unknown>;
  const env = (doc.environment ?? {}) as Record<string, unknown>;
  const flutter = (doc.flutter ?? {}) as Record<string, unknown>;
  const dependencies: Dependency[] = [];
  for (const section of SECTIONS) {
    const map = doc[section];
    if (map && typeof map === "object") {
      for (const [name, value] of Object.entries(map)) {
        dependencies.push({ name, section, ...describe(value) });
      }
    }
  }
  const list = (value: unknown) => (Array.isArray(value) ? value : []);
  const deps = (doc.dependencies ?? {}) as Record<string, unknown>;
  // Workspace members resolve locally: their folder name is (almost always) the package name.
  const members = new Set(list(doc.workspace).map((w) => str(w).replace(/\/+$/, "").split("/").pop()));
  for (const dep of dependencies) {
    if (dep.source === "hosted" && members.has(dep.name)) {
      dep.source = "workspace";
    }
  }
  return {
    name: str(doc.name),
    description: str(doc.description),
    version: str(doc.version),
    publishTo: str(doc.publish_to),
    sdk: str(env.sdk),
    flutterSdk: str(env.flutter),
    isFlutter: Boolean(deps.flutter && typeof deps.flutter === "object" && (deps.flutter as { sdk?: unknown }).sdk === "flutter"),
    dependencies,
    workspace: list(doc.workspace).map(str).filter(Boolean),
    isWorkspaceMember: doc.resolution === "workspace",
    flutter: {
      assets: list(flutter.assets).length,
      fonts: list(flutter.fonts).map((f) => str((f as Record<string, unknown>)?.family)).filter(Boolean),
      generate: flutter.generate === true,
      materialDesign: flutter["uses-material-design"] === true,
      shaders: list(flutter.shaders).length,
    },
  };
}

export type Locked = { version: string; kind: "direct main" | "direct dev" | "direct overridden" | "transitive" | string };

export function readLock(text: string): Map<string, Locked> {
  const locked = new Map<string, Locked>();
  try {
    const doc = (parse(text) ?? {}) as { packages?: Record<string, { version?: unknown; dependency?: unknown }> };
    for (const [name, info] of Object.entries(doc.packages ?? {})) {
      locked.set(name, { version: str(info?.version), kind: str(info?.dependency) });
    }
  } catch {
    // No lock or a broken one: nothing resolved.
  }
  return locked;
}

export type Outdated = {
  current?: string;
  upgradable?: string;
  resolvable?: string;
  latest?: string;
  discontinued: boolean;
  /** The resolved version has a security advisory. */
  advisory: boolean;
  /** The resolved version was retracted by its author. */
  retracted: boolean;
};

/** Reads `pub outdated --json`. */
export function readOutdated(json: string): Map<string, Outdated> {
  const result = new Map<string, Outdated>();
  const start = json.indexOf("{");
  if (start === -1) {
    return result;
  }
  const data = JSON.parse(json.slice(start)) as { packages?: Record<string, unknown>[] };
  const version = (value: unknown) => str((value as { version?: unknown } | null)?.version) || undefined;
  for (const p of data.packages ?? []) {
    result.set(str(p.package), {
      current: version(p.current),
      upgradable: version(p.upgradable),
      resolvable: version(p.resolvable),
      latest: version(p.latest),
      discontinued: p.isDiscontinued === true,
      advisory: p.isCurrentAffectedByAdvisory === true,
      retracted: p.isCurrentRetracted === true,
    });
  }
  return result;
}

function parts(version: string): number[] {
  return version.split(/[-+]/)[0].split(".").map((n) => Number(n) || 0);
}

/** Positive when a is newer. Pre-release and build parts are ignored. */
export function compareVersions(a: string, b: string): number {
  const [x, y] = [parts(a), parts(b)];
  for (let i = 0; i < 3; i++) {
    if ((x[i] ?? 0) !== (y[i] ?? 0)) {
      return (x[i] ?? 0) - (y[i] ?? 0);
    }
  }
  return 0;
}

/** Whether moving from a to b is a breaking change by semver (0.x counts the minor). */
export function isBreaking(from: string, to: string): boolean {
  const [a, b] = [parts(from), parts(to)];
  return a[0] === 0 && b[0] === 0 ? a[1] !== b[1] : a[0] !== b[0];
}

export type BumpPart = "major" | "minor" | "patch" | "build";

/** "1.2.3+7" bumped. Every bump raises the build number too, as the stores need. */
export function bumpVersion(version: string, part: BumpPart): string {
  const match = /^(\d+)\.(\d+)\.(\d+)(-[^+]*)?(?:\+(\d+))?$/.exec(version.trim());
  if (!match) {
    throw new Error(`"${version}" isn't a version like 1.2.3+4.`);
  }
  let [major, minor, patch] = [Number(match[1]), Number(match[2]), Number(match[3])];
  const build = match[5] !== undefined ? Number(match[5]) : undefined;
  let pre = match[4] ?? "";
  if (part === "major") {
    [major, minor, patch, pre] = [major + 1, 0, 0, ""];
  } else if (part === "minor") {
    [minor, patch, pre] = [minor + 1, 0, ""];
  } else if (part === "patch") {
    [patch, pre] = [patch + 1, ""];
  }
  const nextBuild = build !== undefined ? build + 1 : part === "build" ? 1 : undefined;
  return `${major}.${minor}.${patch}${pre}${nextBuild !== undefined ? `+${nextBuild}` : ""}`;
}

export function isVersion(text: string): boolean {
  return /^\d+\.\d+\.\d+(-[0-9A-Za-z.-]+)?(\+\d+)?$/.test(text.trim());
}

export function setVersion(text: string, version: string): string {
  return editYaml(text, (doc) => doc.set("version", version));
}

export function setSdk(text: string, key: "sdk" | "flutter", value: string): string {
  return editYaml(text, (doc) => {
    if (value) {
      doc.setIn(["environment", key], value);
    } else {
      doc.deleteIn(["environment", key]);
    }
  });
}

/** Sets a hosted dependency's constraint, in plain or map form. */
export function setConstraint(text: string, section: Section, name: string, constraint: string): string {
  return editYaml(text, (doc) => {
    const node = doc.getIn([section, name], true);
    if (isMap(node)) {
      node.set("version", constraint);
    } else {
      doc.setIn([section, name], constraint);
    }
  });
}

/** Moves a dependency between dependencies and dev_dependencies, keeping its spec. */
export function moveDependency(text: string, name: string, from: Section, to: Section): string {
  return editYaml(text, (doc) => {
    const node = doc.getIn([from, name], true);
    if (node === undefined) {
      return;
    }
    const value = isScalar(node) ? node.value : node;
    doc.deleteIn([from, name]);
    const target = doc.get(to);
    if (!isMap(target)) {
      doc.set(to, doc.createNode({}));
    }
    doc.setIn([to, name], value);
    // An empty section is left as {}: drop it.
    const left = doc.get(from);
    if (isMap(left) && left.items.length === 0) {
      doc.delete(from);
    }
  });
}

/** Packages imported with package:name/... in some Dart sources. */
export function importedPackages(sources: string[]): Set<string> {
  const names = new Set<string>();
  const pattern = /(?:import|export|part)\s+['"]package:([a-zA-Z0-9_]+)\//g;
  for (const source of sources) {
    for (const match of source.matchAll(pattern)) {
      names.add(match[1]);
    }
  }
  return names;
}

/** Packages that are used without a Dart import, or only by tools. */
export const NO_IMPORT_NEEDED = new Set([
  "flutter",
  "cupertino_icons",
  "flutter_localizations",
  "flutter_launcher_icons",
  "flutter_native_splash",
  "intl_utils",
]);
