/**
 * What <datum-form> shows once a submission is accepted: the receipt's reference and data, the
 * notice's words, and the plain data a notice may carry, cut to limits.
 */
import { type FormNotice, isPlainObjectOfAnyRealm } from "@argusvane/datum-engine";

/**
 * The reference a delivery's reply carries, if it has one: a `reference` or `confirmationNumber`
 * on the value a `waitUntil` promise settled with, or on its `receipt`. A reply that is not an
 * object, or names none, has no reference and the confirmation is shown without one.
 */
export function receiptReference(replies: readonly unknown[]): string | undefined {
  for (const reply of replies) {
    if (!reply || typeof reply !== "object") {
      continue;
    }
    const outer = reply as Record<string, unknown>;
    const holder =
      outer.receipt && typeof outer.receipt === "object" ? (outer.receipt as Record<string, unknown>) : outer;
    for (const key of ["reference", "confirmationNumber"]) {
      const value = holder[key];
      if ((typeof value === "string" && value.trim() !== "") || typeof value === "number") {
        return String(value);
      }
    }
  }
  return undefined;
}

/**
 * The bounds of a notice's `data` (what `{{$receipt.<path>}}` reads in a printed header or footer):
 * nested at most {@link NOTICE_DATA_MAX_DEPTH} objects or arrays below the top one, at most
 * {@link NOTICE_DATA_MAX_VALUES} values read in all (every key and array slot counts, kept or
 * not), and no string longer than {@link NOTICE_DATA_MAX_STRING} characters (a key or a value:
 * dropped, never cut).
 */
export const NOTICE_DATA_MAX_DEPTH = 8;

export const NOTICE_DATA_MAX_VALUES = 500;

export const NOTICE_DATA_MAX_STRING = 2000;

/**
 * `value` reduced to plain JSON for a notice's `data`: strings, finite numbers, booleans, null,
 * arrays and plain objects, within the bounds above; anything else (a function, a symbol, a
 * bigint, a date, a class instance, a value past the bounds, a reference back to an object
 * being read) is dropped, its key or array slot with it. `undefined` when `value` is no plain
 * object. Never throws, whatever getters or proxies it meets.
 */
export function plainNoticeData(value: unknown): Record<string, unknown> | undefined {
  let budget = NOTICE_DATA_MAX_VALUES + 1;
  const reading = new Set<object>();
  const define = (out: Record<string, unknown>, key: string, item: unknown): void => {
    // Defined, not assigned: a key named `__proto__` is an entry, not a prototype.
    Object.defineProperty(out, key, { value: item, enumerable: true, writable: true, configurable: true });
  };
  const reduce = (input: unknown, depth: number): { value: unknown } | undefined => {
    budget -= 1;
    if (budget < 0) {
      return undefined;
    }
    if (input === null || typeof input === "boolean") {
      return { value: input };
    }
    if (typeof input === "number") {
      return Number.isFinite(input) ? { value: input } : undefined;
    }
    if (typeof input === "string") {
      return input.length <= NOTICE_DATA_MAX_STRING ? { value: input } : undefined;
    }
    if (typeof input !== "object" || depth > NOTICE_DATA_MAX_DEPTH || reading.has(input)) {
      return undefined;
    }
    let list: boolean;
    try {
      list = Array.isArray(input);
    } catch {
      return undefined;
    }
    if (!list && !isPlainObjectOfAnyRealm(input)) {
      return undefined;
    }
    reading.add(input);
    try {
      if (list) {
        const items = input as unknown[];
        const length = typeof items.length === "number" ? items.length : 0;
        const out: unknown[] = [];
        for (let index = 0; index < length && budget > 0; index += 1) {
          const item = reduce(items[index], depth + 1);
          if (item !== undefined) {
            out.push(item.value);
          }
        }
        return { value: out };
      }
      const record = input as Record<string, unknown>;
      const out: Record<string, unknown> = {};
      for (const key of Object.keys(record)) {
        if (budget <= 0) {
          break;
        }
        if (key.length > NOTICE_DATA_MAX_STRING) {
          budget -= 1;
          continue;
        }
        let raw: unknown;
        try {
          raw = record[key];
        } catch {
          budget -= 1;
          continue;
        }
        const item = reduce(raw, depth + 1);
        if (item !== undefined) {
          define(out, key, item.value);
        }
      }
      return { value: out };
    } catch {
      return undefined;
    } finally {
      reading.delete(input);
    }
  };
  if (!isPlainObjectOfAnyRealm(value)) {
    return undefined;
  }
  const top = reduce(value, 0);
  return top !== undefined && isPlainObjectOfAnyRealm(top.value) ? top.value : undefined;
}

/**
 * The receipt data a delivery's reply carries: the first reply that is a plain object (a parsed
 * JSON body, never a fetch Response), or its `receipt` object when it has one, reduced by
 * {@link plainNoticeData}.
 */
export function receiptData(replies: readonly unknown[]): Record<string, unknown> | undefined {
  for (const reply of replies) {
    if (!isPlainObjectOfAnyRealm(reply)) {
      continue;
    }
    let inner: unknown;
    try {
      inner = reply.receipt;
    } catch {
      inner = undefined;
    }
    const data = plainNoticeData(isPlainObjectOfAnyRealm(inner) ? inner : reply);
    if (data !== undefined) {
      return data;
    }
  }
  return undefined;
}

/** Whether a text of a notice says something: a non-empty string, or a `LocalizedText` with one. */
export function noticeWords(value: unknown): boolean {
  if (typeof value === "string") {
    return value !== "";
  }
  if (!value || typeof value !== "object") {
    return false;
  }
  const text = value as { default?: unknown; locales?: unknown };
  return (
    (typeof text.default === "string" && text.default !== "") ||
    (!!text.locales &&
      typeof text.locales === "object" &&
      Object.values(text.locales).some((entry) => typeof entry === "string" && entry !== ""))
  );
}

/** Whether a notice draws anything: a title, a message or a detail. One that carries only its `data` draws nothing and takes no focus. */
export function noticeDraws(notice: FormNotice): boolean {
  return (
    noticeWords(notice.title) ||
    noticeWords(notice.message) ||
    (Array.isArray(notice.details) &&
      notice.details.some((detail: unknown) => detail !== null && typeof detail === "object"))
  );
}

/** `notice` with its `data` reduced to plain JSON ({@link plainNoticeData}); the notice itself when it carries no `data` key. */
export function withPlainData(notice: FormNotice | undefined): FormNotice | undefined {
  if (!notice || typeof notice !== "object" || !Object.prototype.hasOwnProperty.call(notice, "data")) {
    return notice;
  }
  const { data, ...rest } = notice;
  const plain = plainNoticeData(data);
  return plain !== undefined ? { ...rest, data: plain } : rest;
}
