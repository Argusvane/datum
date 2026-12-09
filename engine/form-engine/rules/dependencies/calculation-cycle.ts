/**
 * The static check for calculations that feed one another, shared by the browser's dependency
 * graph (`DependencyGraph.findCalculationCycle`) and the sandbox kernel, which names the cycle
 * when its recompute does not settle.
 *
 * Kernel-shaped like the evaluator: the sandbox program splices these
 * functions' source in beside the portable kernel, so the file holds top-level `function`
 * declarations only, referencing only each other and standard globals; no module constants.
 * Every function is listed in {@link CALCULATION_CYCLE_FUNCTIONS}, which `PORTABLE_KERNEL_FUNCTIONS`
 * spreads.
 */

import type { Expression } from "../../core/expressions/expression.js";

/**
 * The component id a read depends on: the path up to its first `[` or `.`. A contextual read
 * (`row.`, `ancestor.`, `host.`, `component`) depends on no calculation by id: the empty text.
 */
export function kernelCalculationInput(path: string): string {
  if (
    path === "component" ||
    path.startsWith("component.") ||
    path.startsWith("row.") ||
    path.startsWith("ancestor.") ||
    path.startsWith("host.")
  ) {
    return "";
  }
  const bracket = path.indexOf("[");
  const dot = path.indexOf(".");
  let end = path.length;
  if (bracket >= 0 && bracket < end) {
    end = bracket;
  }
  if (dot >= 0 && dot < end) {
    end = dot;
  }
  return path.slice(0, end);
}

/**
 * A cycle among calculations as an ordered id list that ends where it began (`a`, `b`, `a`), or
 * `undefined`. `ids` are the calculations in order; `inputs[i]` are the component ids the
 * calculation `ids[i]` reads (any that is not a calculation is ignored). Depth-first in the
 * given order with an explicit path, so a chain of any length is checked.
 */
export function kernelFindCalculationCycle(ids: string[], inputs: string[][]): string[] | undefined {
  const at = Object.create(null) as Record<string, number>;
  const state: number[] = [];
  for (let i = 0; i < ids.length; i += 1) {
    at[ids[i] as string] = i;
    state.push(0);
  }
  for (let root = 0; root < ids.length; root += 1) {
    if (state[root] !== 0) {
      continue;
    }
    const path: number[] = [root];
    const next: number[] = [0];
    state[root] = 1;
    while (path.length > 0) {
      const top = path.length - 1;
      const node = path[top] as number;
      const list = inputs[node] as string[];
      if ((next[top] as number) >= list.length) {
        state[node] = 2;
        path.pop();
        next.pop();
        continue;
      }
      const input = list[next[top] as number] as string;
      next[top] = (next[top] as number) + 1;
      const target = at[input];
      if (target === undefined) {
        continue;
      }
      if (state[target] === 1) {
        const cycle: string[] = [];
        for (let i = path.indexOf(target); i < path.length; i += 1) {
          cycle.push(ids[path[i] as number] as string);
        }
        cycle.push(ids[target] as string);
        return cycle;
      }
      if (state[target] === 0) {
        state[target] = 1;
        path.push(target);
        next.push(0);
      }
    }
  }
  return undefined;
}

/**
 * The cells of sections' entries a calculation reads by column, each as its row shape
 * (`lines[].n`), in reading order, repeats kept; every branch counts, taken or not, as in the
 * evaluator's `kernelExprReadPaths`. `collections` is section id -> the collection path its
 * entries live at. What makes a loop between a total and the column it totals a static cycle,
 * and a total over one column read by a cell of another column none. The reads that name a
 * column:
 *
 * - `pluck(rows, "key")` with the key written as a text, where `rows` is a section named by its
 *   id, or one reached through the calls that hand the rows on as they are: `reverse`,
 *   `distinct`, `selected`, the list of `append`, any argument of `coalesce`, any branch of an
 *   `if`; and an entry appended to such a list (`first`, `last`, `section.0`).
 * - an entry's answer by its key (`lines[0].n`), and by its place in the section's list
 *   (`lines.0.n`, and anything read inside that cell).
 *
 * A section read any other way names no column and gives nothing here: handed whole to a call
 * (`count(lines)`, `len`, `empty`, `sort`, a plugin's function), a `pluck` whose key is worked
 * out, a whole entry (`first(lines)`, `lines.0`) outside a `pluck`. Of those, all but `count`,
 * `len` and `empty` handed the rows themselves read every column
 * ({@link kernelCalculationWholeSections}).
 * Explicit stack.
 */
