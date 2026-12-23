/**
 * Try it's typed answers, and who typed them: one count for every tool that warns before leaving
 * Try it and for Try it's own body. The main agent chunk imports this module, so the lazy bodies
 * reach it there.
 */
import type { BuilderToolsShared } from "./context.js";
import { stableJsonOrEmpty } from "../../core/util/values.js";

/** An answer the person or the agent gave: not empty, not a record of unticked choices. */
export function nonEmptyAnswer(value: unknown): boolean {
  if (value === undefined || value === null || value === "") {
    return false;
  }
  if (Array.isArray(value)) {
    return value.length > 0;
  }
  if (typeof value === "number") {
    return !Number.isNaN(value);
  }
  if (typeof value === "object") {
    return Object.values(value as Record<string, unknown>).some(
      (inner) => inner === true || (inner !== false && nonEmptyAnswer(inner))
    );
  }
  return true;
}

/**
 * What `memory.tried` holds before the value of a cell the assistant's table write left as it was:
 * nobody typed it, though the write changed the rows around it.
 */
export const CARRIED = "=";

/**
 * Whose answer a key holds: the assistant's while it holds the value the assistant wrote there; the
 * person's when they typed it, which is a dirty key or a cell of a table whose rows changed (every
 * key without a `dirty`). A calculation's, a default's and a carried-over cell's are nobody's.
 */
export function typedByOf(
  key: string,
  value: unknown,
  tried: ReadonlyMap<string, string>,
  dirty: ReadonlySet<string> | undefined
): "person" | "assistant" | undefined {
  if (!nonEmptyAnswer(value)) {
    return undefined;
  }
  const held = tried.get(key);
  if (held !== undefined) {
    const now = stableJsonOrEmpty(value);
    if (held === now) {
      return "assistant";
    }
    if (held === CARRIED + now) {
      return undefined;
    }
  }
  const bracket = key.indexOf("[");
  return dirty === undefined || dirty.has(key) || (bracket > 0 && dirty.has(key.slice(0, bracket)))
    ? "person"
    : undefined;
}

/** Who gave each typed answer ({@link typedByOf}), and the keys the person's are under. */
export function typedCounts(
  typed: { values: Readonly<Record<string, unknown>>; dirty?: ReadonlySet<string> },
  tried: ReadonlyMap<string, string>
): { byPerson: number; byAssistant: number; personKeys: string[] } {
  let byAssistant = 0;
  const personKeys: string[] = [];
  for (const [key, value] of Object.entries(typed.values)) {
    const by = typedByOf(key, value, tried, typed.dirty);
    if (by === "assistant") {
      byAssistant += 1;
    } else if (by === "person") {
      personKeys.push(key);
    }
  }
  return { byPerson: personKeys.length, byAssistant, personKeys };
}

/**
 * Try it's typed answers now, split by who typed them,
 * the way the try body counts them ({@link typedByOf}). Read from the Try it
 * adapter's tried runtime, which during a journey's Try it is the session's, not the canvas
 * preview; a page without an adapter counts the shell's tried answers, all typed. Nothing while
 * Try it is off. `open` leaves Try it on this count, and `describe_builder` reports it.
 */
export function triedSplit(shared: BuilderToolsShared): { byPerson: number; byAssistant: number; total: number } {
  const ui = shared.host.ui;
  if (ui === undefined || !ui.trying()) {
    return { byPerson: 0, byAssistant: 0, total: 0 };
  }
  const typed = ui.tryIt?.()?.typed() ?? { values: ui.triedAnswers() };
  const { byPerson, byAssistant } = typedCounts(typed, shared.memory.tried);
  return { byPerson, byAssistant, total: byPerson + byAssistant };
}
