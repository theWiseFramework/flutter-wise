/* Flutter launch configurations: reading the options the page manages out of
   a config's args, and writing them back. Free of the vscode API so it can be
   unit tested. */

export type FlutterMode = "debug" | "profile" | "release";
export const FLUTTER_MODES: FlutterMode[] = ["debug", "profile", "release"];

/** A launch.json configuration, as JSON. */
export type LaunchConfig = Record<string, unknown>;

/** The flutter run options the page edits as fields. */
export type ManagedArgs = {
  flavor?: string;
  envFiles: string[];
  defines: [string, string][];
  /** Everything else, in order. */
  rest: string[];
};

/** What the page shows for one Flutter configuration. */
export type FlutterForm = {
  name: string;
  program: string;
  flutterMode: FlutterMode | "";
  deviceId: string;
  cwd: string;
  flavor: string;
  envFiles: string[];
  defines: [string, string][];
  toolArgs: string;
  args: string;
};

export function isFlutterConfig(config: LaunchConfig): boolean {
  return config.type === "dart" && (config.request ?? "launch") === "launch";
}

function stringArray(value: unknown): string[] {
  return Array.isArray(value) ? value.filter((v): v is string => typeof v === "string") : [];
}

/** Splits "--flag value" and "--flag=value" forms of the options we manage. */
export function parseToolArgs(args: string[]): ManagedArgs {
  const result: ManagedArgs = { envFiles: [], defines: [], rest: [] };
  for (let i = 0; i < args.length; i++) {
    const arg = args[i];
    const [flag, inline] = splitFlag(arg);
    const takeValue = () => (inline !== undefined ? inline : args[++i]);
    switch (flag) {
      case "--flavor": {
        const value = takeValue();
        if (value !== undefined) {
          result.flavor = value;
        }
        break;
      }
      case "--dart-define-from-file": {
        const value = takeValue();
        if (value !== undefined) {
          result.envFiles.push(value);
        }
        break;
      }
      case "--dart-define": {
        const value = takeValue();
        if (value !== undefined) {
          const eq = value.indexOf("=");
          result.defines.push(eq === -1 ? [value, ""] : [value.slice(0, eq), value.slice(eq + 1)]);
        }
        break;
      }
      default:
        result.rest.push(arg);
    }
  }
  return result;
}

function splitFlag(arg: string): [string, string | undefined] {
  const eq = arg.indexOf("=");
  return arg.startsWith("--") && eq !== -1 ? [arg.slice(0, eq), arg.slice(eq + 1)] : [arg, undefined];
}

export function buildToolArgs(managed: ManagedArgs): string[] {
  const args: string[] = [];
  if (managed.flavor) {
    args.push("--flavor", managed.flavor);
  }
  for (const file of managed.envFiles) {
    args.push(`--dart-define-from-file=${file}`);
  }
  for (const [key, value] of managed.defines) {
    if (key) {
      args.push(`--dart-define=${key}=${value}`);
    }
  }
  return [...args, ...managed.rest];
}

/**
 * Reads a config into form fields. Older configs often pass --flavor and
 * friends in `args`; they are read from there too, and moved to `toolArgs`
 * when the form is saved.
 */
export function toForm(config: LaunchConfig): FlutterForm {
  const tool = parseToolArgs(stringArray(config.toolArgs));
  const app = parseToolArgs(stringArray(config.args));
  const mode = config.flutterMode;
  return {
    name: typeof config.name === "string" ? config.name : "",
    program: typeof config.program === "string" ? config.program : "",
    flutterMode: mode === "debug" || mode === "profile" || mode === "release" ? mode : "",
    deviceId: typeof config.deviceId === "string" ? config.deviceId : "",
    cwd: typeof config.cwd === "string" ? config.cwd : "",
    flavor: tool.flavor ?? app.flavor ?? "",
    envFiles: [...tool.envFiles, ...app.envFiles],
    defines: [...tool.defines, ...app.defines],
    toolArgs: joinArgs(tool.rest),
    args: joinArgs(app.rest),
  };
}

/**
 * The changes to write for a form: each key is a config property and its new
 * value, or undefined to remove it. Properties the form doesn't know about are
 * never touched.
 */
export function fromForm(form: FlutterForm): Record<string, unknown> {
  const toolArgs = buildToolArgs({
    flavor: form.flavor.trim() || undefined,
    envFiles: form.envFiles.filter(Boolean),
    defines: form.defines.filter(([key]) => key.trim()),
    rest: splitArgs(form.toolArgs),
  });
  const args = splitArgs(form.args);
  const optional = (value: string) => value.trim() || undefined;
  return {
    name: form.name.trim() || "Flutter",
    program: optional(form.program),
    flutterMode: form.flutterMode || undefined,
    deviceId: optional(form.deviceId),
    cwd: optional(form.cwd),
    toolArgs: toolArgs.length ? toolArgs : undefined,
    args: args.length ? args : undefined,
  };
}

