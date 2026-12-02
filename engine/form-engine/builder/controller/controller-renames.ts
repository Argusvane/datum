/**
 * Following a rename into what reads the old name: the rules that read a component's id, and the
 * PDF layouts' document language when one of the form's languages is renamed. Pure rewrites, kept
 * apart from the controller, which decides when a rename happens and records it as a step.
 */
import type { ComponentRules } from "../../core/schema/types.js";
import { renameIdInRuleSource, repointLeadingIds, unparsedFormulaNaming } from "../formula/rename.js";
import { isPlainObject } from "./controller-property-paths.js";

/** `rules` with each rule's reads of a renamed node led by its new id ({@link repointLeadingIds}). */
export function repointRulePaths(rules: ComponentRules, renames: ReadonlyMap<string, string>): ComponentRules {
  return Object.fromEntries(Object.entries(rules).map(([key, rule]) => [key, repointLeadingIds(rule, renames)])) as ComponentRules;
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
 * The PDF layouts' block with every layout's own document language (`accessibility.lang`) that was
 * `from` now `to`: it is a code the form declares written as plain text, outside any translation,
 * so a language renamed in the form must reach it. The block itself when no layout names `from`.
 */
export function renameLayoutLanguage(block: unknown, from: string, to: string): unknown {
  if (!isPlainObject(block) || !Array.isArray(block.layouts)) {
    return block;
  }
  let touched = false;
  const layouts = block.layouts.map((layout: unknown) => {
    if (!isPlainObject(layout) || !isPlainObject(layout.accessibility) || layout.accessibility.lang !== from) {
      return layout;
    }
    touched = true;
    return { ...layout, accessibility: { ...layout.accessibility, lang: to } };
  });
  return touched ? { ...block, layouts } : block;
}
