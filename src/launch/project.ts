import * as path from "node:path";
import * as vscode from "vscode";
import { gradleFlavors, isFlutterPubspec, schemeFlavors } from "./scan";

export type FlavorInfo = { name: string; platforms: string[] };

/** What the launch page offers to pick from. */
export type ProjectInfo = {
  framework: "flutter" | undefined;
  flavors: FlavorInfo[];
  entryPoints: string[];
  envFiles: string[];
};

async function readText(uri: vscode.Uri): Promise<string | undefined> {
  try {
    return new TextDecoder().decode(await vscode.workspace.fs.readFile(uri));
  } catch {
    return undefined;
  }
}

async function listDir(uri: vscode.Uri): Promise<string[]> {
  try {
    return (await vscode.workspace.fs.readDirectory(uri)).map(([name]) => name);
  } catch {
    return [];
  }
}

export async function detectFramework(root: vscode.Uri): Promise<ProjectInfo["framework"]> {
  const pubspec = await readText(vscode.Uri.joinPath(root, "pubspec.yaml"));
  return pubspec !== undefined && isFlutterPubspec(pubspec) ? "flutter" : undefined;
}

async function findFlavors(root: vscode.Uri): Promise<FlavorInfo[]> {
  const found = new Map<string, Set<string>>();
  const add = (names: string[], platform: string) => {
    for (const name of names) {
      const key = name.toLowerCase();
      const existing = [...found.keys()].find((k) => k.toLowerCase() === key) ?? name;
      if (!found.has(existing)) {
        found.set(existing, new Set());
      }
      found.get(existing)!.add(platform);
    }
  };

  for (const file of ["build.gradle.kts", "build.gradle"]) {
    const text = await readText(vscode.Uri.joinPath(root, "android", "app", file));
    if (text !== undefined) {
      add(gradleFlavors(text), "Android");
      break;
    }
  }
  for (const [platform, dir] of [
    ["iOS", "ios"],
    ["macOS", "macos"],
  ]) {
    const schemes = await listDir(
      vscode.Uri.joinPath(root, dir, "Runner.xcodeproj", "xcshareddata", "xcschemes"),
    );
    add(schemeFlavors(schemes), platform);
  }
  return [...found].map(([name, platforms]) => ({ name, platforms: [...platforms] }));
}

async function findFiles(root: vscode.Uri, pattern: string): Promise<string[]> {
  const uris = await vscode.workspace.findFiles(
    new vscode.RelativePattern(root, pattern),
    "{**/.dart_tool/**,**/build/**}",
    200,
  );
  return uris
    .map((uri) => path.relative(root.fsPath, uri.fsPath).split(path.sep).join("/"))
    .sort();
}

export async function scanProject(root: vscode.Uri): Promise<ProjectInfo> {
  const framework = await detectFramework(root);
  if (!framework) {
    return { framework, flavors: [], entryPoints: [], envFiles: [] };
  }
  const [flavors, entryPoints, envFiles] = await Promise.all([
    findFlavors(root),
    findFiles(root, "lib/**/main*.dart"),
    findFiles(root, "{env,envs}/*.json"),
  ]);
  // lib/main.dart first: it is the default.
  entryPoints.sort((a, b) => Number(b === "lib/main.dart") - Number(a === "lib/main.dart") || a.localeCompare(b));
  return { framework, flavors, entryPoints, envFiles };
}

/** Sets the context key that shows the launch view's buttons. */
export async function updateFlutterContext(): Promise<void> {
  await vscode.commands.executeCommand(
    "setContext",
    "flutterWise.isFlutterProject",
    (await findFlutterRoots()).length > 0,
  );
}

/**
 * Flutter projects in the workspace: each workspace folder, and the folders
 * just inside it, so opening a parent folder still finds the app.
 */
export async function findFlutterRoots(): Promise<vscode.Uri[]> {
  const roots: vscode.Uri[] = [];
  for (const folder of vscode.workspace.workspaceFolders ?? []) {
    const pubspecs = await vscode.workspace.findFiles(
      new vscode.RelativePattern(folder, "{pubspec.yaml,*/pubspec.yaml}"),
      undefined,
      50,
    );
    for (const pubspec of pubspecs) {
      const root = vscode.Uri.joinPath(pubspec, "..");
      if (await detectFramework(root)) {
        roots.push(root);
      }
    }
  }
  return roots;
}
