/**
 * The line under Required while a "Required when" rule is on: the rule in the Logic workspace's own
 * sentence ("Require Email address when Contact me by is Email"), or "Has a rule" where that
 * sentence cannot be had. The sentence is the Logic code's (`formRuleSentence` in
 * `logic/logic-model.ts`), which the builder loads on demand: the caller hands it in once it has
 * landed, and the line says "Has a rule" until then, and for a formula that does not parse or that
 * the Logic code cannot word (its sentence would hold the formula's text, or "a custom condition").
 *
 * Required is the tick OR the rule (`kernelFoldRequired`): the rule adds to the tick and never
 * takes it away. With the tick on, the field is always required and the rule changes nothing, so
 * the line says that as well.
 */
import type { Expression } from "../../core/expressions/expression.js";

/** One piece of the Logic code's sentence, as it words it: what the piece is and its text, spaces included. */
export interface RuleSentenceToken {
  kind: string;
  text: string;
}

export interface RequiredRuleLine {
  /** The rule as the Logic workspace words it; absent, the line says "Has a rule". */
  sentence?: readonly RuleSentenceToken[] | undefined;
  /** Required is ticked as well: always required, the rule counting only with the tick off. */
  ticked: boolean;
}

/**
 * What the line under Required says, or `undefined` when there is no rule to speak of: the rule's
 * formula (`text`, as the Logic tab shows it) is blank. `expression` is that formula parsed, absent
 * when it does not parse; `sentenceOf` is the Logic code's sentence for a parsed rule, absent until
 * that code has loaded.
 */
export function requiredRuleLine(input: {
  text: string;
  ticked: unknown;
  expression: Expression | undefined;
  sentenceOf?: ((expression: Expression) => readonly RuleSentenceToken[]) | undefined;
}): RequiredRuleLine | undefined {
  if (input.text.trim() === "") {
    return undefined;
  }
  const ticked = input.ticked === true;
  const sentence =
    input.expression !== undefined && input.sentenceOf !== undefined ? input.sentenceOf(input.expression) : undefined;
  return worded(sentence) ? { sentence, ticked } : { ticked };
}

/** Whether the Logic code put the rule in words: something to read, and no piece of it left as a formula. */
function worded(sentence: readonly RuleSentenceToken[] | undefined): sentence is readonly RuleSentenceToken[] {
  return (
    sentence !== undefined &&
    sentence.some((token) => token.text.trim() !== "") &&
    !sentence.some((token) => token.kind === "expression")
  );
}