export function kernelCalculationColumnShapes(expression: Expression, collections: Record<string, string>): string[] {
  const shapes: string[] = [];
  const index = /^(?:0|[1-9][0-9]*)$/;
  const stack: Expression[] = [expression];
  while (stack.length > 0) {
    const node = stack.pop() as Expression;
    switch (node.kind) {
      case "path": {
        const path = node.path;
        if (kernelCalculationInput(path) === "") {
          break;
        }
        const open = path.indexOf("[");
        if (open >= 0) {
          const close = path.indexOf("]", open);
          if (
            open > 0 &&
            close > 0 &&
            path.charAt(close + 1) === "." &&
            close + 2 < path.length &&
            index.test(path.slice(open + 1, close))
          ) {
            shapes.push(path.slice(0, open) + "[]." + path.slice(close + 2));
          }
          break;
        }
        const parts = path.split(".");
        const section = parts[0] as string;
        if (
          parts.length >= 3 &&
          index.test(parts[1] as string) &&
          Object.prototype.hasOwnProperty.call(collections, section)
        ) {
          shapes.push((collections[section] as string) + "[]." + (parts[2] as string));
        }
        break;
      }
      case "unary":
        stack.push(node.operand);
        break;
      case "binary":
      case "logical":
      case "arithmetic":
        stack.push(node.right, node.left);
        break;
      case "call": {
        const key = node.args[1];
        if (node.name === "pluck" && key !== undefined && key.kind === "literal" && typeof key.value === "string") {
          for (const section of kernelCalculationRowSources(node.args[0] as Expression)) {
            if (Object.prototype.hasOwnProperty.call(collections, section)) {
              shapes.push((collections[section] as string) + "[]." + key.value);
            }
          }
        }
        for (let i = node.args.length - 1; i >= 0; i -= 1) {
          stack.push(node.args[i] as Expression);
        }
        break;
      }
      case "if": {
        if (node.else !== undefined) {
          stack.push(node.else);
        }
        for (let i = node.cases.length - 1; i >= 0; i -= 1) {
          const entry = node.cases[i] as { when: Expression; then: Expression };
          stack.push(entry.then, entry.when);
        }
        break;
      }
      default:
        break;
    }
  }
  return shapes;
}

/**
 * The ids `rows`, the first argument of a `pluck`, may take its rows from: a path that names a
 * component by id alone, reached directly or through the calls that hand a list's items on as
 * they are (see {@link kernelCalculationColumnShapes}). Whether an id is a section is the
 * caller's to say. Explicit stack; each entry is an expression and whether one item (an entry)
 * is wanted of it, not a list.
 */
export function kernelCalculationRowSources(rows: Expression): string[] {
  const ids: string[] = [];
  const stack: Array<{ node: Expression; item: boolean }> = [{ node: rows, item: false }];
  while (stack.length > 0) {
    const top = stack.pop() as { node: Expression; item: boolean };
    const node = top.node;
    const item = top.item;
    if (node.kind === "path") {
      const path = node.path;
      if (kernelCalculationInput(path) === "" || path.indexOf("[") >= 0) {
        continue;
      }
      const parts = path.split(".");
      if (item ? parts.length === 2 && /^(?:0|[1-9][0-9]*)$/.test(parts[1] as string) : parts.length === 1) {
        ids.push(parts[0] as string);
      }
    } else if (node.kind === "if") {
      if (node.else !== undefined) {
        stack.push({ node: node.else, item });
      }
      for (let i = node.cases.length - 1; i >= 0; i -= 1) {
        stack.push({ node: (node.cases[i] as { then: Expression }).then, item });
      }
    } else if (node.kind === "call") {
      const first = node.args[0];
      if (node.name === "coalesce") {
        for (let i = node.args.length - 1; i >= 0; i -= 1) {
          stack.push({ node: node.args[i] as Expression, item });
        }
      } else if (first === undefined) {
        continue;
      } else if (item) {
        if (node.name === "first" || node.name === "last") {
          stack.push({ node: first, item: false });
        }
      } else if (node.name === "reverse" || node.name === "distinct" || node.name === "selected") {
        stack.push({ node: first, item: false });
      } else if (node.name === "append") {
        const added = node.args[1];
        if (added !== undefined) {
          stack.push({ node: added, item: true });
        }
        stack.push({ node: first, item: false });
      }
    }
  }
  return ids;
}

