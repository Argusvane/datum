/**
 * The answers a PDF prints from: the envelope's JSON reading of the state's values, with each
 * collection's drawn rows kept whole, so a browser's PDF and the server's PDF of the same
 * submission print the same rows.
 */
import type { ComponentNode } from "../../core/schema/types.js";
import { kernelJsonAnswers } from "../../core/state/submittable-fold.js";
import { collectionPathOf } from "../../core/tree/data-scope.js";

/**
 * The answers as printed: each read as the envelope's JSON carries it (`kernelJsonAnswers`), and
 * every collection holding a drawn row with no answer yet (its keys hold `undefined`, which JSON
 * leaves out) given its rows whole at its path too, `{}` for that row, so the row is
 * printed as the server's PDF of the same submission prints it — which reads the rows posted
 * whole — rather than collapsing into the next. A form whose rows all hold an answer, or that has
 * no collection, prints from the answers unchanged.
 */
export function printedAnswers(root: ComponentNode, values: Record<string, unknown>): Record<string, unknown> {
  const out: Record<string, unknown> = { ...kernelJsonAnswers(values) };
  const paths = new Set<string>();
  const visit = (node: ComponentNode): void => {
    for (const group of Object.values(node.children ?? {})) {
      for (const child of group) {
        const path = collectionPathOf(child);
        if (path !== undefined) {
          paths.add(path);
        }
        visit(child);
      }
    }
  };
  visit(root);
  for (const path of paths) {
    if (Object.prototype.hasOwnProperty.call(out, path)) {
      continue;
    }
    const prefix = `${path}[`;
    const rows = new Map<number, Record<string, unknown>>();
    for (const key of Object.keys(values)) {
      if (!key.startsWith(prefix)) {
        continue;
      }
      const close = key.indexOf("]", prefix.length);
      const digits = close > prefix.length ? key.slice(prefix.length, close) : "";
      if (!/^\d+$/.test(digits) || key.charAt(close + 1) !== "." || close + 2 >= key.length) {
        continue;
      }
      const index = Number(digits);
      const row = rows.get(index) ?? {};
      rows.set(index, row);
      if (Object.prototype.hasOwnProperty.call(out, key)) {
        row[key.slice(close + 2)] = out[key];
      }
    }
    const ordered = [...rows.entries()].sort((a, b) => a[0] - b[0]).map(([, row]) => row);
    if (ordered.some((row) => Object.keys(row).length === 0)) {
      out[path] = ordered;
    }
  }
  return out;
}
