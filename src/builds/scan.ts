import * as fs from "node:fs/promises";
import * as path from "node:path";
import { execCmd } from "../core/exec";
import { classify, dedupe, type Artifact } from "./artifacts";

export type FoundBuild = Artifact & {
  size: number;
  /** Milliseconds since the epoch. */
  modified: number;
  version?: string;
  appId?: string;
};

async function entries(dir: string) {
  return fs.readdir(dir, { withFileTypes: true }).catch(() => []);
}

/** Every file under dir down to depth levels, as paths relative to base. */
async function walkFiles(base: string, dir: string, depth: number, out: string[]): Promise<void> {
  for (const entry of await entries(dir)) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory() && depth > 0) {
      await walkFiles(base, full, depth - 1, out);
    } else if (entry.isFile()) {
      out.push(path.relative(base, full));
    }
  }
}

async function children(dir: string, test: (name: string, isDir: boolean) => boolean): Promise<string[]> {
  return (await entries(dir))
    .filter((entry) => test(entry.name, entry.isDirectory()))
    .map((entry) => path.join(dir, entry.name));
}

/** The paths, relative to build/, worth classifying. Only the folders outputs go in are read. */
async function candidates(buildDir: string): Promise<string[]> {
  const found: string[] = [];
  const rel = (p: string) => path.relative(buildDir, p);

  await walkFiles(buildDir, path.join(buildDir, "app", "outputs"), 3, found);

  for (const dir of await children(path.join(buildDir, "ios"), (_, isDir) => isDir)) {
    const name = path.basename(dir);
    if (name === "ipa") {
      found.push(...(await children(dir, (n) => n.endsWith(".ipa"))).map(rel));
    } else {
      found.push(...(await children(dir, (n, isDir) => isDir && (n.endsWith(".app") || n.endsWith(".xcarchive")))).map(rel));
    }
  }

  for (const dir of await children(path.join(buildDir, "macos", "Build", "Products"), (_, isDir) => isDir)) {
    found.push(...(await children(dir, (n, isDir) => isDir && n.endsWith(".app"))).map(rel));
  }

  if (await fs.stat(path.join(buildDir, "web", "index.html")).catch(() => undefined)) {
    found.push("web");
  }

  const windows = path.join(buildDir, "windows");
  for (const runner of [path.join(windows, "runner"), ...(await children(windows, (_, d) => d)).map((d) => path.join(d, "runner"))]) {
    found.push(...(await children(runner, (_, d) => d)).map(rel));
  }

  const linux = path.join(buildDir, "linux");
  for (const arch of await children(linux, (_, d) => d)) {
    for (const mode of await children(arch, (_, d) => d)) {
      found.push(rel(path.join(mode, "bundle")));
    }
  }

  return found.map((p) => p.split(path.sep).join("/"));
}

async function sizeOf(target: string): Promise<number> {
  const stat = await fs.lstat(target).catch(() => undefined);
  if (!stat) {
    return 0;
  }
  if (!stat.isDirectory()) {
    return stat.size;
  }
  let total = 0;
  for (const entry of await entries(target)) {
    total += await sizeOf(path.join(target, entry.name));
  }
  return total;
}

type Version = { version?: string; appId?: string };

/** Versions of APKs, from Gradle's output-metadata.json files. */
async function apkVersions(buildDir: string): Promise<Map<string, Version>> {
  const versions = new Map<string, Version>();
  const files: string[] = [];
  await walkFiles(buildDir, path.join(buildDir, "app", "outputs", "apk"), 2, files);
  for (const file of files.filter((f) => f.endsWith("output-metadata.json"))) {
    try {
      const meta = JSON.parse(await fs.readFile(path.join(buildDir, file), "utf8"));
      for (const element of meta.elements ?? []) {
        if (element.outputFile) {
          versions.set(element.outputFile, {
            version: element.versionName ? `${element.versionName} (${element.versionCode})` : undefined,
            appId: meta.applicationId,
          });
        }
      }
    } catch {
      // A half-written file during a build: skip it.
    }
  }
  return versions;
}

/** Version and bundle id from an Apple app's Info.plist (often binary, so plutil reads it). */
async function appleVersion(bundle: string): Promise<Version> {
  if (process.platform !== "darwin") {
    return {};
  }
  const plist = [path.join(bundle, "Info.plist"), path.join(bundle, "Contents", "Info.plist")];
  for (const file of plist) {
    if (!(await fs.stat(file).catch(() => undefined))) {
      continue;
    }
    const result = await execCmd("plutil", ["-convert", "json", "-o", "-", file], undefined, 5000);
    try {
      const info = JSON.parse(result.stdout);
      const props = info.ApplicationProperties ?? info;
      const short = props.CFBundleShortVersionString;
      const build = props.CFBundleVersion;
      return {
        version: short ? `${short}${build ? ` (${build})` : ""}` : undefined,
        appId: props.CFBundleIdentifier,
      };
    } catch {
      return {};
    }
  }
  return {};
}

export async function scanBuilds(buildDir: string): Promise<FoundBuild[]> {
  const artifacts = (await candidates(buildDir)).flatMap((p) => {
    const artifact = classify(p);
    return artifact ? [artifact] : [];
  });
  const apk = await apkVersions(buildDir);

  const found = await Promise.all(
    artifacts.map(async (artifact): Promise<FoundBuild> => {
      const full = path.join(buildDir, artifact.path);
      const statTarget = artifact.kind === "web" ? path.join(full, "index.html") : full;
      const [stat, size] = await Promise.all([fs.stat(statTarget).catch(() => undefined), sizeOf(full)]);
      let version: Version = {};
      if (artifact.kind === "apk") {
        version = apk.get(path.basename(artifact.path)) ?? {};
      } else if (["ios-app", "simulator-app", "macos-app", "xcarchive"].includes(artifact.kind)) {
        version = await appleVersion(full);
      }
      return { ...artifact, size, modified: stat?.mtimeMs ?? 0, ...version };
    }),
  );
  return dedupe(found).sort((a, b) => b.modified - a.modified);
}
