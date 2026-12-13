// Three things held between the browser's runtime and the kernel over forms and fills drawn from a
// seed (`both-sides-generator.ts`), each filled through the runtime's public API and judged from
// the envelope `submit()` built (`both-sides-harness.ts`):
// - agreement: the kernel reports the errors the browser did, and stores what was posted;
// - stable re-judging: the kernel's own values, judged again, come to the same verdict and values;
// - withheld answers do nothing: a forged answer at a key the browser hid and left out changes
//   neither the verdict nor what is stored.
// A failure prints the seed, the case's number, the definition and the steps, shrunk where taking
// a step, a component, a rule or a setting away still fails. What the generated cases found is
// written out by hand at the end, as the rules both sides now hold. A new disagreement goes in a
// `describe("known divergences")` of `it.fails` cases, with the generator kept away from it,
// until both sides come to one rule.
import { describe, expect, it } from "vitest";

import type { ComponentNode, ComponentRules, FormDefinition } from "../../form-engine/core/schema/types.js";
import { generateCase, loopFed, membersOf, pathOf, randomFrom, shrink, type Cell } from "./both-sides-generator.js";
import {
  browser,
  flattened,
  isUnsettled,
  posted,
  runtimeFor,
  server,
  type Answer,
  type BrowserSide,
  type Step
} from "../both-sides-harness.js";
import { reportSeedOnFailure, runsOf, seeded, seedFor } from "../fuzz-seed.js";

reportSeedOnFailure(import.meta.url);

const SEED = seedFor(20261207);
const CASES = runsOf(300);

/** JSON with every object's keys sorted: two values are the same answers when their texts match. */
function stable(value: unknown): string {
  return JSON.stringify(value, (_key, inner: unknown) =>
    typeof inner === "object" && inner !== null && !Array.isArray(inner)
      ? Object.fromEntries(Object.entries(inner).sort(([a], [b]) => a.localeCompare(b)))
      : inner
  );
}

const same = (a: unknown, b: unknown): boolean => stable(a) === stable(b);

const isEmptyRow = (row: unknown): boolean => typeof row === "object" && row !== null && Object.keys(row).length === 0;

const UNSETTLED = ":fold.unsettled:";

/** An error's code, from its `componentId:code:path`. */
const codeOf = (error: string): string => error.split(":")[1] ?? "";

/** What the invariants read of one filled form, kept without the runtime that made it. */
interface Filled {
  errors: string[];
  envelope: Record<string, unknown>;
  /** Every answer the browser holds, the hidden ones included. */
  held: Record<string, unknown>;
  forgeries: Forgery[];
}

function filledOf(definition: FormDefinition, side: BrowserSide): Filled {
  return {
    errors: side.errors,
    envelope: side.envelope,
    held: side.runtime.formValues(),
    forgeries: forgeries(definition, side).slice(0, FORGERIES)
  };
}

/** What an invariant found wrong with one form and fill, or undefined when it holds. */
type Check = (definition: FormDefinition, steps: readonly Step[], filled?: Filled) => Promise<string | undefined>;

const fillOf = async (
  definition: FormDefinition,
  steps: readonly Step[],
  filled: Filled | undefined
): Promise<Filled> => filled ?? filledOf(definition, await browser(definition, steps));

const agreement: Check = async (definition, steps, given) => {
  const filled = await fillOf(definition, steps, given);
  if (filled.errors.includes(UNSETTLED)) {
    // Rules that hide each other's answers in turn: the browser has no one view to post, and the
    // envelope it would build carries neither answer, so the kernel is asked about the answers
    // the browser holds instead, and must find them unsettled too.
    const held = server(definition, filled.held);
    return held.errors.includes(UNSETTLED)
      ? undefined
      : `the browser's fold does not settle over ${stable(filled.held)}, the kernel's does: ${JSON.stringify(held.errors)}`;
  }
  const judged = server(definition, filled.envelope);
  // The option check is the kernel's alone: a page makes it by running the kernel in its sandbox
  // (`wasmValidationHost`), so the runtime's `validate()` passes a choice answer that is no option.
  const shared = judged.errors.filter((error) => codeOf(error) !== "option.notAllowed");
  if (!same(shared, filled.errors)) {
    return `the browser reports ${JSON.stringify(filled.errors)}, the kernel ${JSON.stringify(shared)} over ${stable(filled.envelope)}`;
  }
  if (!same(judged.values, flattened(filled.envelope))) {
    return `the browser posted ${stable(flattened(filled.envelope))}, the kernel ${judged.blocked ? "judged" : "stores"} ${stable(judged.values)}`;
  }
  return undefined;
};

