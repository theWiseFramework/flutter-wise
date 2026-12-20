/* Reading and rewriting env/*.json files. Kept free of the vscode API so it
   can be unit tested. */

export type EnvValues = Record<string, unknown>;

export type ParsedEnv =
  | { ok: true; values: EnvValues; indent: string | number }
  | { ok: false; error: string };

export function parseEnv(text: string): ParsedEnv {
  if (!text.trim()) {
    return { ok: true, values: {}, indent: 2 };
  }
  let value: unknown;
  try {
    value = JSON.parse(text);
  } catch (error) {
    return {
      ok: false,
      error: error instanceof Error ? error.message : String(error),
    };
  }
  if (typeof value !== "object" || value === null || Array.isArray(value)) {
    return { ok: false, error: "The file must contain a JSON object." };
  }
  return { ok: true, values: value as EnvValues, indent: detectIndent(text) };
}

/** The indent of the first indented line, so a rewrite keeps the file's style. */
export function detectIndent(text: string): string | number {
  const match = /^[ \t]+(?=\S)/m.exec(text);
  if (!match) {
    return 2;
  }
  return match[0].includes("\t") ? "\t" : match[0].length;
}

export function stringifyEnv(values: EnvValues, indent: string | number): string {
  return `${JSON.stringify(values, null, indent)}\n`;
}

/**
 * Turns what was typed in a cell into a JSON value. It keeps the type of
 * `like` (the key's current value here, or in another file when it is
 * missing here) when the text still fits that type; otherwise a string.
 */
export function coerceValue(raw: string, like: unknown): unknown {
  const text = raw.trim();
  if (typeof like === "number" && text !== "" && Number.isFinite(Number(text))) {
    return Number(text);
  }
  if (typeof like === "boolean" && (text === "true" || text === "false")) {
    return text === "true";
  }
  if (typeof like === "object" && like !== null) {
    try {
      return JSON.parse(text);
    } catch {
      return raw;
    }
  }
  return raw;
}

/** The text shown in a cell for a value. */
export function formatValue(value: unknown): string {
  return typeof value === "string" ? value : JSON.stringify(value);
}

export function setValue(values: EnvValues, key: string, value: unknown): EnvValues {
  return { ...values, [key]: value };
}

export function deleteKey(values: EnvValues, key: string): EnvValues {
  const { [key]: _removed, ...rest } = values;
  return rest;
}

/** Renames a key in place, keeping its position among the others. */
export function renameKey(values: EnvValues, from: string, to: string): EnvValues {
  if (!(from in values) || from === to) {
    return values;
  }
  return Object.fromEntries(
    Object.entries(values).map(([key, value]) => [key === from ? to : key, value]),
  );
}

/** Every key across the files, in the order each first appears. */
export function unionKeys(files: EnvValues[]): string[] {
  const keys = new Set<string>();
  for (const values of files) {
    for (const key of Object.keys(values)) {
      keys.add(key);
    }
  }
  return [...keys];
}

const SECRET_KEY = /secret|token|password|passwd|pwd|private|credential|api[_-]?key|(^|[_-])key$/i;

export function looksSecret(key: string): boolean {
  return SECRET_KEY.test(key);
}

/** Sorts env names so the usual ones come first: dev, staging, prod. */
export function compareEnvNames(a: string, b: string): number {
  const rank = (name: string) => {
    const lower = name.toLowerCase();
    const order = [
      ["local"],
      ["dev", "development", "debug"],
      ["test", "qa"],
      ["stage", "staging", "uat"],
      ["prod", "production", "release", "live"],
    ];
    const index = order.findIndex((names) => names.includes(lower));
    return index === -1 ? order.length : index;
  };
  return rank(a) - rank(b) || a.localeCompare(b);
}
