/**
 * The answers a printed form's header and footer read that the form has no field at. A slot's
 * placeholder that reads an answer (`printSlotReadsAnswer`: a bare name, never a `$` name such as
 * the title, the date, the page counters, the receipt or the host) reads it by value path alone, so one at a path no field's data
 * reaches prints blank for good: a field deleted, or a data key changed while the slot was being
 * written, or the printer's own name spelt without its `$` (`{{page}}` for `{{$page}}`, which
 * the note suggests). The Header & footer card says so under the slot. The slots are the reference index's
 * (`collectFormReferences`), in the order the settings list them.
 *
 * Pure and static.
 */
import type { ComponentNode } from "../../core/schema/types.js";
import { rendererSpellingOf, scanPlaceholders } from "../../core/text/placeholders.js";
import { buildDataPaths } from "../../core/tree/data-scope.js";
import { printSlotReadsAnswer } from "../../render/print/slot-text.js";
import { renameValuePathByMove } from "../formula/rename.js";
import { collectFormReferences } from "../references/collect-form.js";

/** One placeholder of a slot that reads an answer no field of the form has. */
export interface MissingPrintSlotBinding {
  band: "header" | "footer";
  slot: "start" | "end";
  /** The placeholder's path, as written. */
  name: string;
  /** The printer's own name `name` spells without its `$` (`$page` for `page`), when it spells one. */
  suggestion?: string;
}

/** Whether `path` is, or lies under, one of `paths` (an entry's index read as `[]`), as the slot's follow-up of a move reads it. */
function reaches(path: string, paths: readonly string[]): boolean {
  return paths.some((at) => renameValuePathByMove(path, { from: at, to: `${at}\u0001` }) !== path);
}

/** The value paths the form under `root` keeps its answers at. */
export function printValuePaths(root: ComponentNode): string[] {
  return [...buildDataPaths(root)].filter(([id, path]) => id !== root.id && path !== "").map(([, path]) => path);
}

/** The answer-reading placeholders of `text` (a slot's text, typed or stored) at no path of `paths` ({@link printValuePaths}), each once, as written. */
export function missingSlotPaths(text: string, paths: readonly string[]): string[] {
  const out: string[] = [];
  for (const piece of scanPlaceholders(text)) {
    if (
      "path" in piece &&
      printSlotReadsAnswer(piece.path) &&
      !reaches(piece.path, paths) &&
      !out.includes(piece.path)
    ) {
      out.push(piece.path);
    }
  }
  return out;
}

/** Every header and footer placeholder of the form under `root` that reads an answer the form has no field at, slot by slot. */
export function missingPrintSlotBindings(root: ComponentNode): MissingPrintSlotBinding[] {
  const paths = printValuePaths(root);
  const out: MissingPrintSlotBinding[] = [];
  for (const reference of collectFormReferences(root)) {
    if (reference.kind !== "print-slot" || reference.target.type !== "template") {
      continue;
    }
    const [, , band, slot] = reference.site.path as [string, string, "header" | "footer", "start" | "end"];
    for (const name of missingSlotPaths(reference.target.text as string, paths)) {
      const suggestion = rendererSpellingOf(name);
      out.push({ band, slot, name, ...(suggestion !== undefined ? { suggestion } : {}) });
    }
  }
  return out;
}
