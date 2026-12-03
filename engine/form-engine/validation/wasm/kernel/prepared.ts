/**
 * Prepared definitions: a definition compiled once (every formula a tree, through
 * `kernelCompileDefinition`) with the indexes its readers build over the tree filled on first
 * read, and the least-recently-used cache a host keeps them in between runs, keyed by the
 * definition's exact text and the words it was prepared under.
 *
 * Part of the portable validation kernel, and bound by the rules in the opening comment of
 * `../portable-kernel.ts`: top-level `function` declarations only, no module constant, every
 * name prefixed and unique, no locale-sensitive API, records keyed by submitted text built
 * without a prototype and read through `kernelOwn`. Every function here is listed in
 * {@link KERNEL_PREPARED_FUNCTIONS}, which `PORTABLE_KERNEL_FUNCTIONS` splices into the
 * sandbox program; a value imported here is a function another such list splices. Types may
 * come from `../portable-kernel.ts`: they are erased, so they make no module cycle.
 */

import type { ComponentNode } from "../../../core/schema/types.js";
import type { FormulaProblem, FormulaFunctionSignature } from "../../../core/expressions/formula-types.js";
import { kernelCompileDefinition } from "../../../core/expressions/compile.js";
import { kernelParseFormula } from "../../../core/expressions/formula.js";
import { kernelRecord } from "../../../core/state/submittable-fold.js";
import { kernelFrozenCopy } from "./run-records.js";

/**
 * A definition prepared for running: everything a run reads of it that does
 * not depend on the answers. The compile (`root`, `journey`, the problems and warnings it
 * found, the calculations whose formula did not parse) is worked out when the object is made
 * ({@link kernelPrepareDefinition}); the indexes the readers build over the tree (`derived`:
 * the tree index, value paths, ids by path, the allowlist of key shapes, row fields and lists,
 * collection owners) are worked out the first time a reader asks for one
 * ({@link kernelPreparedGet}), so a run that never reaches a reader never pays for it, and a
 * reader that throws does so at the point that reads it. Plain data the kernel built, no host
 * handle, no function: it lives as long as the host's {@link KernelPreparedCache}, which may
 * be the sandbox context itself, and no reader writes to it after it is made.
 */
export interface KernelPrepared {
  /** The compiled root: every formula a tree, the authored definition untouched. */
  root: ComponentNode;
  /** The journey as the run reads it: the compiled copy when one was given, else what was given. */
  journey: unknown;
  /** What the compile could not parse or resolve, in the compile's order (the run judges them by its policy). */
  problems: FormulaProblem[];
  /** Findings that never refuse a run (a condition that is no yes-or-no). */
  warnings: FormulaProblem[];
  /** The ids of the components whose `rules.value` did not parse. */
  unparsedCalculations: string[];
  /** The formula-error word the object was prepared under (part of its cache key). */
  policy: string;
  /** The risky-pattern word the object was prepared under (part of its cache key). */
  risky: unknown;
  /** The indexes over `root`, each filled by its first reader; prototype-free. */
  derived: Record<string, unknown>;
}

/** One prepared definition in a {@link KernelPreparedCache}, with the text it was keyed by. */
export interface KernelPreparedEntry {
  key: string;
  prepared: KernelPrepared;
  /** The cache's clock when the entry was last used: the smallest is the one dropped. */
  used: number;
}

/**
 * The prepared definitions a host remembers between runs, least recently used dropped first.
 * Plain data a host (or the sandbox program, on its global) creates once with
 * {@link kernelCreatePreparedCache}: the kernel keeps no state of its own between runs.
 * `hits` and `misses` count lookups, for the host's diagnostics and the parity tests.
 */
export interface KernelPreparedCache {
  entries: KernelPreparedEntry[];
  /** The most definitions kept. */
  capacity: number;
  /** The most key text kept, in characters, over every entry: a bound on the memory a cache holds. */
  maxChars: number;
  clock: number;
  hits: number;
  misses: number;
  /** The signature list the last key was built for, its length then, and its key part. */
  signatureList?: FormulaFunctionSignature[];
  signatureCount: number;
  signatureKey: string;
}

