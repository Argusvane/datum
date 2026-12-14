/**
 * Small value helpers every layer shares: what kind of object a value is, and sorted-key JSON.
 *
 * This module imports nothing, so core, the builder, the runtime, the agent tools and the
 * packages above the engine can all reach it. Some of its callers run inside the PDF program,
 * which runs on an older QuickJS: keep to what that engine has (no `Object.hasOwn`, `.at`,
 * `.findLast`, `.findLastIndex`, `WeakRef` or `FinalizationRegistry`).
 *
 * The functions written in the kernel (`kernel…` in `core/expressions/` and `validation/wasm/`)
 * are not built on these: the sandbox program carries them as their own source text, so each
 * must stand alone.
 */

/**
 * Whether `value` is a non-null object that is not an array. The test is `typeof` alone, so a
 * class instance, a `Date`, a `Map` and an object made with `Object.create(null)` all count.
 */
export function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

/**
 * {@link isRecord}'s value when it is a record, else a new empty object. For reading settings
 * that may be absent or of the wrong kind: `asRecord(node.configuration).label`.
 */
export function asRecord(value: unknown): Record<string, unknown> {
  return isRecord(value) ? value : {};
}

/** `value` when it is a string, else `""`. For reading a text setting that may be absent or of the wrong kind. */
export function stringOrEmpty(value: unknown): string {
  return typeof value === "string" ? value : "";
}

/**
 * Whether `value` is a plain object: a non-null object, not an array, whose prototype is
 * `Object.prototype` or `null` (an `Object.create(null)` object). A class instance, a `Date`
 * and a `Map` do not count, nor does an object from another realm (an iframe's), whose
 * `Object.prototype` is not this one's.
 */
export function isPlainObject(value: unknown): value is Record<string, unknown> {
  if (typeof value !== "object" || value === null || Array.isArray(value)) {
    return false;
  }
  const prototype = Object.getPrototypeOf(value) as unknown;
  return prototype === Object.prototype || prototype === null;
}

/**
 * {@link isPlainObject} for a value a host hands over, which may come from another realm and may
 * be a hostile `Proxy`. It differs on purpose in three ways: an object counts when its
 * prototype is `null` or has a `null` prototype itself, so another realm's `{}` counts; an
 * object whose `Object.prototype.toString` tag is not `[object Object]` (a `Symbol.toStringTag`
 * of its own, a `Response`) does not; and a trap that throws gives `false`, never a throw.
 */
export function isPlainObjectOfAnyRealm(value: unknown): value is Record<string, unknown> {
  try {
    if (
      value === null ||
      typeof value !== "object" ||
      Array.isArray(value) ||
      Object.prototype.toString.call(value) !== "[object Object]"
    ) {
      return false;
    }
    const proto: unknown = Object.getPrototypeOf(value);
    return proto === null || Object.getPrototypeOf(proto) === null;
  } catch {
    return false;
  }
}

/**
 * `value` as JSON text with every object's keys sorted, at every level, so two values that hold
 * the same data compare equal whatever order their keys were written in.
 *
 * `JSON.stringify` does the writing, with a replacer that sorts each {@link isRecord} it meets,
 * so its rules hold throughout: `toJSON` is called first (a `Date` is written as its ISO text),
 * an `undefined` member is left out, an `undefined` array entry is written `null`, so are `NaN`
 * and the infinities, and `-0` is written `0`. A `Map` is written `{}`. A top-level `undefined`
 * is written `null`. A `BigInt` throws a `TypeError`, and a cycle a `RangeError` (each level is a
 * fresh copy, so `JSON.stringify`'s own cycle check never fires).
 *
 * Integer-like keys come first, in numeric order, as every JavaScript object lists them; the
 * rest follow in code-unit order (never `localeCompare`, whose collation differs by engine).
 */
export function canonicalJson(value: unknown): string {
  return JSON.stringify(value ?? null, (_key, entry: unknown) =>
    isRecord(entry)
      ? Object.fromEntries(
          Object.keys(entry)
            .sort()
            .filter((key) => entry[key] !== undefined)
            .map((key) => [key, entry[key]])
        )
      : entry
  );
}

/**
 * A copy of `value` with every {@link isRecord}'s keys sorted in code-unit order, at every
 * level; an array is copied entry by entry, anything else is returned as it is.
 *
 * Only own enumerable string keys are copied, and no `toJSON` is called: a `Date` or a `Map`
 * becomes `{}` (an own `toJSON` member is copied like any other). An `undefined` member is kept.
 * A cycle overflows the stack (`RangeError`).
 */
export function sortKeysDeep(value: unknown): unknown {
  if (Array.isArray(value)) {
    return value.map(sortKeysDeep);
  }
  if (isRecord(value)) {
    // Built from entries, not assigned: an own `__proto__` key stays a key.
    return Object.fromEntries(
      Object.keys(value)
        .sort()
        .map((key) => [key, sortKeysDeep(value[key])])
    );
  }
  return value;
}

/**
 * `JSON.stringify` of {@link sortKeysDeep}'s copy: sorted-key JSON that reads only the data
 * itself, never a `toJSON` (so a `Date` is written `{}`, where {@link canonicalJson} writes its
 * ISO text). A top-level `undefined` (or a function) gives `""`. A `BigInt` or a cycle throws.
 */
export function stableJson(value: unknown): string {
  return (JSON.stringify(sortKeysDeep(value)) as string | undefined) ?? "";
}

/**
 * {@link stableJson} for a reader that must not throw: a value that cannot be written (a
 * `BigInt`, a cycle) gives `""`. Unlike {@link stableJson}, a top-level `undefined` is written
 * `null`.
 */
export function stableJsonOrEmpty(value: unknown): string {
  try {
    return JSON.stringify(sortKeysDeep(value) ?? null);
  } catch {
    return "";
  }
}