const stableRejudging: Check = async (definition, steps, given) => {
  const filled = await fillOf(definition, steps, given);
  const judged = server(definition, filled.envelope);
  const emptyRows = Object.values(filled.envelope).some((rows) => Array.isArray(rows) && rows.some(isEmptyRow));
  // A blocked run stores nothing, and its judged values have no key for a row posted as `{}`:
  // judged again they are one row short, which a required cell in that row then is not asked for.
  if (judged.blocked && emptyRows) {
    return undefined;
  }
  const again = server(definition, judged.values);
  const againErrors = again.errors;
  if (!same(againErrors, judged.errors)) {
    return `the kernel reports ${JSON.stringify(judged.errors)} over the envelope ${stable(filled.envelope)}, and ${JSON.stringify(againErrors)} over its own values ${stable(judged.values)}`;
  }
  if (!same(again.values, judged.values)) {
    return `the kernel's values ${stable(judged.values)} judged again come to ${stable(again.values)}`;
  }
  return undefined;
};

/** An answer of the right shape for the field, long enough to trip a text limit if it is read. */
function forgedAnswer(cell: Cell): Answer {
  if (cell.type === "checkbox") {
    return true;
  }
  if (cell.type === "number") {
    return 7;
  }
  return cell.type === "text" ? "forged answer" : (cell.options[0] ?? "forged");
}

interface Forgery {
  /** The forged answer's key as a server stores it (`items[0].note`). */
  key: string;
  value: Answer;
  envelope: Record<string, unknown>;
}

/**
 * One forged envelope per key the browser left out because every field holding it is hidden and
 * its hidden answer is not sent: a field of the form, a cell in a row the envelope carries, or
 * the first row of a hidden section.
 */
function forgeries(definition: FormDefinition, side: BrowserSide): Forgery[] {
  const out: Forgery[] = [];
  // A fold that did not settle left no one view: what the browser hid in the view it stopped on
  // is not what the envelope's answers hide, so there is nothing to forge against.
  if (side.errors.includes(UNSETTLED)) {
    return out;
  }
  const answers = flattened(side.envelope);
  const members = membersOf(definition);
  const looping = loopFed(members);
  const leftOut = (state: ReturnType<BrowserSide["runtime"]["effectiveState"]>): boolean =>
    state !== undefined && !state.visible && (!state.submitValue || state.clearValue);
  for (const member of members) {
    const { cell, within } = member;
    const sharing = members.filter((other) => other.within === within && other.cell.key === cell.key);
    if (sharing[0] !== member || sharing.some((other) => looping.has(other))) {
      continue;
    }
    const value = forgedAnswer(cell);
    if (within === undefined) {
      if (!(cell.key in answers) && sharing.every((other) => leftOut(side.runtime.effectiveState(other.node.id)))) {
        out.push({ key: cell.key, value, envelope: { ...side.envelope, [cell.key]: value } });
      }
      continue;
    }
    const path = pathOf(within);
    const section = side.runtime.effectiveState(within.id);
    if (section !== undefined && !section.visible) {
      // A hidden section's own behaviour speaks for its rows: left out, a forged row is too;
      // kept, its cells are sent whatever each one's own behaviour says.
      if (leftOut(section) && !(path in side.envelope) && members.find((other) => other.within === within) === member) {
        out.push({
          key: `${path}[0].${cell.key}`,
          value,
          envelope: { ...side.envelope, [path]: [{ [cell.key]: value }] }
        });
      }
      continue;
    }
    const rows = side.envelope[path];
    if (!Array.isArray(rows)) {
      continue;
    }
    // An answer forged into a row posted as `{}` makes an entry of the row, whose calculations
    // are then worked out, and a rule reading one may show the very field forged: a loop that
    // settles either way, like the ones `loopFed` names. Such a row is forged into only where no
    // cell of it is calculated.
    const calculates = members.some((other) => other.within === within && other.node.rules?.value !== undefined);
    rows.forEach((row: Record<string, unknown>, index) => {
      const key = `${path}[${index}].${cell.key}`;
      if (
        !(calculates && isEmptyRow(row)) &&
        !(key in answers) &&
        sharing.every((other) =>
          leftOut(
            side.runtime.rowState(`${path}[${index}]`, other.node.id) ?? side.runtime.effectiveState(other.node.id)
          )
        )
      ) {
        const forged = rows.map((each: Record<string, unknown>, at) =>
          at === index ? { ...row, [cell.key]: value } : each
        );
        out.push({ key, value, envelope: { ...side.envelope, [path]: forged } });
      }
    });
  }
  return out;
}

