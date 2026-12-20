import * as path from "node:path";

// No `vscode` import here, so this can be unit tested without an editor.

export const TEMPLATES = [
  "app",
  "empty",
  "module",
  "package",
  "plugin",
  "plugin_ffi",
] as const;
export const PLATFORMS = [
  "android",
  "ios",
  "web",
  "macos",
  "windows",
  "linux",
] as const;
export const ANDROID_LANGUAGES = ["kotlin", "java"] as const;
export const IOS_LANGUAGES = ["swift", "objc"] as const;

/** What the page sends. Everything is raw user input. */
export type NewProjectForm = {
  folder: string;
  folderName: string;
  projectName: string;
  description: string;
  appId: string;
  /** "empty" is the app template created with --empty. */
  template: string;
  platforms: string[];
  androidLanguage: string;
  iosLanguage: string;
  extraArgs: string;
};

export type FormErrors = Partial<Record<keyof NewProjectForm, string>>;

export type CreateCommand = {
  errors: FormErrors;
  /** Arguments for `flutter`. Best effort while there are errors. */
  args: string[];
  parentFolder: string;
  targetPath: string;
};

const VALID_PROJECT_NAME = /^[a-z][a-z0-9_]*$/;
const VALID_APP_ID_PART = /^[a-zA-Z][a-zA-Z0-9_]*$/;

function isOneOf(options: readonly string[], value: string): boolean {
  return options.includes(value);
}

export function buildCreateCommand(form: NewProjectForm): CreateCommand {
  const errors: FormErrors = {};
  const parentFolder = form.folder.trim();
  const folderName = form.folderName.trim();
  const projectName = form.projectName.trim();
  const description = form.description.trim();
  const appId = form.appId.trim();
  const { template, androidLanguage, iosLanguage } = form;

  if (!parentFolder) {
    errors.folder = "Choose a parent folder.";
  }

  if (!folderName) {
    errors.folderName = "Enter a folder name.";
  } else if (/[/\\]/.test(folderName) || [".", ".."].includes(folderName)) {
    errors.folderName = "Use a single folder name, without slashes.";
  }

  if (projectName && !VALID_PROJECT_NAME.test(projectName)) {
    errors.projectName =
      "Start with a lowercase letter and use only lowercase letters, numbers and underscores.";
  }

  let org = "";
  let nameFromAppId = "";
  if (appId) {
    const parts = appId.split(".");
    if (
      parts.length < 2 ||
      !parts.every((part) => VALID_APP_ID_PART.test(part))
    ) {
      errors.appId = "Use reverse-domain format, such as com.example.my_app.";
    } else if (!VALID_PROJECT_NAME.test(parts[parts.length - 1])) {
      errors.appId =
        "The last part must be a valid package name, such as my_app.";
    } else {
      org = parts.slice(0, -1).join(".");
      nameFromAppId = parts[parts.length - 1];
      if (projectName && !errors.projectName && projectName !== nameFromAppId) {
        errors.appId = `The last part must match the project name (${projectName}).`;
      }
    }
  }

  const resolvedName = projectName || nameFromAppId || folderName;
  if (
    !projectName &&
    !nameFromAppId &&
    !errors.folderName &&
    !VALID_PROJECT_NAME.test(folderName)
  ) {
    errors.projectName =
      "The folder name isn't a valid package name, so enter a project name.";
  }

  if (!isOneOf(TEMPLATES, template)) {
    errors.template = "Choose a template.";
  }
  if (androidLanguage && !isOneOf(ANDROID_LANGUAGES, androidLanguage)) {
    errors.androidLanguage = "Choose Kotlin or Java.";
  }
  if (iosLanguage && !isOneOf(IOS_LANGUAGES, iosLanguage)) {
    errors.iosLanguage = "Choose Swift or Objective-C.";
  }

  const extra = parseExtraArgs(form.extraArgs);
  if (!extra) {
    errors.extraArgs = "Close the open quote or escape sequence.";
  }

  const targetPath = path.join(parentFolder, folderName);
  const args = ["create"];
  if (template !== "package" && template !== "module") {
    const platforms = form.platforms.filter((p) => isOneOf(PLATFORMS, p));
    if (platforms.length > 0) {
      args.push("--platforms", platforms.join(","));
    }
  }
  if (description) {
    args.push("--description", description);
  }
  if (org) {
    args.push("--org", org);
  }
  if (resolvedName !== folderName) {
    args.push("--project-name", resolvedName);
  }
  if (androidLanguage && template !== "plugin_ffi") {
    args.push("--android-language", androidLanguage);
  }
  if (iosLanguage) {
    args.push("--ios-language", iosLanguage);
  }
  if (template === "empty") {
    args.push("--empty");
  } else if (template !== "app") {
    args.push("--template", template);
  }
  args.push(...(extra ?? []), targetPath);

  return { errors, args, parentFolder, targetPath };
}

/** Splits like a shell would. Returns undefined when a quote is left open. */
export function parseExtraArgs(input: string): string[] | undefined {
  const tokens: string[] = [];
  let current: string | undefined;
  let quote = "";
  let escaped = false;

  for (const char of input.trim()) {
    if (escaped) {
      current = (current ?? "") + char;
      escaped = false;
    } else if (char === "\\") {
      escaped = true;
    } else if (quote) {
      if (char === quote) {
        quote = "";
      } else {
        current += char;
      }
    } else if (char === '"' || char === "'") {
      quote = char;
      current ??= "";
    } else if (/\s/.test(char)) {
      if (current !== undefined) {
        tokens.push(current);
        current = undefined;
      }
    } else {
      current = (current ?? "") + char;
    }
  }

  if (escaped || quote) {
    return undefined;
  }
  if (current !== undefined) {
    tokens.push(current);
  }
  return tokens;
}

/** For display only. Commands are run without a shell. */
export function formatCommand(args: string[]): string {
  return ["flutter", ...args]
    .map((arg) =>
      /^[\w@%+=:,./\\-]+$/.test(arg) ? arg : `"${arg.replace(/"/g, '\\"')}"`,
    )
    .join(" ");
}
