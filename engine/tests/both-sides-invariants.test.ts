// Three things held between the browser's runtime and the kernel over forms and fills drawn from a
// seed (`both-sides-generator.ts`), each filled through the runtime's public API and judged from
// the envelope `submit()` built (`both-sides-harness.ts`):
// - agreement: the kernel reports the errors the browser did, and stores what was posted;
// - stable re-judging: the kernel's own values, judged again, come to the same verdict and values;
// - withheld answers do nothing: a forged answer at a key the browser hid and left out changes
//   neither the verdict nor what is stored.
// A failure prints the seed, the case's number, the definition and the steps, shrunk where taking
// a step, a component, a rule or a setting away still fails. What the generated cases found and
// are now kept away from is written out by hand under "known divergences" at the end.
import { describe, expect, it } from "vitest";

import type { ComponentNode, ComponentRules, FormDefinition } from "../form-engine/core/schema/types.js";
import {
  calculationLoops,
  generateCase,
  loopFed,
  membersOf,
  pathOf,
  randomFrom,
  shrink,
  type Cell
} from "./both-sides-generator.js";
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
} from "./both-sides-harness.js";
import { reportSeedOnFailure, runsOf, seeded, seedFor } from "./fuzz-seed.js";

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
  // Stored values have no key for an empty row either, so a grid accepted with one is under its
  // `rows.min` when judged again (see "known divergences"): that one error is left out here.
  const againErrors = emptyRows ? again.errors.filter((error) => codeOf(error) !== "rows.min") : again.errors;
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
  const answers = flattened(side.envelope);
  const members = membersOf(definition);
  if (calculationLoops(members)) {
    return out;
  }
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
    rows.forEach((row: Record<string, unknown>, index) => {
      const key = `${path}[${index}].${cell.key}`;
      // Only a row that holds a posted answer: a forged answer in a row posted as `{}` makes an
      // entry of it, which `rowIndex()` and `rowCount()` rightly read, and a withheld one there
      // moves what the kernel asks of the row (see "known divergences").
      if (
        !isEmptyRow(row) &&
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
      // Unless the kernel withheld an answer the browser held: the browser works its calculations
      // out over hidden answers before its fold hides them, so a loop through one runs away there
      // and never runs in the kernel (see "known divergences").
      if (judged.withheld.length === 0) {
        expect(judged.errors, replay(index, definition, steps)).toContain(":formula.invalid:");
      }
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

// What the generated cases found, each written out by hand as what should hold and does not yet:
// `it.fails` passes while the two sides differ and fails once they agree, which is when to delete
// the case and the narrowing that names it in the generator or in the checks above.
describe("known divergences", () => {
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
  const secret = field("secret", "checkbox", { hidden: true });

  // The browser applies the text box's own checks to the shared key only at the top of a form;
  // the kernel applies them in a row too (`other:maxLength:lines[0].pick`).
  it.fails("a text box sharing a choice's key in a row is held to its own checks by both", async () => {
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
    expect(side.errors).toEqual(server(definition, side.envelope).errors);
  });

  // The browser checks a hidden answer it is told to validate even where it leaves that answer
  // out of the envelope; the kernel, sent nothing, has nothing to check and accepts.
  it.fails("an answer validated while hidden but left out of the submission is judged alike", async () => {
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
    expect(side.errors).toEqual(server(definition, side.envelope).errors);
  });

  // The same in a hidden grid: the browser checks the cell in rows it does not post; the kernel
  // is sent no row.
  it.fails("a cell validated while hidden in a grid that is hidden is judged alike", async () => {
    const definition = formOf(
      field("show", "checkbox"),
      grid({}, [field("code", "text", { maxLength: 2, hiddenValidationBehavior: "validate" })], { visibleWhen: "show" })
    );
    const side = await browser(definition, [{ do: "set", path: "lines[0].code", value: "long" }]);
    expect(side.errors).toEqual(server(definition, side.envelope).errors);
  });

  // Past a grid's `maxRows` both refuse (`rows.max`), but the browser also lists the errors of
  // the rows past the cap and the kernel reads no row past it.
  it.fails("rows past a grid's maxRows are checked alike", async () => {
    const definition = formOf(grid({ maxRows: 1 }, [field("qty", "number", { max: 10 })]));
    const side = await browser(definition, [{ do: "set", path: "lines[1].qty", value: 100 }]);
    expect(side.errors).toEqual(server(definition, side.envelope).errors);
  });

  // A grid's `rows.min` counts a row posted as `{}`, but the values the kernel hands back have no
  // key for such a row: judged again, they are refused for too few rows.
  it.fails("a grid accepted with empty rows is accepted again from its stored values", async () => {
    const definition = formOf(grid({ minRows: 1 }, [field("note", "text")]));
    const side = await browser(definition, []);
    const stored = server(definition, side.envelope);
    expect([stored.errors, server(definition, stored.values).errors]).toEqual([[], []]);
  });

  // To the kernel a row posted as `{}` is a row: its required cells are asked for. A row whose
  // only answer it withholds is none, though the browser posts both as `{}`.
  it.fails("a row whose only answer is withheld is asked for its required cells like an empty row", () => {
    const definition = formOf(grid({}, [secret, field("name", "text", { required: true })]));
    expect(server(definition, { lines: [{ secret: true }] }).errors).toEqual(
      server(definition, { lines: [{}] }).errors
    );
  });

  // Likewise `rows.min` counts a row posted as `{}` and not one whose only answer is withheld.
  it.fails("a row whose only answer is withheld counts toward rows.min like an empty row", () => {
    const definition = formOf(grid({ minRows: 1 }, [secret, field("name", "text")]));
    expect(server(definition, { lines: [{ secret: true }] }).errors).toEqual(
      server(definition, { lines: [{}] }).errors
    );
  });

  // A hidden answer in an otherwise empty row makes an entry of the row for its calculations, in
  // the kernel as in a browser holding it: the result is stored, where over `{}` nothing is.
  it.fails("a withheld answer does not set a row's calculation running", () => {
    const definition = formOf(grid({}, [secret, field("seven", "number", {}, { value: "7" })]));
    expect(server(definition, { lines: [{ secret: true }] }).values).toEqual(
      server(definition, { lines: [{}] }).values
    );
  });

  // A rule inside a loop (`rowCount()` turns on the very answer the rule shows) reads the hidden
  // answer on the fold's first pass, and the loop then holds the view that pass came to.
  it.fails("a withheld answer read by a rule in a row-count loop moves nothing", () => {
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
    expect(server(definition, { items: [{ secret: true, colour: "red" }] }).values).toEqual(
      server(definition, { items: [{ colour: "red" }] }).values
    );
  });

  // In a calculation the browser's `rowIndex()` and `rowCount()` count a row whose every answer
  // is hidden; the kernel's do not, and it stores its own result without an error.
  it.fails("rowCount() in a calculation counts the same rows on both sides", async () => {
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
    expect(server(definition, side.envelope).values).toEqual(flattened(side.envelope));
  });

  // A calculation loop in a row is found by neither side when the form is opened. Shown, the
  // browser throws from the write that wakes it and the kernel refuses (`formula.invalid`);
  // hidden, the browser still throws and the kernel, which withholds the cell, accepts.
  it.fails("a calculation loop through a hidden cell is refused by both", async () => {
    const definition = formOf(grid({}, [field("n", "number", { hidden: true }, { value: "row.n + 1" })]));
    const thrown: unknown = await browser(definition, [{ do: "set", path: "lines[0].n", value: 1 }]).then(
      () => undefined,
      (error: unknown) => error
    );
    expect([isUnsettled(thrown), server(definition, { lines: [{ n: 1 }] }).errors]).toEqual([
      true,
      [":formula.invalid:"]
    ]);
  });

  // A forged row in a hidden section, which the kernel withholds, still sets the row's
  // calculations running: a loop among them refuses a submission the browser's envelope passes.
  it.fails("a forged row in a hidden section wakes no calculation", () => {
    const definition = formOf(
      field("show", "checkbox"),
      section([field("qty", "number"), field("flip", "checkbox", {}, { value: "not(row.flip)" })], {
        visibleWhen: "show"
      })
    );
    expect(server(definition, { items: [{ qty: 7 }] }).errors).toEqual(server(definition, {}).errors);
  });

  // A section shown while a count of its own rows is nought never settles. Over a plain answer
  // in it both say so (`fold.unsettled`); over a calculated one only the kernel does, and the
  // browser posts one of the views it passed through.
  it.fails("a fold that does not settle through a calculation is refused by both", async () => {
    const definition = formOf(
      field("rows", "number", {}, { value: "count(items)" }),
      section([field("tick", "checkbox", {}, { value: "true" })], { visibleWhen: "rows = 0" })
    );
    const side = await browser(definition, [
      { do: "addRow", at: "items" },
      { do: "set", path: "items[0].tick", value: true }
    ]);
    expect(side.errors).toEqual(server(definition, side.envelope).errors);
  });
});
