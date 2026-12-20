/* ARB files (Flutter's gen-l10n translations). Pure, so it can be unit tested. */

export type ArbValues = Record<string, unknown>;

/** The messages in a file: every key that isn't metadata (@key, @@locale). */
export function messageKeys(values: ArbValues): string[] {
  return Object.keys(values).filter((key) => !key.startsWith("@"));
}

/** The locale of an ARB file: its @@locale, or the end of its name (app_en_US.arb → en_US). */
export function localeOf(fileName: string, values: ArbValues): string {
  if (typeof values["@@locale"] === "string") {
    return values["@@locale"];
  }
  const base = fileName.replace(/\.arb$/i, "");
  const match = /(?:^|_)([a-z]{2,3}(?:_[A-Za-z]{4})?(?:_[A-Z]{2}|_\d{3})?)$/.exec(base);
  return match ? match[1] : base;
}

/**
 * The placeholder names a message uses. Only top-level braces count: in
 * "{count, plural, =1{One {thing}} other{...}}" the placeholder is count.
 * Text in single quotes is ICU-escaped and ignored.
 */
export function placeholdersOf(message: string): string[] {
  const names = new Set<string>();
  let depth = 0;
  let quoted = false;
  let start = -1;
  for (let i = 0; i < message.length; i++) {
    const ch = message[i];
    if (ch === "'") {
      // '' is a literal quote.
      if (message[i + 1] === "'") {
        i++;
      } else {
        quoted = !quoted;
      }
      continue;
    }
    if (quoted) {
      continue;
    }
    if (ch === "{") {
      if (depth === 0) {
        start = i + 1;
      }
      depth++;
    } else if (ch === "}" && depth > 0) {
      depth--;
      if (depth === 0 && start !== -1) {
        const name = message.slice(start, i).split(",")[0].trim();
        if (/^[A-Za-z_]\w*$/.test(name)) {
          names.add(name);
        }
      }
    }
  }
  return [...names];
}

/** Placeholders `message` is missing, and ones it has that `template` doesn't. */
export function placeholderProblems(template: string, message: string): { missing: string[]; extra: string[] } {
  const want = new Set(placeholdersOf(template));
  const have = new Set(placeholdersOf(message));
  return {
    missing: [...want].filter((name) => !have.has(name)),
    extra: [...have].filter((name) => !want.has(name)),
  };
}

export function descriptionOf(values: ArbValues, key: string): string {
  const meta = values[`@${key}`];
  if (meta && typeof meta === "object" && typeof (meta as { description?: unknown }).description === "string") {
    return (meta as { description: string }).description;
  }
  return "";
}

/**
 * Sets a message. A new key goes where the template has it: after the nearest
 * earlier template key this file already has (and after that key's @metadata).
 */
export function setMessage(values: ArbValues, key: string, message: string, templateOrder: string[] = []): ArbValues {
  if (key in values) {
    return { ...values, [key]: message };
  }
  const entries = Object.entries(values);
  const index = templateOrder.indexOf(key);
  let insertAt = entries.length;
  for (let i = index - 1; i >= 0; i--) {
    const before = templateOrder[i];
    const at = entries.findIndex(([k]) => k === before);
    if (at !== -1) {
      insertAt = at + 1;
      if (entries[insertAt]?.[0] === `@${before}`) {
        insertAt++;
      }
      break;
    }
  }
  if (index !== -1 && insertAt === entries.length) {
    // No earlier key here: go before the first later one, if any.
    const after = templateOrder.slice(index + 1).map((k) => entries.findIndex(([e]) => e === k)).find((at) => at !== -1);
    if (after !== undefined) {
      insertAt = after;
    }
  }
  entries.splice(insertAt, 0, [key, message]);
  return Object.fromEntries(entries);
}

export function deleteMessage(values: ArbValues, key: string): ArbValues {
  return Object.fromEntries(Object.entries(values).filter(([k]) => k !== key && k !== `@${key}`));
}

export function renameMessage(values: ArbValues, from: string, to: string): ArbValues {
  return Object.fromEntries(
    Object.entries(values).map(([k, v]) => [k === from ? to : k === `@${from}` ? `@${to}` : k, v]),
  );
}

/** Sets or clears a message's description in its @key metadata, keeping other metadata. */
export function setDescription(values: ArbValues, key: string, description: string): ArbValues {
  const metaKey = `@${key}`;
  const existing = values[metaKey];
  const meta: Record<string, unknown> =
    existing && typeof existing === "object" && !Array.isArray(existing) ? { ...(existing as object) } : {};
  if (description) {
    meta.description = description;
  } else {
    delete meta.description;
  }
  if (metaKey in values) {
    if (Object.keys(meta).length === 0) {
      return Object.fromEntries(Object.entries(values).filter(([k]) => k !== metaKey));
    }
    return { ...values, [metaKey]: meta };
  }
  if (!description) {
    return values;
  }
  // New metadata goes right after its message.
  const entries = Object.entries(values);
  const at = entries.findIndex(([k]) => k === key);
  entries.splice(at === -1 ? entries.length : at + 1, 0, [metaKey, meta]);
  return Object.fromEntries(entries);
}

/** Valid gen-l10n message names: they become Dart getters. */
export function validKey(key: string): boolean {
  return /^[a-z][A-Za-z0-9_]*$/.test(key);
}

/** Reads the settings gen-l10n uses from l10n.yaml (simple key: value lines). */
export function parseL10nYaml(text: string): { arbDir: string; templateFile: string } {
  const value = (name: string) => new RegExp(`^${name}:\\s*["']?([^"'#\\n]+?)["']?\\s*(?:#.*)?$`, "m").exec(text)?.[1].trim();
  return {
    arbDir: value("arb-dir") ?? "lib/l10n",
    templateFile: value("template-arb-file") ?? "app_en.arb",
  };
}
