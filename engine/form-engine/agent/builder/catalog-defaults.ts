/**
 * Pure arithmetic on a designer's catalog of documents (its declared default, a place in its
 * list), shared by the `documents` body and the outside journal. The main agent chunk imports this
 * module, so the lazy body reaches it there.
 */
import type { JourneyConfiguration } from "../../core/schema/journey.js";
import type { PdfConfiguration } from "../../core/schema/pdf-layout.js";

/** Which designer a document belongs to, in the shell's words (`selectDocument`, the journal). */
export type DocumentSide = "journeys" | "pdf";

/** The declared default keys of each side's catalog. */
export const CATALOG_DEFAULT_KEYS: Readonly<Record<DocumentSide, readonly string[]>> = {
  journeys: ["defaultJourneyId", "opensAs"],
  pdf: ["defaultLayoutId"]
};

/** The declared default of a catalog as written: a key present only when the configuration declares it. */
export function declaredDefaults(
  side: DocumentSide,
  configuration: JourneyConfiguration | PdfConfiguration | undefined
): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  const record = (configuration ?? {}) as Record<string, unknown>;
  for (const key of CATALOG_DEFAULT_KEYS[side]) {
    if (Object.prototype.hasOwnProperty.call(record, key) && record[key] !== undefined) {
      out[key] = record[key];
    }
  }
  return out;
}

/** `next` with the declared default put back exactly as `defaults` holds it (a key absent there is deleted). */
export function withDefaults(
  side: DocumentSide,
  next: Record<string, unknown>,
  defaults: Record<string, unknown>
): void {
  for (const key of CATALOG_DEFAULT_KEYS[side]) {
    if (Object.prototype.hasOwnProperty.call(defaults, key) && defaults[key] !== undefined) {
      next[key] = defaults[key];
    } else {
      delete next[key];
    }
  }
}

/** A place in a list of `length`, clamped (a non-finite index goes last). */
export function clampIndex(index: number, length: number): number {
  return Math.max(0, Math.min(Number.isFinite(index) ? Math.trunc(index) : length, length));
}

/** A deep copy of plain data. */
export function copyOf<T>(value: T): T {
  return value === undefined ? value : (JSON.parse(JSON.stringify(value)) as T);
}