/** The most forged envelopes judged for one case. */
const FORGERIES = 6;

const withheldInert: Check = async (definition, steps, given) => {
  const filled = await fillOf(definition, steps, given);
  const judged = server(definition, filled.envelope);
  for (const forgery of filled.forgeries) {
    const forged = server(definition, forgery.envelope);
    // A forged answer that would pick which way a loop settles is refused outright: the kernel
    // holds the answers less the withheld ones to the same view, and says so where they differ.
    if (forged.errors.includes(UNSETTLED) && !judged.errors.includes(UNSETTLED)) {
      continue;
    }
    const where = `a forged ${forgery.key} = ${JSON.stringify(forgery.value)}, which the browser hid and left out of ${stable(filled.envelope)},`;
    if (!same(forged.errors, judged.errors)) {
      return `${where} moves the kernel's errors from ${JSON.stringify(judged.errors)} to ${JSON.stringify(forged.errors)}`;
    }
    if (!same(forged.values, judged.values)) {
      return `${where} moves the kernel's values from ${stable(judged.values)} to ${stable(forged.values)}`;
    }
    if (!forged.withheld.includes(forgery.key)) {
      return `${where} is not among the keys the kernel says it withheld (${JSON.stringify(forged.withheld)})`;
    }
  }
  return undefined;
};

interface Drawn {
  index: number;
  definition: FormDefinition;
  steps: Step[];
  filled: Filled;
}

interface Refused {
  index: number;
  definition: FormDefinition;
  steps: Step[];
  /** The answers the browser held when its calculations would not settle; none when it would not open the form. */
  held: Record<string, unknown>;
}

const replay = (index: number, definition: FormDefinition, steps: readonly Step[]): string =>
  `case ${index} (seed ${SEED}):\n  definition: ${JSON.stringify(definition)}\n  steps: ${JSON.stringify(steps)}`;

/**
 * Case `index`: the first form drawn for it that the browser opens and fills, posted. Each case
 * has its own generator, so one case is drawn again from its number alone. A form the browser
 * gives up on (calculations that do not settle) goes to `refused` and another is drawn.
 */
async function draw(index: number, refused: Refused[]): Promise<Drawn> {
  for (let attempt = 0; ; attempt += 1) {
    const { definition, steps } = generateCase(randomFrom((SEED + index * 7919 + attempt * 104729) >>> 0));
    let held: Record<string, unknown> = {};
    try {
      const runtime = runtimeFor(definition);
      try {
        return { index, definition, steps, filled: filledOf(definition, await posted(runtime, steps)) };
      } finally {
        held = runtime.formValues();
      }
    } catch (error) {
      if (!isUnsettled(error)) {
        throw new Error(`${String(error)}\n${replay(index, definition, steps)}`, { cause: error });
      }
      refused.push({ index, definition, steps, held });
    }
  }
}

let drawing: Promise<{ cases: Drawn[]; refused: Refused[] }> | undefined;

/** Every case of the run, drawn and filled once for all the invariants. */
function drawn(): Promise<{ cases: Drawn[]; refused: Refused[] }> {
  drawing ??= (async () => {
    const cases: Drawn[] = [];
    const refused: Refused[] = [];
    for (let index = 0; index < CASES; index += 1) {
      cases.push(await draw(index, refused));
    }
    return { cases, refused };
  })();
  return drawing;
}

/** Holds `check` over every case; a failure names the cases that fail and prints the first, shrunk and as drawn. */
async function holds(check: Check): Promise<void> {
  const { cases } = await drawn();
  const failed: Array<{ at: Drawn; found: string }> = [];
  for (const at of cases) {
    const found = await check(at.definition, at.steps, at.filled);
    if (found !== undefined) {
      failed.push({ at, found });
    }
  }
  const first = failed[0];
  if (first === undefined) {
    return;
  }
  const small = await shrink(check, first.at.definition, first.at.steps);
  expect.fail(
    [
      `${failed.length} of ${cases.length} cases fail: ${failed.map(({ at }) => at.index).join(", ")}`,
      `shrunk, ${(await check(small.definition, small.steps)) ?? first.found}`,
      replay(first.at.index, small.definition, small.steps),
      `as drawn, ${first.found}`,
      replay(first.at.index, first.at.definition, first.at.steps)
    ].join("\n")
  );
}

