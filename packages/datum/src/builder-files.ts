/**
 * The builder's file actions and Save: which of New, Open and Download the page offers, the file
 * names a form is offered under, a fresh form's id and its starting root, and how a Save is sent.
 */
import { type BuilderFileActions, type FormDefinition, starterSubmitButton } from "@argusvane/datum-engine";
import { emptyFormRoot, parseList } from "./support.js";

/** The requests `save-method` may name; the first is the one an absent attribute means. */
export const SAVE_METHODS = ["PUT", "POST"] as const;

export type SaveMethod = (typeof SAVE_METHODS)[number];

/** How long the element's own save request (`save="/url"`) may take before it counts as failed. */
export const SAVE_TIMEOUT_MS = 30_000;

/** What the builder hands a Save: the languages changed since the last one, and who asked. */
export type SaveContext = Parameters<NonNullable<BuilderFileActions["save"]>>[0];

/**
 * Whether a palette type passes the `component-types` filter: no filter offers everything;
 * entries name types to keep, or, led by `-`, types to drop, and a trailing `*` matches a
 * prefix (`-acme-*` drops a plugin's acme types). An exclusion wins; with exclusions
 * alone, everything else is offered.
 */
export function matchesTypeFilter(type: string, filter: string[] | undefined): boolean {
  if (!filter || filter.length === 0) {
    return true;
  }
  const hit = (pattern: string): boolean =>
    pattern.endsWith("*") ? type.startsWith(pattern.slice(0, -1)) : type === pattern;
  const excluded = filter.filter((entry) => entry.startsWith("-")).map((entry) => entry.slice(1));
  if (excluded.some(hit)) {
    return false;
  }
  const included = filter.filter((entry) => !entry.startsWith("-"));
  return included.length === 0 || included.some(hit);
}

export type FileActionName = "new" | "open" | "download";

export const FILE_ACTION_NAMES: readonly FileActionName[] = ["new", "open", "download"];

/**
 * The file actions the `file-actions` attribute names: `undefined` for the element's own
 * default (absent, `"auto"`, empty), none for `"off"` or `"none"`, else those a space- or
 * comma-separated list names (anything else in it is ignored).
 */
export function parseFileActions(value: string | null): ReadonlySet<FileActionName> | undefined {
  const spec = value?.trim();
  if (spec === undefined || spec === "" || spec === "auto") {
    return undefined;
  }
  if (spec === "off" || spec === "none") {
    return new Set();
  }
  const listed = parseList(spec);
  return new Set(FILE_ACTION_NAMES.filter((name) => listed.includes(name)));
}

/** The host's action when it gave one, none when it put it away (`null`), else the element's own. */
export function chosenAction<T>(override: T | null | undefined, own: T): T | undefined {
  return override === null ? undefined : (override ?? own);
}

/** `<form id>.json`, with anything a file system would object to in the id replaced; `form.json` for an id with nothing left. */
export function formFileName(id: string): string {
  const stem = id
    .trim()
    .replace(/[^A-Za-z0-9._-]+/g, "-")
    .replace(/^[.-]+|[.-]+$/g, "");
  return `${stem || "form"}.json`;
}

/**
 * The file a Download is named after the form's title, slugified: a form the author
 * called "Customer intake" saves as `customer-intake.json` whatever its id says. A form with no
 * title, or one with nothing a file name can keep (a title in a script the slug drops), falls
 * back to the id.
 */
export function downloadFileName(definition: FormDefinition): string {
  const title = (definition.root.configuration as { title?: unknown } | undefined)?.title;
  // A plain title, or a localized one's default text.
  const named = title && typeof title === "object" ? (title as { default?: unknown }).default : title;
  const text = typeof named === "string" ? named : "";
  const slug = text
    .normalize("NFKD")
    .replace(/[̀-ͯ]/g, "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "");
  return slug ? `${slug}.json` : formFileName(definition.id);
}

/**
 * An id for the form File > New starts: neutral, and not the last form's — the
 * demo's `customer-intake` would otherwise name every download. Six random base-36 digits, so
 * two forms started in one session do not share an id.
 */
export function freshFormId(): string {
  const bytes = new Uint8Array(4);
  if (typeof (globalThis as { crypto?: Crypto }).crypto?.getRandomValues === "function") {
    globalThis.crypto.getRandomValues(bytes);
  } else {
    for (let index = 0; index < bytes.length; index += 1) {
      bytes[index] = Math.floor(Math.random() * 256);
    }
  }
  const digits = [...bytes].map((byte) => byte.toString(36).padStart(2, "0")).join("");
  return `form-${digits.slice(0, 6)}`;
}

/**
 * The form a builder starts on, and the one File > New makes: an empty root holding the one Submit
 * button every form starts with, so a form can be sent as it stands. The same button
 * Try it's notice adds to a form without one (`starterSubmitButton`). A definition the page
 * supplies never goes through here.
 */
export function startingFormRoot(): FormDefinition["root"] {
  const root = emptyFormRoot();
  root.children = { content: [starterSubmitButton()] };
  return root;
}

/** The text-table key of what a Download says when the form it saves has no submit button. */
export const NO_SUBMIT_WARNING_KEY = "shell.file.noSubmitWarning";