/** An empty {@link KernelPreparedCache}: `capacity` definitions at most, and at most `maxChars` characters of key text. */
export function kernelCreatePreparedCache(capacity: number, maxChars: number): KernelPreparedCache {
  return { entries: [], capacity, maxChars, clock: 0, hits: 0, misses: 0, signatureCount: -1, signatureKey: "" };
}

/**
 * The compile of a definition and what a run takes from it ({@link KernelPrepared}). The
 * journey is wrapped as the browser reads its journeys (`{ journeys: [journey] }`), so a page
 * or route `when` is compiled alike on both sides. Pure: the definition and the journey are
 * never changed, and the same inputs give the same object.
 */
export function kernelPrepareDefinition(
  form: ComponentNode,
  journey: unknown,
  pdf: unknown,
  policyWord: string,
  riskyWord: unknown,
  signatures: FormulaFunctionSignature[]
): KernelPrepared {
  const wrapped = journey !== undefined && journey !== null ? { journeys: [journey] } : undefined;
  const compiled = kernelCompileDefinition(form, wrapped, pdf, kernelParseFormula, signatures, riskyWord);
  const unparsedCalculations: string[] = [];
  for (const problem of compiled.problems) {
    const parts = problem.where.split(":");
    if (parts.length === 3 && parts[0] === "rules" && parts[2] === "value") {
      unparsedCalculations.push(parts[1] as string);
    }
  }
  return {
    root: compiled.definition.root,
    journey: wrapped !== undefined ? (compiled.definition.journey as { journeys: unknown[] }).journeys[0] : journey,
    problems: compiled.problems,
    warnings: compiled.warnings === undefined ? [] : compiled.warnings,
    unparsedCalculations,
    policy: policyWord,
    risky: riskyWord,
    derived: kernelRecord() as Record<string, unknown>
  };
}

/**
 * The key a prepared definition is remembered by: the formula-error word, the risky-pattern
 * word, the parser's signatures (name and argument counts, sorted by name) and the exact JSON
 * text of the form, the journey and the PDF layouts. Equal keys mean equal inputs to the
 * compile, so a hit is the object a miss would have built. The text is not re-sorted: the same
 * definition written with its members in another order is another entry (a miss, never a wrong
 * answer). Hosts hand the kernel data that came through JSON; a definition that cannot be
 * written as JSON text (a cycle, a BigInt) gets no key, and its run prepares its own.
 */
export function kernelPreparedKey(
  cache: KernelPreparedCache,
  form: unknown,
  journey: unknown,
  pdf: unknown,
  policyWord: string,
  riskyWord: unknown,
  signatures: FormulaFunctionSignature[]
): string | undefined {
  try {
    const formText: unknown = JSON.stringify(form);
    const journeyText: unknown = journey === undefined ? "" : JSON.stringify(journey);
    const pdfText: unknown = pdf === undefined ? "" : JSON.stringify(pdf);
    const riskyText: unknown = riskyWord === undefined ? "" : JSON.stringify(riskyWord);
    if (
      typeof formText !== "string" ||
      typeof journeyText !== "string" ||
      typeof pdfText !== "string" ||
      typeof riskyText !== "string"
    ) {
      return undefined;
    }
    // A definition longer than the whole bound is never kept: no key is built for it.
    if (formText.length > cache.maxChars) {
      return undefined;
    }
    if (cache.signatureList !== signatures || cache.signatureCount !== signatures.length) {
      const rows: string[] = [];
      for (const signature of signatures) {
        rows.push(String(signature.name) + ":" + String(signature.min) + ":" + String(signature.max));
      }
      rows.sort();
      cache.signatureKey = rows.join(",");
      cache.signatureList = signatures;
      cache.signatureCount = signatures.length;
    }
    return (
      policyWord +
      "\u0000" +
      riskyText +
      "\u0000" +
      cache.signatureKey +
      "\u0000" +
      journeyText +
      "\u0000" +
      pdfText +
      "\u0000" +
      formText
    );
  } catch {
    return undefined;
  }
}