describe("the browser and the kernel over generated forms and fills", () => {
  it(seeded(`are given ${CASES} forms the browser opens, and the kernel refuses the ones it gives up on`), async () => {
    const { cases, refused } = await drawn();
    expect(cases).toHaveLength(CASES);
    // A form the browser gives up on is drawn again: nearly all refused would mean few kinds of
    // form are left, and too few fills accepted or forged would mean the invariants hold of little.
    expect(refused.length).toBeLessThan(CASES / 4);
    const accepted = cases.filter(({ definition, filled }) => !server(definition, filled.envelope).blocked);
    expect(accepted.length).toBeGreaterThan(CASES / 5);
    expect(cases.filter(({ filled }) => filled.forgeries.length > 0).length).toBeGreaterThan(CASES / 5);
    for (const { index, definition, steps, held } of refused) {
      const judged = server(definition, held);
      expect(judged.errors, replay(index, definition, steps)).toContain(":formula.invalid:");
    }
  });

  it(seeded("agree on the errors of an honest fill, and the kernel stores what the browser posted"), async () => {
    await holds(agreement);
  });

  it(seeded("come to the same verdict and values when the kernel's own values are judged again"), async () => {
    await holds(stableRejudging);
  });

  it(seeded("are not moved by a forged answer at a key the browser hid and left out"), async () => {
    await holds(withheldInert);
  });
});

const formOf = (...content: ComponentNode[]): FormDefinition => ({
  id: "f",
  version: "1",
  schemaVersion: "1",
  root: { id: "root", type: "form", configuration: {}, children: { content } }
});
const field = (
  id: string,
  type: string,
  configuration: Record<string, unknown> = {},
  rules?: ComponentRules
): ComponentNode => ({ id, type, configuration: { label: id, ...configuration }, ...(rules ? { rules } : {}) });
const grid = (
  configuration: Record<string, unknown>,
  content: ComponentNode[],
  rules?: ComponentRules
): ComponentNode => ({
  id: "lines",
  type: "dataGrid",
  configuration: { label: "Lines", ...configuration },
  ...(rules ? { rules } : {}),
  collection: { collectionPath: "lines" },
  children: { content }
});
const section = (content: ComponentNode[], rules?: ComponentRules): ComponentNode => ({
  id: "items",
  type: "repeatingSection",
  configuration: { label: "Items" },
  ...(rules ? { rules } : {}),
  collection: { itemFields: content.map((cell) => cell.id) },
  children: { content }
});
/** A field no rule can show: the browser holds an answer written to it and never sends it. */
const secret = field("secret", "checkbox", { hidden: true });
/** Both settings a hidden field needs for an answer to be required of it. */
const ASKED_WHILE_HIDDEN = { hiddenRequiredBehavior: "required", hiddenValidationBehavior: "validate" };

