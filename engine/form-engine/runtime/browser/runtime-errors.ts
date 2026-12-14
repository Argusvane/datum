/**
 * The errors `FormRuntime` throws to its caller: a definition it refuses, a read it cannot make,
 * a submit asked while another runs, and an answer of the wrong shape.
 */
import type { FormulaProblem } from "../../core/expressions/formula-types.js";

/**
 * The definition the runtime refuses under `formulaErrors: "fail"`: a rule whose formula does
 * not parse, or a scope a rule may not take. `problems` lists each, in document order, as the
 * compile step found them (`kernelCompileDefinition`).
 */
export class FormulaError extends Error {
  public readonly formId: string;
  public readonly problems: FormulaProblem[];

  constructor(formId: string, problems: FormulaProblem[]) {
    super(
      `Form "${formId}" has ${problems.length} formula problem${problems.length === 1 ? "" : "s"}: ` +
        problems.map((problem) => `${problem.where}: ${problem.message}`).join("; ")
    );
    this.name = "FormulaError";
    this.formId = formId;
    this.problems = problems;
  }
}

/**
 * The definition the runtime refuses, under every formula policy, because a calculation
 * (`rules.value`) or a default (`rules.defaultValue`) reads a data key no component owns
 * (`kernelUnownedRuleReads`): a host's extra or a `setValue` of an unknown key would be carried
 * into a stored answer here, while the validation program, which reads only the keys the schema
 * defines, refuses every submission to the form (`rule.readsUnownedKey`). `problems` lists each
 * rule, in document order, as `{ code, where, path, message }`, `where` being `rules:<id>:<key>`
 * and `path` the first read no component owns.
 */
export class UnownedReadError extends Error {
  public readonly code = "rule.readsUnownedKey";
  public readonly formId: string;
  public readonly problems: Array<{ code: string; where: string; path: string; message: string }>;

  constructor(formId: string, reads: ReadonlyArray<{ componentId: string; key: string; path: string }>) {
    const problems = reads.map((read) => ({
      code: "rule.readsUnownedKey",
      where: `rules:${read.componentId}:${read.key}`,
      path: read.path,
      message: `reads "${read.path}", a value no component of the form stores; read it from the host context (host.) or give it a component.`
    }));
    super(
      `Form "${formId}" has ${problems.length} calculation${problems.length === 1 ? "" : "s"} reading a value no component stores: ` +
        problems.map((problem) => `${problem.where} ${problem.message}`).join("; ")
    );
    this.name = "UnownedReadError";
    this.formId = formId;
    this.problems = problems;
  }
}

/**
 * A submit refused because another one, asking for something else, is still in flight: the
 * runtime runs one submission at a time, and only an identical call may join it.
 */
export class SubmitBusyError extends Error {
  public readonly code = "submission.busy";
  public readonly formId: string;
  /** The mode of the submission in flight. */
  public readonly modeId: string;

  constructor(formId: string, modeId: string) {
    super(`Form "${formId}" is already submitting ("${modeId}"); wait for it to finish before submitting again.`);
    this.name = "SubmitBusyError";
    this.formId = formId;
    this.modeId = modeId;
  }
}

/**
 * An answer refused as it is written: a value that is not a scalar (an object, a list, a
 * function) for a field whose control holds one value (`SCALAR_ANSWER_TYPES`: a text box, a text
 * area, a number or date control, a select, a radio group, a lone checkbox), in a row of a
 * collection too. Such a value is no answer a person could give, and the renderer could not draw
 * it. `setValue` throws it, `setValues` lists it among its failures, `addRow` and `addRows`
 * throw it for a new row's cell, and `hydrateFromDraft` leaves such an answer out and reports
 * it, restoring the rest.
 */
export class NonScalarAnswerError extends Error {
  public readonly code = "value.notScalar";
  public readonly formId: string;
  /** The value path written. */
  public readonly path: string;
  public readonly componentId: string;
  public readonly componentType: string;

  constructor(formId: string, path: string, componentId: string, componentType: string) {
    super(
      `Form "${formId}": "${path}" holds one value (a ${componentType} field); an object, a list or a function cannot be its answer.`
    );
    this.name = "NonScalarAnswerError";
    this.formId = formId;
    this.path = path;
    this.componentId = componentId;
    this.componentType = componentType;
  }
}

/**
 * An answer from a draft or a host's prefill (`hydrateFromDraft`, `setValues`) whose shape the
 * field's kind refuses: a number field given text (`"12"`), a date that is no real
 * `YYYY-MM-DD`, a text given a number, a lone checkbox given anything but a boolean (after
 * `"true"` / `"false"` are read as the booleans), a file field given something that is no
 * attachment or an attachment carried by another storage than the field's. Such an answer is
 * never converted: it is left out and reported, so a field the person may not see (hidden with
 * its answer retained) never holds an answer validation refuses with nothing on screen to fix it.
 * `kind` is the code validation would raise (`number`, `date`, `text`, `checkbox`, `file`,
 * `file.storage`, and `option.notAllowed` for a choice's answer of a shape no choice takes).
 */
export class WrongShapeAnswerError extends Error {
  public readonly code = "value.wrongShape";
  public readonly formId: string;
  /** The value path written. */
  public readonly path: string;
  public readonly componentId: string;
  public readonly componentType: string;
  /** The validation code the answer would raise. */
  public readonly kind: string;

  constructor(formId: string, path: string, componentId: string, componentType: string, kind: string) {
    super(
      `Form "${formId}": "${path}" (a ${componentType} field) cannot hold this answer: it is the wrong shape (${kind}).`
    );
    this.name = "WrongShapeAnswerError";
    this.formId = formId;
    this.path = path;
    this.componentId = componentId;
    this.componentType = componentType;
    this.kind = kind;
  }
}