/**
 * The sections a calculation reads whole, as section ids in reading order, each once: those whose
 * every column the loop check follows, since which column the rule reads cannot be known before it
 * runs. `collections` is section id -> the collection path its entries live at (an id not in it
 * is no section). Every branch counts, taken or not. What a call is handed of a section, its rows
 * or one of its entries, is read as {@link kernelCalculationRowsHeld} reads it. The reads:
 *
 * - a call of any function, a built-in or a plugin's (`sort(lines)`, `sum(first(lines))`,
 *   `join(lines, ",")`, `myTotal(lines)`), handed a section's rows or an entry as any argument,
 *   but for the calls below;
 * - a `pluck` whose key is worked out (`pluck(lines, column)`), not written: a key written as
 *   anything but a text reads no column at all;
 * - `count`, `len`, `empty` and `selected` handed an entry (`count(first(lines))`): an entry's
 *   ticked boxes, or whether anything in it is filled, are its answers;
 * - the rule's own answer, where it is a section's rows or one of its entries (`first(lines)`).
 *
 * Handed the rows themselves, `count`, `len` and `empty` read how many entries there are and
 * `selected` hands them on, so a count of the rows that a cell reads is no loop. A `pluck` with a
 * written key reads its column alone ({@link kernelCalculationColumnShapes}), and the calls that
 * hand rows on as they are (`reverse`, `distinct`, `append`, `coalesce`, `first`, `last`, an
 * `if`'s branches) read what the call they are handed to reads. Explicit stack.
 */
export function kernelCalculationWholeSections(expression: Expression, collections: Record<string, string>): string[] {
  const sections: string[] = [];
  const held: string[] = [];
  for (const one of kernelCalculationRowsHeld(expression)) {
    held.push(one.id);
  }
  const stack: Expression[] = [expression];
  while (stack.length > 0) {
    const node = stack.pop() as Expression;
    switch (node.kind) {
      case "unary":
        stack.push(node.operand);
        break;
      case "binary":
      case "logical":
      case "arithmetic":
        stack.push(node.right, node.left);
        break;
      case "call": {
        const lists: Expression[] = [];
        const name = node.name;
        if (name === "pluck") {
          const rows = node.args[0];
          const key = node.args[1];
          if (rows !== undefined && key !== undefined && key.kind !== "literal") {
            lists.push(rows);
          }
        } else if (name === "count" || name === "len" || name === "empty" || name === "selected") {
          const first = node.args[0];
          if (first !== undefined) {
            for (const one of kernelCalculationRowsHeld(first)) {
              if (one.entry) {
                held.push(one.id);
              }
            }
          }
        } else if (
          name !== "coalesce" &&
          name !== "reverse" &&
          name !== "distinct" &&
          name !== "append" &&
          name !== "first" &&
          name !== "last"
        ) {
          for (const arg of node.args) {
            for (const one of kernelCalculationRowsHeld(arg)) {
              held.push(one.id);
            }
          }
        }
        for (const list of lists) {
          for (const section of kernelCalculationRowSources(list)) {
            held.push(section);
          }
        }
        for (let i = node.args.length - 1; i >= 0; i -= 1) {
          stack.push(node.args[i] as Expression);
        }
        break;
      }
      case "if": {
        if (node.else !== undefined) {
          stack.push(node.else);
        }
        for (let i = node.cases.length - 1; i >= 0; i -= 1) {
          const entry = node.cases[i] as { when: Expression; then: Expression };
          stack.push(entry.then, entry.when);
        }
        break;
      }
      default:
        break;
    }
  }
  for (const section of held) {
    if (Object.prototype.hasOwnProperty.call(collections, section) && sections.indexOf(section) < 0) {
      sections.push(section);
    }
  }
  return sections;
}