// Each of these the generated cases turned up as a disagreement, and the generator was kept away
// from it until both sides came to one rule. The form is the smallest that showed it; the comment
// states the rule.
describe("what the generated cases found, and both sides now hold", () => {
  // An error at a row's key is judged by the state, in that row, of the component that raised
  // it: a text box sharing a choice's key is held to its own checks while it shows, in a row as
  // at the top of a form.
  it("a text box sharing a choice's key in a row is held to its own checks while it shows", async () => {
    const definition = formOf(
      grid({}, [
        field("allow", "checkbox"),
        field("pick", "radio", { options: [{ value: "red", label: "Red" }] }),
        field("other", "text", { dataKey: "pick", maxLength: 4 }, { visibleWhen: "row.allow = true" })
      ])
    );
    const side = await browser(definition, [
      { do: "set", path: "lines[0].allow", value: true },
      { do: "set", path: "lines[0].pick", value: "something" }
    ]);
    expect(side.errors).toEqual(["other:maxLength:lines[0].pick"]);
    expect(server(definition, side.envelope).errors).toEqual(side.errors);
  });

  // A hidden answer left out of the submission is held to no limit, though its field asks to be
  // validated while hidden: a server is never sent it, so the browser does not judge it either.
  it("a hidden answer left out of the submission is held to no limit", async () => {
    const definition = formOf(
      field("more", "checkbox"),
      field(
        "detail",
        "text",
        { maxLength: 8, hiddenValueBehavior: "exclude-from-submission", hiddenValidationBehavior: "validate" },
        { visibleWhen: "more = true" }
      )
    );
    const side = await browser(definition, [{ do: "set", path: "detail", value: "two words" }]);
    expect(side.envelope).toEqual({});
    expect([side.errors, server(definition, side.envelope).errors]).toEqual([[], []]);
  });

  // The same of a cell in a grid that is hidden: no row of it is posted, and no answer in one is
  // held to a limit.
  it("an answer in a row of a hidden grid is held to no limit", async () => {
    const definition = formOf(
      field("show", "checkbox"),
      grid({}, [field("code", "text", { maxLength: 2, hiddenValidationBehavior: "validate" })], { visibleWhen: "show" })
    );
    const side = await browser(definition, [{ do: "set", path: "lines[0].code", value: "long" }]);
    expect(side.envelope).toEqual({});
    expect([side.errors, server(definition, side.envelope).errors]).toEqual([[], []]);
  });

  // A grid over its `maxRows` is refused for that (`rows.max`), and no row past the cap is read:
  // an answer there raises no error of its own.
  it("no row past a grid's maxRows is checked", async () => {
    const definition = formOf(grid({ maxRows: 1 }, [field("qty", "number", { max: 10 })]));
    const side = await browser(definition, [{ do: "set", path: "lines[1].qty", value: 100 }]);
    expect(side.errors).toEqual(["lines:rows.max:lines"]);
    expect(server(definition, side.envelope).errors).toEqual(side.errors);
  });

  // A delivered row whose every answer is withheld is an empty row, as the browser posts it
  // (`{}`): its required cells are asked for.
  it("a row whose only answer is withheld is asked for its required cells", () => {
    const definition = formOf(grid({}, [secret, field("name", "text", { required: true })]));
    expect(server(definition, { lines: [{ secret: true }] }).errors).toEqual(["name:required:lines[0].name"]);
    expect(server(definition, { lines: [{}] }).errors).toEqual(["name:required:lines[0].name"]);
  });

  // A grid's `minRows` counts the rows that hold an answer: a row left empty, or left with
  // nothing once its hidden answer is withheld, is not one, and is not stored either.
  it("a row whose only answer is withheld, like an empty one, does not count toward rows.min", () => {
    const definition = formOf(grid({ minRows: 1 }, [secret, field("name", "text")]));
    expect(server(definition, { lines: [{ secret: true }] }).errors).toEqual(["lines:rows.min:lines"]);
    expect(server(definition, { lines: [{}] }).errors).toEqual(["lines:rows.min:lines"]);
    expect(server(definition, { lines: [{ name: "a" }] }).errors).toEqual([]);
  });

  // `rowIndex()` and `rowCount()` count the entries that hold a submitted answer, in a
  // calculation as in a rule: a row whose every answer is hidden is not counted, so the result
  // the browser posts is the one the kernel works out.
  it("rowCount() in a calculation leaves out a row whose every answer is hidden", async () => {
    const definition = formOf(
      field("brief", "checkbox"),
      section([
        field("note", "text", {}, { visibleWhen: "not(brief)" }),
        field("qty", "number"),
        field("of", "number", {}, { value: "if row.qty != null then rowCount()" })
      ])
    );
    const side = await browser(definition, [
      { do: "set", path: "items[0].note", value: "left before brief" },
      { do: "set", path: "items[1].qty", value: 5 },
      { do: "set", path: "brief", value: true }
    ]);
    expect(side.envelope).toEqual({ brief: true, items: [{}, { qty: 5, of: 1 }] });
    expect(server(definition, side.envelope).values).toEqual(flattened(side.envelope));
  });

  // A cell's calculation that reads a calculated cell of its own row, itself included, is a
  // calculation cycle like one among a form's fields: the browser will not open the form, and the
  // kernel refuses whatever it is sent (`formula.invalid`), the cell hidden or not.
  it("a calculation cycle in a row is refused when the form is opened", () => {
    const definition = formOf(grid({}, [field("n", "number", { hidden: true }, { value: "row.n + 1" })]));
    expect(() => runtimeFor(definition)).toThrow(/cycle/);
    expect(server(definition, { lines: [{ n: 1 }] }).errors).toEqual([":formula.invalid:"]);
    expect(server(definition, {}).errors).toEqual([":formula.invalid:"]);
  });

  // The cycle is the form's, not a row's: the kernel's answer is the same with no row sent as
  // with a forged row in a section that is hidden.
  it("a calculation cycle in a hidden section is refused with or without a row", () => {
    const definition = formOf(
      field("show", "checkbox"),
      section([field("qty", "number"), field("flip", "checkbox", {}, { value: "not(row.flip)" })], {
        visibleWhen: "show"
      })
    );
    expect(() => runtimeFor(definition)).toThrow(/cycle/);
    expect(server(definition, { items: [{ qty: 7 }] }).errors).toEqual([":formula.invalid:"]);
    expect(server(definition, {}).errors).toEqual([":formula.invalid:"]);
  });

  // A total and a cell of the column it totals that read each other are a calculation cycle too:
  // the read of the section is followed to the column it names. The browser will not open the
  // form, and the kernel refuses whatever it is sent, the grid hidden and its rows withheld or not.
  it("a calculation loop between a total and its rows is refused by both", () => {
    const definition = formOf(
      field("show", "checkbox"),
      field("total", "number", {}, { value: 'sum(pluck(lines, "n"))' }),
      grid({}, [field("qty", "number"), field("n", "number", {}, { value: "total + 1" })], { visibleWhen: "show" })
    );
    expect(() => runtimeFor(definition)).toThrow(/cycle/);
    expect(server(definition, { lines: [{ qty: 1 }] }).errors).toEqual([":formula.invalid:"]);
    expect(server(definition, { show: true, lines: [{ qty: 1, n: 1 }] }).errors).toEqual([":formula.invalid:"]);
    expect(server(definition, {}).errors).toEqual([":formula.invalid:"]);
  });

  // Only the column the total names is followed: a cell of another column that reads the total
  // back (a line's share of it) settles once the total does, so the form opens and is accepted.
  it("a line's share of a total over another column is no calculation loop", async () => {
    const definition = formOf(
      field("total", "number", {}, { value: 'sum(pluck(lines, "amount"))' }),
      grid({}, [field("amount", "number"), field("share", "number", {}, { value: "row.amount / total" })])
    );
    const side = await browser(definition, [
      { do: "addRow", at: "lines" },
      { do: "set", path: "lines[0].amount", value: 1 },
      { do: "addRow", at: "lines" },
      { do: "set", path: "lines[1].amount", value: 3 }
    ]);
    expect(side.errors).toEqual([]);
    const values = side.runtime.formValues();
    expect(values).toMatchObject({ total: 4, "lines[0].share": 0.25, "lines[1].share": 0.75 });
    const judged = server(definition, values);
    expect(judged.errors).toEqual([]);
    expect(judged.blocked).toBe(false);
  });

  // A section shown while a count of its own rows is nought never settles, over a calculated
  // answer in it as over a plain one: both say so (`fold.unsettled`), the kernel of the answers
  // the browser holds.
  it("a fold that does not settle through a calculation is reported by both", async () => {
    const definition = formOf(
      field("rows", "number", {}, { value: "count(items)" }),
      section([field("tick", "checkbox", {}, { value: "true" })], { visibleWhen: "rows = 0" })
    );
    const side = await browser(definition, [
      { do: "addRow", at: "items" },
      { do: "set", path: "items[0].tick", value: true }
    ]);
    expect(side.errors).toEqual([UNSETTLED]);
    expect(server(definition, side.runtime.formValues()).errors).toEqual([UNSETTLED]);
  });

  // A row whose only sent answer would be a calculation's, worked out over a hidden cell: once
  // the cell is withheld the calculation comes to nothing, which is no answer withheld, and both
  // settle on the row as an empty one.
  it("a row whose calculation read a hidden answer settles in the browser as in the kernel", async () => {
    const definition = formOf(
      grid({}, [field("base", "number", { hidden: true }), field("twice", "number", {}, { value: "row.base * 2" })])
    );
    const side = await browser(definition, [{ do: "set", path: "lines[0].base", value: 3 }]);
    expect(side.errors).toEqual(server(definition, side.runtime.formValues()).errors);
  });

  // A hidden field that asks to be required while hidden and leaves its answer out of the
  // submission: both read what is sent, so the answer the browser holds does not satisfy it.
  it("an answer required while hidden but left out of the submission is judged alike", async () => {
    const definition = formOf(
      field("skip", "checkbox"),
      field(
        "amount",
        "number",
        { required: true, hiddenValueBehavior: "exclude-from-submission", ...ASKED_WHILE_HIDDEN },
        { visibleWhen: "not(skip)" }
      )
    );
    const side = await browser(definition, [
      { do: "set", path: "amount", value: 1 },
      { do: "set", path: "skip", value: true }
    ]);
    expect(side.errors).toEqual(server(definition, side.envelope).errors);
  });

  // A cell told to keep its hidden answer, in a grid that is hidden and posts no row: the answer
  // is not sent, and neither side holds it to a limit.
  it("an answer kept by its cell in a row of a hidden grid is held to no limit", async () => {
    const definition = formOf(
      field("show", "checkbox"),
      grid({}, [field("code", "text", { maxLength: 2, hiddenValueBehavior: "retain" })], { visibleWhen: "show" })
    );
    const side = await browser(definition, [{ do: "set", path: "lines[0].code", value: "long" }]);
    expect(side.errors).toEqual(server(definition, side.envelope).errors);
  });

  // In a grid that is hidden and posts no row, no cell is asked for, by either side.
  it("a cell required while hidden in a grid that is hidden is judged alike", async () => {
    const definition = formOf(
      field("skip", "checkbox"),
      grid({}, [field("code", "text", { required: true, ...ASKED_WHILE_HIDDEN })], { visibleWhen: "not(skip)" })
    );
    const side = await browser(definition, [{ do: "set", path: "skip", value: true }]);
    expect(side.errors).toEqual(server(definition, side.envelope).errors);
  });

  // A forged row in a hidden grid is no row: with or without it, nothing is asked of its cells.
  it("a forged row in a hidden grid is asked for nothing", () => {
    const definition = formOf(
      field("skip", "checkbox"),
      grid({}, [field("code", "text", { required: true, ...ASKED_WHILE_HIDDEN })], { visibleWhen: "not(skip)" })
    );
    expect(server(definition, { skip: true, lines: [{ code: "forged" }] }).errors).toEqual(
      server(definition, { skip: true }).errors
    );
  });

  // A grid's `rows.min` counts the rows that hold an answer, which are the rows that are stored:
  // what is accepted is accepted again from its stored values, an empty row beside it or not.
  it("a grid accepted with an empty row is accepted again from its stored values", async () => {
    const definition = formOf(grid({ minRows: 1 }, [field("note", "text")]));
    const side = await browser(definition, [
      { do: "set", path: "lines[0].note", value: "a" },
      { do: "addRow", at: "lines" }
    ]);
    const stored = server(definition, side.envelope);
    expect([side.errors, stored.errors, server(definition, stored.values).errors]).toEqual([[], [], []]);
    const none = await browser(definition, []);
    expect(none.errors).toEqual(["lines:rows.min:lines"]);
    expect(server(definition, none.envelope).errors).toEqual(["lines:rows.min:lines"]);
  });

  // A row left with no answer once its hidden one is withheld is no entry: nothing is worked out
  // for it, as over the `{}` a browser posts.
  it("a withheld answer does not set a row's calculation running", () => {
    const definition = formOf(grid({}, [secret, field("seven", "number", {}, { value: "7" })]));
    expect(server(definition, { lines: [{ secret: true }] }).values).toEqual(
      server(definition, { lines: [{}] }).values
    );
  });

  // A rule inside a loop (`rowCount()` turns on the very answer the rule shows) reads a hidden
  // answer on the fold's first pass, and the loop holds the view that pass came to: the hidden
  // answer picked it. The kernel folds the answers less the withheld ones too, and refuses a
  // submission whose withheld answers change what the rest comes to.
  it("a withheld answer that picks which way a row-count loop settles is refused", () => {
    const definition = formOf(
      section([
        secret,
        field(
          "colour",
          "select",
          { options: [{ value: "red", label: "Red" }] },
          { visibleWhen: "rowCount() >= 1 and not(row.secret)" }
        )
      ])
    );
    expect(server(definition, { items: [{ secret: true, colour: "red" }] }).errors).toEqual([UNSETTLED]);
    expect(server(definition, { items: [{ colour: "red" }] }).errors).toEqual([]);
  });
});
