/* Finding flavors in native project files. Pure text parsing, so it can be
   unit tested; project.ts reads the files. */

/** The text inside the braces that follow `name`, or undefined. */
function blockAfter(text: string, name: RegExp): string | undefined {
  const match = name.exec(text);
  if (!match) {
    return undefined;
  }
  const open = text.indexOf("{", match.index + match[0].length - 1);
  if (open === -1) {
    return undefined;
  }
  let depth = 0;
  for (let i = open; i < text.length; i++) {
    if (text[i] === "{") {
      depth++;
    } else if (text[i] === "}") {
      depth--;
      if (depth === 0) {
        return text.slice(open + 1, i);
      }
    }
  }
  return undefined;
}

function stripComments(text: string): string {
  return text.replace(/\/\*[\s\S]*?\*\//g, "").replace(/(^|[^:])\/\/.*$/gm, "$1");
}

/** Flavor names from an android/app/build.gradle or build.gradle.kts. */
export function gradleFlavors(source: string): string[] {
  const block = blockAfter(stripComments(source), /\bproductFlavors\s*\{/);
  if (!block) {
    return [];
  }
  // Only the block's own children: blank out anything nested deeper.
  let depth = 0;
  let top = "";
  for (const ch of block) {
    if (ch === "{") {
      depth++;
      top += depth === 1 ? "{" : " ";
    } else if (ch === "}") {
      top += depth === 1 ? "}" : " ";
      depth--;
    } else {
      top += depth === 0 ? ch : " ";
    }
  }
  const names = new Set<string>();
  // Groovy: dev { ... }   Kotlin: create("dev") { ... } / register("dev") / getByName("dev")
  const pattern = /(?:\b(?:create|register|maybeCreate|getByName)\s*\(\s*["']([\w-]+)["']\s*\)|\b([A-Za-z_][\w]*))\s*\{/g;
  for (const match of top.matchAll(pattern)) {
    const name = match[1] ?? match[2];
    if (name && !["all", "each", "configureEach", "named"].includes(name)) {
      names.add(name);
    }
  }
  return [...names];
}

/** Flavor names from Xcode scheme files: every scheme but the default Runner. */
export function schemeFlavors(fileNames: string[]): string[] {
  return fileNames
    .filter((file) => file.endsWith(".xcscheme"))
    .map((file) => file.replace(/\.xcscheme$/, ""))
    .filter((name) => name !== "Runner" && !/^Runner[ -]?Tests?$/i.test(name));
}

export function isFlutterPubspec(text: string): boolean {
  return /^\s*sdk:\s*flutter\s*$/m.test(text) || /^flutter:\s*$/m.test(text);
}
