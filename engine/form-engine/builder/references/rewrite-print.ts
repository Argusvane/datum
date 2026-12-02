/**
 * How the printed form's header and footer follow a move of the form's data. Their slots read
 * answers by value path (`{{applicant.email}}`), so each placeholder that reads an answer follows
 * the paths one edit moved, as one map; the slot's own words (`{{title}}`, `{{page}}`, `{{date}}`,
 * the receipt's and the host's names) stay. A slot's translations follow with it, and one as fresh
 * as its default was stays fresh: its fingerprint becomes the new default's.
 */
import { isSafeSegment, isStale, readTranslation, sourceHash, writeTranslationEntry, type FormTranslations, type TextAddress } from "../../core/localization/translations.js";
import type { ComponentNode } from "../../core/schema/types.js";
import { rewritePlaceholders } from "../../core/text/placeholders.js";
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
export function movePrintSlotReferences(root: ComponentNode, translations: FormTranslations | undefined, moves: readonly ValuePathMove[]): { print?: Record<string, unknown>; translations: FormTranslations | undefined } {
  const print = isRecord(root.configuration) && isRecord(root.configuration.print) ? root.configuration.print : undefined;
  if (moves.length === 0 || !print) {
    return { translations };
  }
  const follow = (text: string): string => rewritePlaceholders(text, (path) => (printSlotReadsAnswer(path) ? moveValuePath(path, moves) : path));
  // The translations of each slot, by the slot, as the index finds them.
  const translated = new Map<string, string[]>();
  for (const reference of collectTranslationReferences(translations, undefined)) {
    if (reference.kind === "translation-print-slot" && reference.site.locale !== undefined && isSafeSegment(reference.site.locale)) {
      translated.set(reference.site.property!, [...(translated.get(reference.site.property!) ?? []), reference.site.locale]);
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
        next = writeTranslationEntry(next, locale, address, { text: worded, source: isStale(entry, text) ? entry.source : sourceHash(followed) });
      }
    }
  }
  return { ...(nextPrint ? { print: nextPrint } : {}), translations: next };
}
