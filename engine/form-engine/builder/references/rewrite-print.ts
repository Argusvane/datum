/**
 * How the printed form's header and footer follow a move of the form's data. Their slots read
 * answers by value path (`{{applicant.email}}`), so each placeholder that reads an answer follows
 * the paths one edit moved, as one map: a bare name is always a field's path and follows, and the
 * slot's own `$` names (`{{$title}}`, `{{$page}}`, `{{$date}}`, `{{$receipt.…}}`, `{{$host.…}}`)
 * stay. A slot's translations follow with it, and one as fresh as its default was stays fresh:
 * its fingerprint becomes the new default's. A removal that clears its references takes the
 * placeholders that read what it removes out of the slots and their translations
 * ({@link clearPrintSlotReferences}).
 */
import {
  isSafeSegment,
  isStale,
  readTranslation,
  sourceHash,
  writeTranslation,
  writeTranslationEntry,
  type FormTranslations,
  type TextAddress
} from "../../core/localization/translations.js";
import type { ComponentNode } from "../../core/schema/types.js";
import { rewritePlaceholders, scanPlaceholders } from "../../core/text/placeholders.js";
import { isRecord } from "../../core/util/values.js";
import { printSlotReadsAnswer } from "../../render/print/slot-text.js";
import { moveValuePath, type ValuePathMove } from "../formula/rename.js";
import { collectFormReferences } from "./collect-form.js";
import { collectTranslationReferences } from "./collect-translations.js";

/**
 * The print settings of the form under `root` and `translations` once the header and footer
 * slots followed `moves`: `print` is the settings rewritten (a copy), absent when no slot changed;
 * `translations` is the map, the same object when no translation changed.
 */
export function movePrintSlotReferences(
  root: ComponentNode,
  translations: FormTranslations | undefined,
  moves: readonly ValuePathMove[]
): { print?: Record<string, unknown>; translations: FormTranslations | undefined } {
  const print =
    isRecord(root.configuration) && isRecord(root.configuration.print) ? root.configuration.print : undefined;
  if (moves.length === 0 || !print) {
    return { translations };
  }
  const follow = (text: string): string =>
    rewritePlaceholders(text, (path) => (printSlotReadsAnswer(path) ? moveValuePath(path, moves) : path));
  // The translations of each slot, by the slot, as the index finds them.
  const translated = new Map<string, string[]>();
  for (const reference of collectTranslationReferences(translations)) {
    if (
      reference.kind === "translation-print-slot" &&
      reference.site.locale !== undefined &&
      isSafeSegment(reference.site.locale)
    ) {
      translated.set(reference.site.property!, [
        ...(translated.get(reference.site.property!) ?? []),
        reference.site.locale
      ]);
    }
  }
  let nextPrint: Record<string, unknown> | undefined;
  let next = translations;
  for (const reference of collectFormReferences(root)) {
    if (reference.kind !== "print-slot" || reference.target.type !== "template") {
      continue;
    }
    const text = reference.target.text as string;
    const [, , band, slot] = reference.site.path as [string, string, "header" | "footer", "start" | "end"];
    const followed = follow(text);
    if (followed !== text) {
      nextPrint ??= structuredClone(print);
      (nextPrint[band] as Record<string, unknown>)[slot] = followed;
    }
    const address: TextAddress = { kind: "form", path: ["print", band, slot] };
    for (const locale of translated.get(reference.site.property!) ?? []) {
      const entry = readTranslation(next, locale, address);
      const worded = entry ? follow(entry.text) : undefined;
      if (entry && worded !== undefined && (worded !== entry.text || followed !== text)) {
        next = writeTranslationEntry(next, locale, address, {
          text: worded,
          source: isStale(entry, text) ? entry.source : sourceHash(followed)
        });
      }
    }
  }
  return { ...(nextPrint ? { print: nextPrint } : {}), translations: next };
}

/** Whether a slot's text has a placeholder left: one that prints a value (or a page counter), so the slot is left off the page while they are all empty. */
function hasPlaceholder(text: string): boolean {
  return scanPlaceholders(text).some((piece) => "path" in piece);
}

/**
 * The print settings of the form under `root` and `translations` once every header and footer
 * placeholder that `reads` (a path that reads an answer a removal takes) is taken out of its slot
 * and of the slot's translations: it would print blank for good. A slot that keeps a placeholder
 * keeps the rest of its words, and prints as it did with that answer empty; a slot left with none
 * would print its words where it printed nothing, so it goes, its translations with it. A
 * translation left with none goes too; one as fresh as its default stays fresh. `print` is the
 * settings rewritten (a copy), absent when no slot changed; `translations` the same map when no
 * translation changed.
 */
export function clearPrintSlotReferences(
  root: ComponentNode,
  translations: FormTranslations | undefined,
  reads: (path: string) => boolean
): { print?: Record<string, unknown>; translations: FormTranslations | undefined } {
  const print =
    isRecord(root.configuration) && isRecord(root.configuration.print) ? root.configuration.print : undefined;
  const strip = (text: string): string => rewritePlaceholders(text, (path) => (reads(path) ? null : path));
  // Each slot's default before and after, by the slot.
  const slots = new Map<
    string,
    { band: "header" | "footer"; slot: "start" | "end"; before: string; after: string | undefined }
  >();
  let nextPrint: Record<string, unknown> | undefined;
  for (const reference of print ? collectFormReferences(root) : []) {
    if (reference.kind !== "print-slot" || reference.target.type !== "template") {
      continue;
    }
    const before = reference.target.text as string;
    const [, , band, slot] = reference.site.path as [string, string, "header" | "footer", "start" | "end"];
    const stripped = strip(before);
    let after: string | undefined;
    if (stripped === before) {
      after = before;
    } else if (hasPlaceholder(stripped)) {
      after = stripped;
    }
    slots.set(reference.site.property!, { band, slot, before, after });
    if (after !== before) {
      nextPrint ??= structuredClone(print!);
      const region = nextPrint[band] as Record<string, unknown>;
      if (after === undefined) {
        delete region[slot];
      } else {
        region[slot] = after;
      }
    }
  }
  let next = translations;
  for (const reference of collectTranslationReferences(translations)) {
    const locale = reference.site.locale;
    if (
      reference.kind !== "translation-print-slot" ||
      reference.target.type !== "template" ||
      locale === undefined ||
      !isSafeSegment(locale)
    ) {
      continue;
    }
    const [band, slot] = reference.site.path.slice(3, 5) as ["header" | "footer", "start" | "end"];
    const address: TextAddress = { kind: "form", path: ["print", band, slot] };
    const own = slots.get(reference.site.property!);
    const text = reference.target.text as string;
    const worded = strip(text);
    if (own?.after === own?.before && worded === text) {
      continue;
    }
    const entry = readTranslation(next, locale, address);
    if (!entry) {
      continue;
    }
    if ((own !== undefined && own.after === undefined) || !hasPlaceholder(worded)) {
      // An empty text deletes the entry in this language alone.
      next = writeTranslation(next, locale, address, "", "");
      continue;
    }
    next = writeTranslationEntry(next, locale, address, {
      text: worded,
      source:
        own === undefined || own.after === undefined || isStale(entry, own.before)
          ? entry.source
          : sourceHash(own.after)
    });
  }
  return { ...(nextPrint ? { print: nextPrint } : {}), translations: next };
}
