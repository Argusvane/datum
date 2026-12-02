/**
 * How the rules of the form's components follow a rename and a move of row keys. A component's
 * rename reaches every rule that reads its id (`renameIdInRuleSource`: over the parser's spans,
 * a grid row's `row.<key>` reads left to the keys); a move of row keys reaches the rules inside
 * that row (`row.<key>`) and, anywhere, a `pluck(<section>, "<key>")` of the section. The rules
 * are the reference index's: each component that has any, in tree order.
 */
import type { ComponentNode, ComponentRules } from "../../core/schema/types.js";
import { renameIdInRuleSource, renamePluckKeysInRuleSource, renameRowKeysInRuleSource, unparsedFormulaNaming, type PluckKeyMove } from "../formula/rename.js";
import { collectFormReferences, formNodeAt } from "./collect-form.js";

/** Every component under `root` whose rules the index finds, in tree order, with its rules. */
export function ruleHolders(root: ComponentNode): Array<{ node: ComponentNode; rules: ComponentRules }> {
  const out: Array<{ node: ComponentNode; rules: ComponentRules }> = [];
  let last: ComponentNode | undefined;
  for (const reference of collectFormReferences(root)) {
    if (reference.kind !== "rule") {
      continue;
    }
    const node = formNodeAt(root, reference.site.path);
    if (node !== last) {
      out.push({ node, rules: node.rules as ComponentRules });
      last = node;
    }
  }
  return out;
}

/**
 * `rules` with every rule that reads `from` rewritten to read `to` (`renameIdInRuleSource`: a
 * formula string over the parser's spans, the object form through its formula), the same object
 * when none does; and, per rule, a formula that spells `from` but does
 * not parse, left as written. Every key of the object is a rule, so every key is read. A read of
 * a row's key (`row.sku`) is not the id's: it follows the keys the rename moved instead.
 */
export function renameRules(rules: ComponentRules, from: string, to: string): { rules: ComponentRules; unparsed: Array<{ rule: string; formula: string }> } {
  const unparsed: Array<{ rule: string; formula: string }> = [];
  let next: Record<string, unknown> | undefined;
  for (const [key, rule] of Object.entries(rules)) {
    const formula = unparsedFormulaNaming(rule, from);
    if (formula !== undefined) {
      unparsed.push({ rule: key, formula });
    }
    const renamed = renameIdInRuleSource(rule, from, to);
    if (renamed !== rule) {
      next ??= { ...rules };
      next[key] = renamed;
    }
  }
  return { rules: next === undefined ? rules : (next as ComponentRules), unparsed };
}

/**
 * `rules` with each rule's reads of its row's keys following `keys` (the keys that moved in the
 * row the rules sit in, none when they sit in no such row) and each `pluck` of a section's column
 * following `plucked`: a copy of every entry, each the same rule when nothing in it moved.
 */
export function moveRowKeysInRules(rules: ComponentRules, keys: ReadonlyArray<{ from: string; to: string }> | undefined, plucked: readonly PluckKeyMove[]): ComponentRules {
  return Object.fromEntries(Object.entries(rules).map(([key, rule]) => [key, renamePluckKeysInRuleSource(keys ? renameRowKeysInRuleSource(rule, keys) : rule, plucked)])) as ComponentRules;
}
