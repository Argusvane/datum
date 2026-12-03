/**
 * How the controller cleans what a host hands it beside the tree: the form's identity, its
 * `tests` block and its languages, each collapsed to what it means. None of it needs the
 * controller, so it sits apart; `builder-controller.ts` exports it as before.
 */
import type { LocalizationConfiguration } from "../../core/schema/types.js";
import type { FormTestConfiguration } from "../../core/form-tests/form-test-types.js";
import { normalizeLocaleTag } from "../../core/localization/localized-text.js";
import { declaredDefaultLocale, normalizeSupportedLocale } from "../../core/localization/supported-locales.js";
import type { FormIdentity } from "./controller-types.js";

/**
 * Trims a {@link FormIdentity}'s fields. A field left blank is not a new value: it takes the
 * `fallback`'s (the committed identity, on Save), because a form with no id or version is
 * not something a host can store or submit against. `keepWhitespace` is the draft path's —
 * the panel repaints its boxes from the draft per keystroke, and trimming there would erase
 * the space just typed; Save trims. `undefined` in means `undefined` out: no identity at all.
 */
export function normalizeFormIdentity(
  value: FormIdentity | undefined,
  options: { fallback?: FormIdentity | undefined; keepWhitespace?: boolean } = {}
): FormIdentity | undefined {
  if (!value) {
    return undefined;
  }
  const field = (key: keyof FormIdentity): string => {
    const raw = typeof value[key] === "string" ? value[key] : "";
    const clean = options.keepWhitespace ? raw : raw.trim();
    return clean.trim().length > 0 ? clean : (options.fallback?.[key] ?? "");
  };
  return { id: field("id"), version: field("version"), schemaVersion: field("schemaVersion") };
}

/**
 * Collapses a `tests` block to its meaningful content: entries that are not an object
 * with a non-empty string `id` and a string `source` are dropped, a repeated id keeps its first
 * entry, and a block with nothing left is `undefined`, so a form with no scenarios carries no
 * `tests` key at all. The source text is kept exactly: it is what the author typed.
 */
export function normalizeTestsConfiguration(
  value: FormTestConfiguration | undefined
): FormTestConfiguration | undefined {
  const entries = (value as { scenarios?: unknown } | undefined)?.scenarios;
  if (!Array.isArray(entries)) {
    return undefined;
  }
  const seen = new Set<string>();
  const scenarios: FormTestConfiguration["scenarios"] = [];
  for (const entry of entries as unknown[]) {
    const candidate = entry as { id?: unknown; source?: unknown } | null;
    if (
      !candidate ||
      typeof candidate !== "object" ||
      typeof candidate.id !== "string" ||
      candidate.id.length === 0 ||
      typeof candidate.source !== "string" ||
      seen.has(candidate.id)
    ) {
      continue;
    }
    seen.add(candidate.id);
    scenarios.push({ id: candidate.id, source: candidate.source });
  }
  return scenarios.length > 0 ? { scenarios } : undefined;
}

/**
 * Collapses a {@link LocalizationConfiguration} to its meaningful content: blank codes and
 * strings are dropped, and a configuration with nothing left collapses to `undefined` — the
 * same philosophy as `fromLocalizedTextParts`, so a single-language form carries no
 * localization block at all.
 *
 * Labels are trimmed.
 */
export function normalizeLocalizationConfiguration(
  value: LocalizationConfiguration | undefined
): LocalizationConfiguration | undefined {
  if (!value) {
    return undefined;
  }
  const out: LocalizationConfiguration = {};
  // An entry that names no language is dropped, and a repeated code keeps its first entry.
  const seen = new Set<string>();
  const supported = (value.supportedLocales ?? [])
    .map(normalizeSupportedLocale)
    .map((entry) => (entry.label !== undefined ? { code: entry.code, label: entry.label.trim() } : entry))
    .filter((entry) => {
      if (entry.code.length === 0 || seen.has(entry.code)) {
        return false;
      }
      seen.add(entry.code);
      return true;
    });
  if (supported.length > 0) {
    out.supportedLocales = supported;
  }
  // A block from outside can hold anything: a default that is not text is absent.
  const defaultLocale = declaredDefaultLocale(value);
  if (defaultLocale) {
    // Tags compare case-insensitively, so a default that names a listed language in
    // another spelling takes the list's: every reader then finds one spelling for one language.
    // An entry spelled exactly as the default wins, so a list that holds two spellings keeps the
    // language the definition named as the default.
    const key = normalizeLocaleTag(defaultLocale);
    out.defaultLocale =
      supported.find((entry) => entry.code === defaultLocale)?.code ??
      supported.find((entry) => normalizeLocaleTag(entry.code) === key)?.code ??
      defaultLocale;
  }
  return Object.keys(out).length > 0 ? out : undefined;
}
