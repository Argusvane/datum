/**
 * The small records a kernel run keeps and hands over: the run log validators write to, the
 * slot name that tells one `kinds` map's prepared indexes from another's, the deep frozen copy
 * of the values a plugin validator is handed, and that validator's answer checked and copied as
 * plain data.
 *
 * Part of the portable validation kernel, and bound by the rules in the opening comment of
 * `../portable-kernel.ts`: top-level `function` declarations only, no module constant, every
 * name prefixed and unique, no locale-sensitive API, records keyed by submitted text built
 * without a prototype and read through `kernelOwn`. Every function here is listed in
 * {@link KERNEL_RUN_RECORD_FUNCTIONS}, which `PORTABLE_KERNEL_FUNCTIONS` splices into the
 * sandbox program; a value imported here is a function another such list splices. Types may
 * come from `../portable-kernel.ts`: they are erased, so they make no module cycle.
 */

import type { ValidationLogThreshold, ValidationLogEntry } from "../../../core/schema/contracts.js";
import { kernelOwn } from "../../../core/state/submittable-fold.js";
import type { KernelLog } from "../portable-kernel.js";

/**
 * The part of a prepared slot's name that tells one `kinds` map from another: `""` for no map,
 * else the map's JSON text, so an index read through the map is never shared with a run that
 * hands another (a map that cannot be written as JSON is its own text, `"\u0000?"`, and is read
 * per run as data the kernel ignores anyway).
 */
export function kernelKindsSlot(kinds: unknown): string {
  if (kinds === undefined || kinds === null) {
    return "";
  }
  try {
    const text: unknown = JSON.stringify(kinds);
    return typeof text === "string" ? "\u0000" + text : "\u0000?";
  } catch {
    return "\u0000?";
  }
}

/**
 * The run log: what validators write to as `context.log`, and the kernel for its
 * own steps. Entries at or above the threshold are kept in order, up to a cap of 200, and
 * travel back in the outcome for the host to forward to a logger of its own; below the
 * threshold a call costs one comparison. The default threshold is `warn`, so a run that
 * behaves records nothing and the outcome carries no log. Plain data only — the
 * sandbox has no clock, so no timestamps; the host stamps the batch — and no stacks, so the
 * same run yields the same log on every engine.
 */
export function kernelCreateLog(threshold: unknown): KernelLog {
  const ranks: Record<string, number> = { debug: 10, info: 20, warn: 30, error: 40, off: 99 };
  const level: ValidationLogThreshold =
    typeof threshold === "string" && kernelOwn(ranks, threshold) !== undefined
      ? (threshold as ValidationLogThreshold)
      : "warn";
  const floor = ranks[level] as number;
  const log: KernelLog = {
    level,
    entries: [],
    dropped: 0,
    write(entryLevel, message, data) {
      if ((ranks[entryLevel] as number) < floor) {
        return;
      }
      if (log.entries.length >= 200) {
        log.dropped += 1;
        return;
      }
      // Each entry is capped, not only their number: a message over 8 KiB is cut with a marker,
      // data over 8 KiB serialised is replaced by a note of its size.
      let text = String(message);
      if (text.length > 8192) {
        const last = text.charCodeAt(8191);
        text = text.slice(0, last >= 0xd800 && last <= 0xdbff ? 8191 : 8192) + "... [truncated]";
      }
      let kept: unknown = data;
      if (data !== undefined) {
        let size: number;
        try {
          const json = JSON.stringify(data) as string | undefined;
          size = json === undefined ? 0 : json.length;
        } catch {
          size = Infinity;
        }
        if (size > 8192) {
          kept = { truncated: true, size: size === Infinity ? null : size };
        }
      }
      log.entries.push(
        kept === undefined ? { level: entryLevel, message: text } : { level: entryLevel, message: text, data: kept }
      );
    },
    debug(message, data) {
      log.write("debug", message, data);
    },
    info(message, data) {
      log.write("info", message, data);
    },
    warn(message, data) {
      log.write("warn", message, data);
    },
    error(message, data) {
      log.write("error", message, data);
    }
  };
  return log;
}

/** The entries a run kept, with one closing warning when the cap dropped any. */
export function kernelFinishLog(log: KernelLog): ValidationLogEntry[] {
  if (log.dropped > 0) {
    return log.entries.concat([
      { level: "warn", message: "run log truncated", data: { kept: log.entries.length, dropped: log.dropped } }
    ]);
  }
  return log.entries;
}

/**
 * A deep, frozen copy of `value`: what a plugin validator is handed as
 * `context.values`. A validator is a judge, not a writer: whatever it does to its copy (it may
 * try, and under strict mode a write to a frozen object throws, which fails the validator
 * closed) the answers the run stores are the fold's. Walked with an explicit stack, so a
 * deeply nested answer cannot exhaust the sandbox's call stack; keys are defined, not assigned,
 * so an own `__proto__` key stays a key. Only enumerable own properties are copied (what JSON
 * carries).
 */