/** The prepared definition a key names, marked as just used; `undefined` (and a miss counted) when the cache has none. */
export function kernelPreparedLookup(cache: KernelPreparedCache, key: string): KernelPrepared | undefined {
  const entries = cache.entries;
  for (let at = 0; at < entries.length; at += 1) {
    const entry = entries[at] as KernelPreparedEntry;
    if (entry.key === key) {
      cache.clock += 1;
      entry.used = cache.clock;
      cache.hits += 1;
      return entry.prepared;
    }
  }
  cache.misses += 1;
  return undefined;
}

/**
 * Remembers a prepared definition under its key, dropping the least recently used until the
 * cache is within its capacity and its key-text bound. A key longer than the whole bound is not
 * kept. Written so that a run cut short in the middle (the sandbox's deadline) leaves a cache
 * that is merely smaller or larger than intended, never one that answers wrongly: the counts
 * are worked out from the entries each time, not kept.
 */
export function kernelPreparedStore(cache: KernelPreparedCache, key: string, prepared: KernelPrepared): void {
  if (cache.capacity < 1 || key.length > cache.maxChars) {
    return;
  }
  const entries = cache.entries;
  cache.clock += 1;
  entries.push({ key, prepared, used: cache.clock });
  for (;;) {
    let chars = 0;
    let oldest = 0;
    for (let at = 0; at < entries.length; at += 1) {
      const entry = entries[at] as KernelPreparedEntry;
      chars += entry.key.length;
      if (entry.used < (entries[oldest] as KernelPreparedEntry).used) {
        oldest = at;
      }
    }
    if (entries.length <= cache.capacity && chars <= cache.maxChars) {
      return;
    }
    entries.splice(oldest, 1);
  }
}

/**
 * Cuts a prepared definition loose from the objects it was compiled from. The compile shares
 * every node it does not rewrite with the definition the run was handed, and a plugin validator
 * is handed that definition (`context.form`): a validator that wrote to it would change what the
 * next run of the same definition reads. So the run that built a prepared object, when
 * validators are about to run, swaps in private copies first (frozen ones, as the values a
 * validator is handed are: no reader writes to the tree, so a write would be a bug, and it fails
 * rather than leaks). Every index built over the shared nodes is dropped with them (rebuilt on
 * demand over the copies). A later run is handed a new definition of its own, which shares
 * nothing with the cached one.
 */
export function kernelPreparedIsolate(prepared: KernelPrepared): void {
  const root = kernelFrozenCopy(prepared.root) as ComponentNode;
  const journey = kernelFrozenCopy(prepared.journey);
  prepared.derived = kernelRecord() as Record<string, unknown>;
  prepared.root = root;
  prepared.journey = journey;
}

/**
 * An index over a prepared definition's tree, worked out by `build` the first time any reader
 * asks for `slot` and read back after. With no prepared object, or one made for another root,
 * it is just `build()`: the readers give the same answer with or without one, which is why a
 * hit cannot change an outcome. The answer is shared, so a reader must not write to it (the
 * `riskyPatterns` slot is a memo of verdicts that fills as patterns are met, and is the one
 * exception).
 */
export function kernelPreparedGet<T>(
  prepared: KernelPrepared | undefined,
  root: ComponentNode,
  slot: string,
  build: () => T
): T {
  if (prepared === undefined || prepared.root !== root) {
    return build();
  }
  const derived = prepared.derived;
  const known = derived[slot];
  if (known !== undefined) {
    return known as T;
  }
  const built = build();
  derived[slot] = built;
  return built;
}

/** The prepared-definition cache, which the host creates and keeps between runs, in composition order, for `PORTABLE_KERNEL_FUNCTIONS` (`../portable-kernel.ts`). */
export const KERNEL_PREPARED_FUNCTIONS: readonly ((...args: never[]) => unknown)[] = [
  kernelCreatePreparedCache,
  kernelPrepareDefinition,
  kernelPreparedKey,
  kernelPreparedLookup,
  kernelPreparedStore,
  kernelPreparedGet,
  kernelPreparedIsolate
];
