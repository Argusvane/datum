// A frozen copy of the code the reference index replaced, kept as the differential tests' oracle.
import type { ComponentRules } from "../../../../form-engine/core/schema/types.js";
import {
  renameIdInRuleSource,
  renamePluckKeysInRuleSource,
  renameRowKeysInRuleSource,
  unparsedFormulaNaming,
  type PluckKeyMove
} from "./rename-legacy.js";
/**
 * `rules` with every rule that reads `from` rewritten to read `to` (`renameIdInRuleSource`: a
 * formula string over the parser's spans, the object form through its formula), the same object
 * when none does; and, per rule, a formula that spells `from` but does
 * not parse, left as written. Every key of the object is a rule, so every key is read. A read of
 * a row's key (`row.sku`) is not the id's: it follows the keys the rename moved instead.
 */
export function renameRules(
  rules: ComponentRules,
  from: string,
  to: string
): { rules: ComponentRules; unparsed: Array<{ rule: string; formula: string }> } {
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

/** The body of `followRowKeys`'s `follow`, as it was. */
export function moveRowKeysInRules(
  current: ComponentRules,
  keys: ReadonlyArray<{ from: string; to: string }> | undefined,
  plucked: readonly PluckKeyMove[]
): ComponentRules {
  if (!keys && plucked.length === 0) {
    return current;
  }
  return Object.fromEntries(
    Object.entries(current).map(([key, rule]) => [
      key,
      renamePluckKeysInRuleSource(keys ? renameRowKeysInRuleSource(rule, keys) : rule, plucked)
    ])
  ) as ComponentRules;
}
