/**
 * What each Logic rule kind is to the editor: the rule key it stores under, the kinds a test's
 * expectation names, the ones that make a value or store `not(…)`, what New rule offers and the
 * catalog stem of each kind's words.
 */
import type { LogicRuleKind } from "./logic-types.js";

/** The kinds the editor writes, each with the rule key it stores under. */
export const EDITABLE_KINDS: Readonly<Partial<Record<LogicRuleKind, string>>> = {
  show: "visibleWhen",
  hide: "visibleWhen",
  require: "requiredWhen",
  validate: "validWhen",
  enable: "enabledWhen",
  readonly: "readonlyWhen",
  calculate: "value",
  default: "defaultValue",
  "min-rows": "minRows",
  "max-rows": "maxRows",
  filter: "filter",
  gate: "navigationGating",
  "show-step": "visibleWhen",
  "hide-step": "visibleWhen"
};

/**
 * The Logic kinds a rule key stands for when the Tests panel names the rule an expectation reads
 * (`expect x visible` reads `visibleWhen`, which a Show or a Hide rule stores).
 */
export const RULE_KEY_KINDS: Readonly<Record<string, readonly LogicRuleKind[]>> = {
  visibleWhen: ["show", "hide"],
  requiredWhen: ["require"],
  enabledWhen: ["enable"],
  readonlyWhen: ["readonly"],
  validWhen: ["validate"],
  calculate: ["calculate"]
};

/** The kinds no test can pin yet (a test has no expectation for them): their editors draw no "Pinned by" line. */
export const UNPINNABLE_KINDS: ReadonlySet<LogicRuleKind> = new Set(["default", "filter", "gate"]);

/** The rule keys that run in the browser by nature (defaults, option filters, step gates): their Runs control is fixed. */
export const BROWSER_ONLY_KEYS: ReadonlySet<string> = new Set(["defaultValue", "filter", "navigationGating"]);

/** The kinds that store `not(…)` around what the box holds. */
export const NEGATED_KINDS: ReadonlySet<LogicRuleKind> = new Set(["hide", "hide-step"]);

/** The kinds that make a value, not a yes/no: their box is multiline and their "Try one" chips are values. */
export const VALUE_KINDS: ReadonlySet<LogicRuleKind> = new Set(["calculate", "default", "min-rows", "max-rows"]);

/** What "New rule" offers, in order (each kind's words are `logic.kind.<stem>` in the catalog). */
export const NEW_RULE_KINDS: readonly LogicRuleKind[] = [
  "show",
  "hide",
  "require",
  "validate",
  "calculate",
  "default",
  "show-step",
  "route"
];

/**
 * The catalog key stem of each kind's words: `logic.kind.<stem>` is the editor's head and the New
 * rule menu's label, `.hint` the one-line description, `.lead` the words above the box ("Show
 * {field} when", "{field} is"); a kind set elsewhere (a journey page, a PDF layout) has no lead.
 */
export const KIND_KEY_STEMS: Readonly<Partial<Record<LogicRuleKind, string>>> = {
  show: "show",
  hide: "hide",
  require: "require",
  validate: "validate",
  enable: "enable",
  readonly: "readonly",
  calculate: "calculate",
  default: "default",
  "min-rows": "minRows",
  "max-rows": "maxRows",
  filter: "filter",
  gate: "gate",
  "show-step": "showStep",
  "hide-step": "hideStep",
  route: "route",
  "pdf-layout": "pdfLayout"
};
