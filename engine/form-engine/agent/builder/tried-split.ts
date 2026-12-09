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
 * Try it's typed answers now, split by who typed them,
 * the way the try body counts them: a key the assistant wrote that still holds its value
 * (`memory.tried`, canonical JSON) is the assistant's; any other non-empty key the person typed
 * (dirty, or a cell of a table whose rows they changed) is the person's. Read from the Try it
 * adapter's tried runtime, which during a journey's Try it is the session's, not the canvas
 * preview; a page without an adapter counts the shell's tried answers, all typed. Nothing while
 * Try it is off. `open` leaves Try it on this count, and `describe_builder` reports it.
 */
export function triedSplit(shared: BuilderToolsShared): { byPerson: number; byAssistant: number; total: number } {
  const ui = shared.host.ui;
  if (ui === undefined || !ui.trying()) {
    return { byPerson: 0, byAssistant: 0, total: 0 };
  }
  const tried = shared.memory.tried;
  const adapter = ui.tryIt?.();
  const typed = adapter !== undefined ? adapter.typed() : undefined;
  const values = typed?.values ?? ui.triedAnswers();
  const dirty = (key: string): boolean => {
    if (typed === undefined) {
      return true;
    }
    const bracket = key.indexOf("[");
    return typed.dirty.has(key) || (bracket > 0 && typed.dirty.has(key.slice(0, bracket)));
  };
  let byPerson = 0;
  let byAssistant = 0;
  for (const [key, value] of Object.entries(values)) {
    if (!nonEmptyAnswer(value)) {
      continue;
    }
    const wrote = tried.get(key);
    if (wrote !== undefined && wrote === stableJsonOrEmpty(value)) {
      byAssistant += 1;
    } else if (dirty(key)) {
      byPerson += 1;
    }
  }
  return { byPerson, byAssistant, total: byPerson + byAssistant };
}