/**
 * The ids whose rows a value may hold, for {@link kernelCalculationWholeSections}, in reading
 * order, repeats kept, each with whether it is held as an entry (`entry`): `false` where the value
 * may be the rows themselves, as read (`lines`) or handed on as they are (`reverse`, `distinct`,
 * `selected`, the list of `append`, any argument of `coalesce`, any branch of an `if`); `true`
 * where it may be or hold one entry of them (`lines.0`, `first(lines)`, `last`, the item of
 * `append`, a section's rows appended as one item). A path that names a component by id alone
 * counts; whether an id is a section is the caller's to say. Explicit stack; each entry is an
 * expression and whether what it holds is inside the value rather than the value itself.
 */
export function kernelCalculationRowsHeld(value: Expression): Array<{ id: string; entry: boolean }> {
  const held: Array<{ id: string; entry: boolean }> = [];
  const stack: Array<{ node: Expression; inside: boolean }> = [{ node: value, inside: false }];
  while (stack.length > 0) {
    const top = stack.pop() as { node: Expression; inside: boolean };
    const node = top.node;
    const inside = top.inside;
    if (node.kind === "path") {
      const path = node.path;
      if (kernelCalculationInput(path) === "" || path.indexOf("[") >= 0) {
        continue;
      }
      const parts = path.split(".");
      if (parts.length === 1) {
        held.push({ id: parts[0] as string, entry: inside });
      } else if (parts.length === 2 && /^(?:0|[1-9][0-9]*)$/.test(parts[1] as string)) {
        held.push({ id: parts[0] as string, entry: true });
      }
    } else if (node.kind === "if") {
      if (node.else !== undefined) {
        stack.push({ node: node.else, inside });
      }
      for (let i = node.cases.length - 1; i >= 0; i -= 1) {
        stack.push({ node: (node.cases[i] as { then: Expression }).then, inside });
      }
    } else if (node.kind === "call") {
      const name = node.name;
      const first = node.args[0];
      if (name === "coalesce") {
        for (let i = node.args.length - 1; i >= 0; i -= 1) {
          stack.push({ node: node.args[i] as Expression, inside });
        }
      } else if (first === undefined) {
        continue;
      } else if (name === "reverse" || name === "distinct" || name === "selected") {
        stack.push({ node: first, inside });
      } else if (name === "first" || name === "last") {
        stack.push({ node: first, inside: true });
      } else if (name === "append") {
        const added = node.args[1];
        if (added !== undefined) {
          stack.push({ node: added, inside: true });
        }
        stack.push({ node: first, inside });
      }
    }
  }
  return held;
}

/**
 * The cells of sections' entries a rule reads through the sections it names, for the loop check,
 * in reading order, repeats kept: the cell of each column it reads
 * ({@link kernelCalculationColumnShapes}), then every cell of each section it reads whole
 * ({@link kernelCalculationWholeSections}). `collections` is section id -> collection path;
 * `cellByShape` row shape (`lines[].n`) -> the id of the cell there; `cellsOf` section id -> the
 * ids of its entries' cells. Which of those cells holds a calculation is the caller's to say. The
 * browser's graph (`registerCalculationInputs`) and the kernel's check
 * (`kernelCalculationLoop`) read a rule through this one function.
 */
export function kernelCalculationSectionInputs(
  expression: Expression,
  collections: Record<string, string>,
  cellByShape: Record<string, string>,
  cellsOf: Record<string, string[]>
): string[] {
  const inputs: string[] = [];
  for (const shape of kernelCalculationColumnShapes(expression, collections)) {
    if (Object.prototype.hasOwnProperty.call(cellByShape, shape)) {
      inputs.push(cellByShape[shape] as string);
    }
  }
  for (const section of kernelCalculationWholeSections(expression, collections)) {
    if (Object.prototype.hasOwnProperty.call(cellsOf, section)) {
      for (const cell of cellsOf[section] as string[]) {
        inputs.push(cell);
      }
    }
  }
  return inputs;
}

/** This module's functions, for the kernel's `PORTABLE_KERNEL_FUNCTIONS`. */
export const CALCULATION_CYCLE_FUNCTIONS: readonly ((...args: never[]) => unknown)[] = [
  kernelCalculationInput,
  kernelFindCalculationCycle,
  kernelCalculationColumnShapes,
  kernelCalculationRowSources,
  kernelCalculationRowsHeld,
  kernelCalculationWholeSections,
  kernelCalculationSectionInputs
];
