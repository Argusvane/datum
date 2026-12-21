import { describe, expect, it } from "vitest";

import {
  requiredRuleLine,
  type RuleSentenceToken
} from "../../form-engine/builder/property-editor/required-rule-model.js";
import { formRuleSentence } from "../../form-engine/builder/logic/logic-model.js";
import { ruleExpression } from "../../form-engine/builder/property-editor/rule-source.js";
import type { Expression } from "../../form-engine/core/expressions/expression.js";
import type { ComponentNode } from "../../form-engine/core/schema/types.js";

/**
 * The line under Required while a "Required when" rule is on: the Logic workspace's own sentence
 * for the rule when its code has loaded and can word the rule, else "Has a rule"; and whether the
 * tick is on as well, which makes the field always required whatever the rule says.
 */

const root: ComponentNode = {
  id: "form",
  type: "form",
  configuration: {},
  children: {
    content: [
      {
        id: "contactMethod",
        type: "radio",
        configuration: {
          label: "Contact me by",
          options: [
            { value: "email", label: "Email" },
            { value: "phone", label: "Phone" }
          ]
        }
      },
      { id: "email", type: "text", configuration: { label: "Email address" } },
      { id: "age", type: "number", configuration: { label: "Age" } }
    ]
  }
};

/** The Logic code's sentence for a "Required when" on Email address, as the inspector asks for it. */
const logicSentence =
  (options: Parameters<typeof formRuleSentence>[2] = {}) =>
  (expression: Expression): RuleSentenceToken[] =>
    formRuleSentence(root, { componentId: "email", ruleKey: "requiredWhen", expression }, options);

const read = (sentence: readonly RuleSentenceToken[] | undefined): string | undefined =>
  sentence
    ?.map((token) => token.text)
    .join("")
    .replace(/\s+/g, " ")
    .trim();

describe("the line under Required", () => {
  it("is not there while the rule says nothing", () => {
    for (const text of ["", "   "]) {
      expect(requiredRuleLine({ text, ticked: false, expression: undefined, sentenceOf: logicSentence() })).toBe(
        undefined
      );
    }
  });

  it("is the Logic workspace's sentence for the rule once its code has loaded", () => {
    const text = 'contactMethod = "email"';
    const line = requiredRuleLine({
      text,
      ticked: false,
      expression: ruleExpression(text),
      sentenceOf: logicSentence()
    });
    expect(read(line?.sentence)).toBe("Require Email address when Contact me by is Email");
    expect(line?.ticked).toBe(false);
    // The pieces are the Logic code's own: the field it reads, the option's label, the words between.
    expect(line?.sentence?.map((token) => token.kind)).toEqual(["verb", "field", "word", "field", "word", "value"]);
  });

  it("says it has a rule until the Logic code has loaded", () => {
    const text = 'contactMethod = "email"';
    expect(requiredRuleLine({ text, ticked: false, expression: ruleExpression(text) })).toEqual({ ticked: false });
  });

  it("says it has a rule for a formula that does not parse", () => {
    const text = 'contactMethod = "email" and';
    expect(ruleExpression(text)).toBeUndefined();
    expect(requiredRuleLine({ text, ticked: false, expression: undefined, sentenceOf: logicSentence() })).toEqual({
      ticked: false
    });
  });

  it("says it has a rule where the Logic code cannot word it", () => {
    // A tree the evaluator cannot read: the Logic workspace calls it "a custom condition".
    const unreadable = { kind: "binary", op: "~~", left: { kind: "path", path: "age" } } as unknown as Expression;
    const sentence = logicSentence()(unreadable);
    expect(sentence.some((token) => token.kind === "expression")).toBe(true);
    expect(
      requiredRuleLine({ text: "age ~~", ticked: false, expression: unreadable, sentenceOf: logicSentence() })
    ).toEqual({ ticked: false });
    // A sentence with nothing in it is no sentence either.
    expect(
      requiredRuleLine({
        text: "age > 1",
        ticked: false,
        expression: ruleExpression("age > 1"),
        sentenceOf: () => [{ kind: "word", text: " " }]
      })
    ).toEqual({ ticked: false });
  });

  it("words a condition the catalog has no clause for as the Logic workspace does, in its own words", () => {
    // The Logic list reads such a rule as its formula with the fields named: still the list's sentence.
    const text = "age * 2 > 30";
    const line = requiredRuleLine({
      text,
      ticked: false,
      expression: ruleExpression(text),
      sentenceOf: logicSentence()
    });
    expect(read(line?.sentence)).toBe("Require Email address when Age * 2 > 30");
  });

  it("carries the tick, which makes the field required whatever the rule says", () => {
    const text = "age > 17";
    const ticked = requiredRuleLine({
      text,
      ticked: true,
      expression: ruleExpression(text),
      sentenceOf: logicSentence()
    });
    expect(ticked?.ticked).toBe(true);
    expect(read(ticked?.sentence)).toBe("Require Email address when Age is more than 17");
    expect(requiredRuleLine({ text, ticked: true, expression: ruleExpression(text) })).toEqual({ ticked: true });
    // Only a real tick: a stored "true" is not one, as the runtime reads the flag.
    expect(requiredRuleLine({ text, ticked: "true", expression: undefined })).toEqual({ ticked: false });
  });

  it("uses the builder's words, as the Logic workspace does, in another language", () => {
    const text = "age > 17";
    const line = requiredRuleLine({
      text,
      ticked: false,
      expression: ruleExpression(text),
      sentenceOf: logicSentence({
        locale: "fr",
        catalog: { fr: { "rule.require.when": "Exiger {target} quand {condition}" } }
      })
    });
    expect(read(line?.sentence)).toMatch(/^Exiger Email address quand Age /);
  });
});