export function kernelFrozenCopy(value: unknown): unknown {
  if (value === null || typeof value !== "object") {
    return value;
  }
  const top: object = Array.isArray(value) ? [] : {};
  const stack: Array<{ from: Record<string, unknown>; to: object }> = [
    { from: value as Record<string, unknown>, to: top }
  ];
  const copies: object[] = [];
  while (stack.length > 0) {
    const item = stack.pop() as { from: Record<string, unknown>; to: object };
    copies.push(item.to);
    for (const key of Object.keys(item.from)) {
      const child = item.from[key];
      let copy: unknown = child;
      if (child !== null && typeof child === "object") {
        copy = Array.isArray(child) ? [] : {};
        stack.push({ from: child as Record<string, unknown>, to: copy as object });
      }
      Object.defineProperty(item.to, key, { value: copy, enumerable: true, writable: true, configurable: true });
    }
  }
  for (let at = 0; at < copies.length; at += 1) {
    Object.freeze(copies[at]);
  }
  return top;
}

/**
 * A validator's `errors` list copied as plain data, every level, in one pass that reads each
 * member once: lists by index into fresh lists (never through the plugin's own `map`, which a
 * list subclass can turn into anything with `Symbol.species`), records by their own enumerable
 * keys into fresh records, anything else as it is. `undefined` when the list nests deeper than
 * 32 levels or holds more than 100,000 lists, records and members in all: such an answer (a
 * parameter that holds itself, a chain hundreds of levels deep) is no answer the run can write
 * out, and is read as unusable, failing closed, rather than overflow the stack writing it.
 * Explicit stack.
 */
export function kernelValidatorErrorsCopy(listed: unknown[]): unknown[] | undefined {
  const maxDepth = 32;
  let budget = 100000;
  const root: unknown[] = [];
  const stack: Array<{
    from: unknown;
    into: unknown[] | Record<string, unknown>;
    key: string | number;
    depth: number;
  }> = [];
  const length = listed.length;
  // Each list or record is weighed before any of its members is read or held, so an answer far
  // past the bound (a sparse list of millions of slots) costs nothing to refuse.
  budget -= length;
  if (budget < 0) {
    return undefined;
  }
  for (let at = 0; at < length; at += 1) {
    stack.push({ from: listed[at], into: root, key: at, depth: 1 });
  }
  while (stack.length > 0) {
    if (budget < 0) {
      return undefined;
    }
    const item = stack.pop() as {
      from: unknown;
      into: unknown[] | Record<string, unknown>;
      key: string | number;
      depth: number;
    };
    const from = item.from;
    let copy: unknown = from;
    if (from !== null && typeof from === "object") {
      if (item.depth >= maxDepth) {
        return undefined;
      }
      if (Array.isArray(from)) {
        const list: unknown[] = [];
        const count = from.length;
        budget -= count + 1;
        if (budget < 0) {
          return undefined;
        }
        for (let at = 0; at < count; at += 1) {
          list.push(undefined);
          stack.push({ from: from[at], into: list, key: at, depth: item.depth + 1 });
        }
        copy = list;
      } else {
        const record: Record<string, unknown> = {};
        const keys = Object.keys(from);
        budget -= keys.length + 1;
        if (budget < 0) {
          return undefined;
        }
        for (let k = 0; k < keys.length; k += 1) {
          const key = keys[k] as string;
          Object.defineProperty(record, key, {
            value: undefined,
            writable: true,
            enumerable: true,
            configurable: true
          });
          stack.push({ from: (from as Record<string, unknown>)[key], into: record, key, depth: item.depth + 1 });
        }
        copy = record;
      }
    }
    if (Array.isArray(item.into)) {
      item.into[item.key as number] = copy;
    } else {
      Object.defineProperty(item.into, item.key as string, {
        value: copy,
        writable: true,
        enumerable: true,
        configurable: true
      });
    }
  }
  return root;
}

/**
 * What is wrong with a plugin validator's answer, or `undefined` when it is usable: an object, not a promise, whose `errors` is a list of records that each carry a
 * string `code`. A validator that cannot answer is no pass; the run fails as a validator that
 * will not run does (`validator_unavailable` in the service, `wasm.execution_error` in the
 * browser).
 */
export function kernelValidatorFault(result: unknown): string | undefined {
  if (result === null || result === undefined) {
    return "returned " + String(result);
  }
  if (typeof result !== "object") {
    return "returned " + typeof result;
  }
  if (typeof (result as { then?: unknown }).then === "function") {
    return "returned a promise (a validator must answer synchronously)";
  }
  const errors = (result as { errors?: unknown }).errors;
  if (!Array.isArray(errors)) {
    return "returned no { errors } list";
  }
  for (let at = 0; at < errors.length; at += 1) {
    const entry: unknown = errors[at];
    if (
      entry === null ||
      typeof entry !== "object" ||
      Array.isArray(entry) ||
      typeof (entry as { code?: unknown }).code !== "string"
    ) {
      return "returned an error entry without a string code (entry " + at + ")";
    }
  }
  return undefined;
}

/** The run's record helpers, in composition order, for `PORTABLE_KERNEL_FUNCTIONS` (`../portable-kernel.ts`). */
export const KERNEL_RUN_RECORD_FUNCTIONS: readonly ((...args: never[]) => unknown)[] = [
  kernelKindsSlot,
  kernelCreateLog,
  kernelFinishLog,
  kernelFrozenCopy,
  kernelValidatorErrorsCopy,
  kernelValidatorFault
];