/** Splits a command line the way a shell would, for simple quoting. */
export function splitArgs(text: string): string[] {
  const args: string[] = [];
  let current = "";
  let quote: string | undefined;
  let has = false;
  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    if (quote) {
      if (ch === quote) {
        quote = undefined;
      } else if (ch === "\\" && quote === '"' && i + 1 < text.length) {
        current += text[++i];
      } else {
        current += ch;
      }
    } else if (ch === "\\" && i + 1 < text.length) {
      current += text[++i];
      has = true;
    } else if (ch === '"' || ch === "'") {
      quote = ch;
      has = true;
    } else if (/\s/.test(ch)) {
      if (has) {
        args.push(current);
        current = "";
        has = false;
      }
    } else {
      current += ch;
      has = true;
    }
  }
  if (has) {
    args.push(current);
  }
  return args;
}

export function quoteArg(arg: string): string {
  return arg !== "" && /^[\w./:=@,+%-]+$/.test(arg) ? arg : `"${arg.replace(/(["\\])/g, "\\$1")}"`;
}

export function joinArgs(args: string[]): string {
  return args.map(quoteArg).join(" ");
}

/** The `flutter run` command a config amounts to, for the preview. */
export function flutterCommand(form: FlutterForm): string {
  const config = fromForm(form);
  const parts = ["flutter", "run"];
  if (form.flutterMode && form.flutterMode !== "debug") {
    parts.push(`--${form.flutterMode}`);
  }
  if (typeof config.program === "string") {
    parts.push("-t", config.program);
  }
  if (typeof config.deviceId === "string") {
    parts.push("-d", config.deviceId);
  }
  parts.push(...((config.toolArgs as string[] | undefined) ?? []));
  return parts.map(quoteArg).join(" ");
}

/** A path relative to the project, with forward slashes, as launch.json uses. */
export function sameFile(a: string, b: string): boolean {
  const clean = (p: string) => p.replace(/\\/g, "/").replace(/^\.\//, "").replace(/^\$\{workspaceFolder\}\//, "");
  return clean(a) === clean(b);
}

/** Matches env file and flavor names: "prod" goes with env/prod.json, "production.json", "env/.prod.json". */
export function envMatchesFlavor(envFile: string, flavor: string): boolean {
  const base = envFile.replace(/\\/g, "/").split("/").pop()!.replace(/\.json$/i, "").replace(/^\./, "");
  const norm = (s: string) => s.toLowerCase();
  const aliases: Record<string, string[]> = {
    dev: ["dev", "development", "develop", "debug"],
    staging: ["staging", "stage", "stg", "uat"],
    prod: ["prod", "production", "release", "live"],
    qa: ["qa", "test", "testing"],
  };
  const group = (s: string) =>
    Object.entries(aliases).find(([, names]) => names.includes(norm(s)))?.[0] ?? norm(s);
  return group(base) === group(flavor);
}

export type QuickSetup = {
  /** Flavors to make configs for; empty means one set with no flavor. */
  flavors: string[];
  modes: FlutterMode[];
  program: string;
  /** Pair each flavor with the env file of the same name. */
  matchEnvs: boolean;
  /** Used when there are no flavors, or matchEnvs finds none: one config set per file. */
  envFiles: string[];
};

/** The configurations Quick setup would add. */
export function quickSetupConfigs(setup: QuickSetup, available: string[]): LaunchConfig[] {
  type Variant = { label?: string; flavor?: string; envFile?: string };
  let variants: Variant[];
  if (setup.flavors.length) {
    variants = setup.flavors.map((flavor) => ({
      label: flavor,
      flavor,
      envFile: setup.matchEnvs ? available.find((file) => envMatchesFlavor(file, flavor)) : undefined,
    }));
  } else if (setup.envFiles.length) {
    variants = setup.envFiles.map((file) => ({
      label: file.replace(/\\/g, "/").split("/").pop()!.replace(/\.json$/i, ""),
      envFile: file,
    }));
  } else {
    variants = [{}];
  }
  const configs: LaunchConfig[] = [];
  for (const variant of variants) {
    for (const mode of setup.modes) {
      const toolArgs = buildToolArgs({
        flavor: variant.flavor,
        envFiles: variant.envFile ? [variant.envFile] : [],
        defines: [],
        rest: [],
      });
      const name = variant.label
        ? `${capitalize(variant.label)} (${mode})`
        : `Flutter (${mode})`;
      configs.push({
        name,
        type: "dart",
        request: "launch",
        program: setup.program || undefined,
        flutterMode: mode,
        ...(toolArgs.length ? { toolArgs } : {}),
      });
    }
  }
  return configs.map((config) =>
    Object.fromEntries(Object.entries(config).filter(([, v]) => v !== undefined)),
  );
}

function capitalize(text: string): string {
  return text.charAt(0).toUpperCase() + text.slice(1);
}

export const EMPTY_LAUNCH = `{
  // Use IntelliSense to learn about possible attributes.
  // Hover to view descriptions of existing attributes.
  "version": "0.2.0",
  "configurations": []
}
`;
