import { describe, expect, it } from "vitest";

import { COVERABLE_KINDS } from "../../../form-engine/builder/logic/coverage.js";
import { testsPinsOf } from "../../../form-engine/builder/form-tests/tests-coverage.js";
import { buildLogicModel } from "../../../form-engine/builder/logic/logic-model.js";
import type { LogicRule } from "../../../form-engine/builder/logic/logic-types.js";
import { scaffoldableKinds, scaffoldTestsForRule } from "../../../form-engine/builder/form-tests/tests-scaffold.js";
import { createTestsRunner } from "../../../form-engine/builder/form-tests/tests-runner.js";
import type { TestsEntryModel } from "../../../form-engine/builder/form-tests/tests-model.js";
import { createTestsNaming } from "../../../form-engine/builder/form-tests/tests-words.js";
import { formulaFunctionSignatures } from "../../../form-engine/core/expressions/function-table.js";
import { kernelParseFormTests } from "../../../form-engine/core/form-tests/form-test-parse.js";
import type { FormTestScenarioResult } from "../../../form-engine/core/form-tests/form-test-types.js";
import type { FormDefinition } from "../../../form-engine/core/schema/types.js";
import { FORM_TESTS_CLOCK_FIXTURE, FORM_TESTS_FIXTURE } from "../../form-tests/fixtures/form-tests-fixture.js";

// Write a test: one Logic rule in, the scenarios that pin it out. The
// load-bearing promise is that every source written parses as exactly one scenario with no
// problems, so these tests walk every rule of three forms and parse each source, then run the
// scaffolds on the browser's runtime where the form lets them pass.

const SIGNATURES = formulaFunctionSignatures();
const LAYOUT_ROOT = {
  id: "document",
  type: "pdf-document",
  configuration: {},
  children: { body: [], header: [], footer: [] }
};

const OPTIONS = [{ value: "bronze" }, { value: "silver" }, { value: "gold" }];

/** A form with one rule of every scaffoldable kind and the condition shapes the solver reads. */
const SCAFFOLD_FORM = {
  id: "scaffold-form",
  version: "1.0.0",
  schemaVersion: "1.0.0",
  root: {
    id: "form",
    type: "form",
    configuration: {},
    children: {
      content: [
        { id: "flag", type: "checkbox", configuration: { label: "Flag" } },
        { id: "shown", type: "text", configuration: { label: "Shown" }, rules: { visibleWhen: "flag = true" } },
        { id: "hidden", type: "text", configuration: { label: "Hidden" }, rules: { visibleWhen: "not(flag = true)" } },
        {
          id: "needed",
          type: "text",
          configuration: { label: "Needed" },
          rules: {
            requiredWhen: "flag = true",
            enabledWhen: "flag = true",
            readonlyWhen: "flag = true",
            validWhen: 'needed != "bad"'
          }
        },
        { id: "count", type: "number", configuration: { label: "Count" } },
        { id: "total", type: "number", configuration: { label: "Total" }, rules: { value: "count + 1" } },
        { id: "constant", type: "number", configuration: { label: "Constant" }, rules: { value: "7" } },
        { id: "tier", type: "select", configuration: { label: "Tier", options: OPTIONS } },
        {
          id: "perk",
          type: "text",
          configuration: { label: "Perk" },
          rules: { visibleWhen: 'tier in ("silver", "gold")' }
        },
        {
          id: "plain",
          type: "text",
          configuration: { label: "Plain" },
          rules: { visibleWhen: 'tier != "bronze" and tier != "silver"' }
        },
        { id: "score", type: "number", configuration: { label: "Score" } },
        {
          id: "bonus",
          type: "text",
          configuration: { label: "Bonus" },
          rules: { visibleWhen: "score between 3 and 5" }
        },
        { id: "big", type: "text", configuration: { label: "Big" }, rules: { visibleWhen: "score > 10" } },
        { id: "small", type: "text", configuration: { label: "Small" }, rules: { visibleWhen: "10 > score" } },
        {
          id: "both",
          type: "text",
          configuration: { label: "Both" },
          rules: { visibleWhen: "flag = true and score >= 1" }
        },
        {
          id: "either",
          type: "text",
          configuration: { label: "Either" },
          rules: { visibleWhen: "flag = true or score >= 1" }
        },
        { id: "odd", type: "text", configuration: { label: "Odd" }, rules: { visibleWhen: "len(count) > 2" } },
        {
          id: "admin_note",
          type: "text",
          configuration: { label: "Admin note" },
          rules: { visibleWhen: 'host.role = "admin"' }
        },
        {
          id: "reference_id",
          type: "text",
          configuration: { label: "Reference", dataKey: "ref" },
          rules: { visibleWhen: "flag = true" }
        },
        {
          id: "kids",
          type: "dataGrid",
          configuration: { label: "Kids" },
          collection: { collectionPath: "kids" },
          rules: { minRows: "1", maxRows: "3" },
          children: {
            content: [
              { id: "kid_age", type: "number", configuration: { label: "Kid age" } },
              {
                id: "kid_name",
                type: "text",
                configuration: { label: "Kid name" },
                rules: { visibleWhen: "row.kid_age > 12" }
              }
            ]
          }
        },
        {
          id: "pets",
          type: "dataGrid",
          configuration: { label: "Pets" },
          collection: { collectionPath: "pets" },
          rules: { minRows: "count" },
          children: { content: [{ id: "pet_name", type: "text", configuration: { label: "Pet name" } }] }
        },
        {
          id: "wizard",
          type: "steps",
          configuration: {},
          children: {
            content: [
              { id: "one", type: "step", configuration: { label: "One" }, children: { content: [] } },
              {
                id: "two",
                type: "step",
                configuration: { label: "Two" },
                rules: { visibleWhen: "flag = true" },
                children: { content: [] }
              },
              {
                id: "three",
                type: "step",
                configuration: { label: "Three" },
                rules: { visibleWhen: "not(flag = true)" },
                children: { content: [] }
              }
            ]
          }
        }
      ]
    }
  },
  journey: {
    journeys: [
      {
        id: "main",
        validation: { continue: "page" },
        pages: [
          {
            id: "start",
            components: ["flag", "score"],
            routes: [
              { when: "flag = true", to: "extra" },
              { when: "score > 100", to: "$end" }
            ]
          },
          { id: "extra", components: ["shown"] },
          { id: "finish", components: ["total"] }
        ]
      }
    ]
  },
  pdf: {
    layouts: [
      { id: "plain", kind: "generated", root: LAYOUT_ROOT },
      { id: "flagged", kind: "generated", when: "flag = true", name: "Flagged print", root: LAYOUT_ROOT }
    ],
    defaultLayoutId: "plain"
  }
} as unknown as FormDefinition;

/** A form that reads the clock in the three ways the scaffold solves: against `today()`, and `age()` it cannot. */
const DAY_FORM = {
  id: "day-form",
  version: "1.0.0",
  schemaVersion: "1.0.0",
  root: {
    id: "form",
    type: "form",
    configuration: {},
    children: {
      content: [
        { id: "event", type: "date", configuration: { label: "Event" } },
        { id: "soon", type: "text", configuration: { label: "Soon" }, rules: { visibleWhen: "event > today()" } },
        { id: "due", type: "text", configuration: { label: "Due" }, rules: { visibleWhen: "event <= today()" } },
        { id: "aged", type: "text", configuration: { label: "Aged" }, rules: { visibleWhen: "age(event) >= 18" } }
      ]
    }
  }
} as unknown as FormDefinition;

const FORMS: Array<[string, FormDefinition]> = [
  ["the scaffold form", SCAFFOLD_FORM],
  ["the day form", DAY_FORM],
  ["the main fixture", FORM_TESTS_FIXTURE],
  ["the clock fixture", FORM_TESTS_CLOCK_FIXTURE]
];

function ruleOf(form: FormDefinition, id: string): LogicRule {
  const rule = buildLogicModel(form.root, { definition: form }).rules.find((candidate) => candidate.id === id);
  if (rule === undefined) {
    throw new Error(`no rule ${id}`);
  }
  return rule;
}

function scaffold(form: FormDefinition, id: string) {
  return scaffoldTestsForRule(ruleOf(form, id), form.root, form, createTestsNaming(form.root, form), SIGNATURES);
}

function sources(form: FormDefinition, id: string): string[] {
  return scaffold(form, id).entries.map((entry) => entry.source);
}

/** Runs scaffolded entries on the browser's runtime, by position. */
async function run(form: FormDefinition, texts: readonly string[]): Promise<FormTestScenarioResult[]> {
  const entries = texts.map((source, at) => ({ id: `s${at}`, source }));
  const definition = { ...form, tests: { scenarios: entries } } as FormDefinition;
  const runner = createTestsRunner({ definition: () => definition, root: () => definition.root });
  const outcome = await runner.run(runner.parse(definition.tests));
  return entries.map((entry) => outcome.results.get(entry.id) as FormTestScenarioResult);
}

function allRules(form: FormDefinition): LogicRule[] {
  return buildLogicModel(form.root, { definition: form }).rules;
}

function asEntries(form: FormDefinition, texts: readonly string[]): TestsEntryModel[] {
  const runner = createTestsRunner({ definition: () => form, root: () => form.root });
  return runner.parse({ scenarios: texts.map((source, at) => ({ id: `e${at}`, source })) });
}

describe("scaffoldableKinds", () => {
  it("is the kinds coverage can see", () => {
    expect([...scaffoldableKinds]).toEqual([...COVERABLE_KINDS]);
  });

  it("writes nothing, and says so, for a kind the language has no statement for", () => {
    const form = {
      id: "f",
      version: "1",
      schemaVersion: "1",
      root: {
        id: "form",
        type: "form",
        configuration: {},
        children: {
          content: [
            {
              id: "a",
              type: "text",
              configuration: { label: "A" },
              rules: { defaultValue: "start", filter: 'row.a != "x"' }
            },
            { id: "b", type: "text", configuration: {} }
          ]
        }
      }
    } as unknown as FormDefinition;
    const kinds = allRules(form).map((rule) => rule.kind);
    expect(kinds).toContain("default");
    for (const rule of allRules(form)) {
      const scaffolded = scaffoldTestsForRule(rule, form.root, form, createTestsNaming(form.root, form), SIGNATURES);
      expect(scaffolded.entries, rule.id).toEqual([]);
      expect(scaffolded.note, rule.id).toBe("This rule has nothing a test can read yet; no test was written.");
    }
  });
});

describe.each(FORMS)("every rule of %s", (_label, form) => {
  const rules = allRules(form).filter((rule) => scaffoldableKinds.includes(rule.kind));

  it("has rules to scaffold", () => {
    expect(rules.length).toBeGreaterThan(0);
  });

  it("is written as sources that parse as exactly one scenario with no problems", () => {
    for (const rule of rules) {
      const scaffolded = scaffold(form, rule.id);
      expect(scaffolded.entries.length, rule.id).toBeGreaterThan(0);
      for (const entry of scaffolded.entries) {
        const parsed = kernelParseFormTests(entry.source, SIGNATURES);
        expect(parsed.problems, `${rule.id}\n${entry.source}`).toEqual([]);
        expect(parsed.scenarios, rule.id).toHaveLength(1);
        // The block's header names the scenario the panel will list.
        expect(parsed.scenarios[0]!.name, rule.id).toBe(entry.name);
      }
    }
  });

  it("names its scenarios on one line, each once", () => {
    for (const rule of rules) {
      const names = scaffold(form, rule.id).entries.map((entry) => entry.name);
      expect(new Set(names).size, rule.id).toBe(names.length);
      for (const name of names) {
        expect(name, rule.id).toMatch(/^[^\r\n]+$/);
        expect(name.length, rule.id).toBeLessThanOrEqual(112);
      }
    }
  });

  it("is pinned by the entries it writes: a scaffold covers its own rule", () => {
    for (const rule of rules) {
      const entries = asEntries(
        form,
        scaffold(form, rule.id).entries.map((entry) => entry.source)
      );
      const pins = testsPinsOf(form.root, form, entries, SIGNATURES);
      expect(
        pins.get(rule.id)?.map((pin) => pin.id),
        rule.id
      ).toBeDefined();
      expect(pins.get(rule.id)!.length, rule.id).toBeGreaterThan(0);
    }
  });
});

describe("the sources written for the fixture form", () => {
  it("sets the answer a comparison asks for, and the one that refuses it", () => {
    expect(sources(FORM_TESTS_FIXTURE, "form:phone:visibleWhen")).toEqual([
      'test "Phone is shown when How to reach you is Phone"\n  given journey = none\n  set contact_method = "phone"\n  expect phone visible',
      'test "Phone is hidden unless How to reach you is Phone"\n  given journey = none\n  set contact_method = "email"\n  expect phone hidden'
    ]);
  });

  it("gives a boolean its negation and writes the host's value as a given", () => {
    expect(sources(FORM_TESTS_FIXTURE, "form:pet_name:visibleWhen")[1]).toContain("set has_pet = false");
    expect(sources(FORM_TESTS_FIXTURE, "form:role_note:visibleWhen")).toEqual([
      'test "Admin note is shown when host.role is admin"\n  given journey = none\n  given host.role = "admin"\n  expect role_note visible',
      'test "Admin note is hidden unless host.role is admin"\n  given journey = none\n  given host.role = "x"\n  expect role_note hidden'
    ]);
  });

  it("checks a validation with a check and the rule error, or no error", () => {
    expect(sources(FORM_TESTS_FIXTURE, "form:ref_number:validWhen")).toEqual([
      'test "Reference is accepted when Reference is not BAD"\n  given journey = none\n  set ref_number = "x"\n  check\n  expect no error on ref_number',
      'test "Reference is refused unless Reference is not BAD"\n  given journey = none\n  set ref_number = "BAD"\n  check\n  expect error on ref_number: rule'
    ]);
  });

  it("writes a calculation once, giving the numbers it reads a value", () => {
    expect(sources(FORM_TESTS_FIXTURE, "form:age_next_year:value")).toEqual([
      'test "Age next year is calculated as age + 1"\n  given journey = none\n  set age = 2\n  expect age_next_year = age + 1'
    ]);
  });

  it("runs the journey a route rule belongs to and leaves `given journey = none` off", () => {
    expect(sources(FORM_TESTS_FIXTURE, "journeys:main:contact:route:1")).toEqual([
      'test "contact goes on to Items when not(Tell us more = true)"\n  given journey = main\n  set wants_details = false\n  go to contact\n  continue\n  expect page = review\n  expect path = (intro, contact, review)'
    ]);
    expect(sources(FORM_TESTS_FIXTURE, "journeys:main:contact:route:0")).toEqual([
      'test "contact goes on to Not eligible when Code is STOP"\n  given journey = main\n  set stop_code = "STOP"\n  go to contact\n  continue\n  expect page = stop\n  expect path = (intro, contact, stop)'
    ]);
  });

  it("expects the layout a PDF rule chooses", () => {
    expect(sources(FORM_TESTS_FIXTURE, "pdf:pets:when")).toEqual([
      'test "pets is printed when I have a pet is true"\n  given journey = none\n  set has_pet = true\n  expect layout = pets'
    ]);
  });

  it("names pages and layouts from the form's own words, when it has them", () => {
    const flagged = scaffold(SCAFFOLD_FORM, "pdf:flagged:when");
    expect(flagged.entries[0]!.name).toBe("Flagged print is printed when Flag is true");
  });
});

describe("solving a condition", () => {
  const set = (form: FormDefinition, id: string): string[][] =>
    sources(form, id).map((source) =>
      source
        .split("\n")
        .filter((line) => /^\s+(set|given|add|remove) /.test(line))
        .map((line) => line.trim())
    );

  it("picks a listed value for `in`, and an option outside the list for the other truth", () => {
    expect(set(SCAFFOLD_FORM, "form:perk:visibleWhen")).toEqual(
      [["given journey = none", 'set tier = "silver"'].slice(1), ['set tier = "bronze"']].map((lines, at) =>
        at === 0 ? ["given journey = none", ...lines] : ["given journey = none", ...lines]
      )
    );
  });

  it("keeps several comparisons of one field together (`not` of both, and `between`)", () => {
    expect(set(SCAFFOLD_FORM, "form:plain:visibleWhen")).toEqual([
      ["given journey = none", 'set tier = "gold"'],
      ["given journey = none", 'set tier = "bronze"']
    ]);
    expect(set(SCAFFOLD_FORM, "form:bonus:visibleWhen")).toEqual([
      ["given journey = none", "set score = 3"],
      ["given journey = none", "set score = 2"]
    ]);
  });

  it("steps one beside an exclusive bound, and reads a literal on the left", () => {
    expect(set(SCAFFOLD_FORM, "form:big:visibleWhen")).toEqual([
      ["given journey = none", "set score = 11"],
      ["given journey = none", "set score = 10"]
    ]);
    expect(set(SCAFFOLD_FORM, "form:small:visibleWhen")).toEqual([
      ["given journey = none", "set score = 9"],
      ["given journey = none", "set score = 10"]
    ]);
  });

  it("makes both sides of an `and` true, one side of it false; one side of an `or` true, both false", () => {
    expect(set(SCAFFOLD_FORM, "form:both:visibleWhen")).toEqual([
      ["given journey = none", "set flag = true", "set score = 1"],
      ["given journey = none", "set flag = false"]
    ]);
    expect(set(SCAFFOLD_FORM, "form:either:visibleWhen")).toEqual([
      ["given journey = none", "set flag = true"],
      ["given journey = none", "set flag = false", "set score = 0"]
    ]);
  });

  it("follows a data key to the stored path", () => {
    expect(sources(SCAFFOLD_FORM, "form:reference_id:visibleWhen")[0]).toContain("expect ref visible");
  });

  it("sets a sibling in the first row for a row-scoped condition, and does not add the row a grid opens with", () => {
    expect(sources(SCAFFOLD_FORM, "form:kid_name:visibleWhen")).toEqual([
      'test "Kid name is shown when row.kid_age is more than 12"\n  given journey = none\n  set kids[0].kid_age = 13\n  expect kids[0].kid_name visible',
      'test "Kid name is hidden unless row.kid_age is more than 12"\n  given journey = none\n  set kids[0].kid_age = 12\n  expect kids[0].kid_name hidden'
    ]);
  });

  it("adds the first row of a repeating section, which opens empty", () => {
    const form = {
      id: "f",
      version: "1",
      schemaVersion: "1",
      root: {
        id: "form",
        type: "form",
        configuration: {},
        children: {
          content: [
            {
              id: "items",
              type: "repeatingSection",
              configuration: { label: "Items" },
              collection: { itemFields: ["qty", "note"] },
              children: {
                content: [
                  { id: "qty", type: "number", configuration: { label: "Qty" } },
                  { id: "note", type: "text", configuration: { label: "Note" }, rules: { visibleWhen: "row.qty > 1" } }
                ]
              }
            }
          ]
        }
      }
    } as unknown as FormDefinition;
    expect(sources(form, "form:note:visibleWhen")[0]).toBe(
      'test "Note is shown when row.qty is more than 1"\n  add row to items\n  set items[0].qty = 2\n  expect items[0].note visible'
    );
  });

  it("fixes the day when a condition reads the clock, and solves a date against it", () => {
    expect(sources(DAY_FORM, "form:soon:visibleWhen")).toEqual([
      'test "Soon is shown when Event > today()"\n  given today = @"2026-01-01"\n  set event = @"2026-01-02"\n  expect soon visible',
      'test "Soon is hidden unless Event > today()"\n  given today = @"2026-01-01"\n  set event = @"2026-01-01"\n  expect soon hidden'
    ]);
    expect(sources(DAY_FORM, "form:due:visibleWhen")[1]).toContain('set event = @"2026-01-02"');
  });

  it("marks what it could not choose, with the empty text and the pick-a-value comment, and says so in the note", () => {
    const odd = scaffold(SCAFFOLD_FORM, "form:odd:visibleWhen");
    expect(odd.entries.map((entry) => entry.source)).toEqual([
      'test "Odd is shown when len(Count) > 2"\n  given journey = none\n  set count = ""  # pick a value that makes "len(count) > 2" true\n  expect odd visible',
      'test "Odd is hidden unless len(Count) > 2"\n  given journey = none\n  set count = ""  # pick a value that makes "len(count) > 2" false\n  expect odd hidden'
    ]);
    expect(odd.note).toBe("Some values could not be chosen from the rule; fill in the lines marked with a comment.");
    // A path compared with another path has no literal to choose.
    const confirm = scaffold(FORM_TESTS_FIXTURE, "form:confirm_email:validWhen");
    expect(confirm.entries[0]!.source).toContain(
      'set confirm_email = ""  # pick a value that makes "confirm_email = email" true'
    );
    expect(confirm.note).toBeDefined();
    // A condition the scaffold solved says nothing.
    expect(scaffold(SCAFFOLD_FORM, "form:perk:visibleWhen").note).toBeUndefined();
  });

  it("gives a clock-reading condition it cannot solve the day as well", () => {
    expect(sources(DAY_FORM, "form:aged:visibleWhen")[0]).toContain('given today = @"2026-01-01"');
  });
});

describe("row limits", () => {
  // A row left empty is no row toward a grid's minimum, so the case the grid passes answers a
  // cell in every row: the first one no rule decides (`kid_name` is shown by a rule).
  it("brings the count to the limit from the rows the grid opens with, gives each row an answer, and checks it", () => {
    expect(sources(SCAFFOLD_FORM, "form:kids:minRows")).toEqual([
      'test "Kids is accepted at the minimum of 1"\n  given journey = none\n  set kids[0].kid_age = 1\n  expect rows of kids = 1\n  check\n  expect no error on kids',
      'test "Kids is refused below the minimum of 1"\n  given journey = none\n  remove row 0 of kids\n  expect rows of kids = 0\n  check\n  expect error on kids: rows.min'
    ]);
  });

  it("writes only the case at a maximum, because the form refuses a row past it", () => {
    const max = scaffold(SCAFFOLD_FORM, "form:kids:maxRows");
    expect(max.entries.map((entry) => entry.source)).toEqual([
      'test "Kids is accepted at the maximum of 3"\n  given journey = none\n  add row to kids\n  add row to kids\n  set kids[0].kid_age = 1\n  set kids[1].kid_age = 1\n  set kids[2].kid_age = 1\n  expect rows of kids = 3\n  check\n  expect no error on kids'
    ]);
    expect(max.note).toBe(
      "The form refuses a row past the maximum, so a test cannot reach the error; only the case at the limit is written."
    );
  });

  it("gives a limit that is one number answer a value, and the limit is that value", () => {
    expect(sources(SCAFFOLD_FORM, "form:pets:minRows")).toEqual([
      'test "Pets is accepted at the minimum of count"\n  given journey = none\n  set count = 1\n  set pets[0].pet_name = "x"\n  expect rows of pets = 1\n  check\n  expect no error on pets',
      'test "Pets is refused below the minimum of count"\n  given journey = none\n  set count = 1\n  remove row 0 of pets\n  expect rows of pets = 0\n  check\n  expect error on pets: rows.min'
    ]);
  });
});

describe("row limits of a grid whose rows the scaffold cannot answer", () => {
  it("leaves the rows to the author, with a comment, when no cell takes an answer it can write", () => {
    const form = {
      id: "f",
      version: "1",
      schemaVersion: "1",
      root: {
        id: "form",
        type: "form",
        configuration: {},
        children: {
          content: [
            {
              id: "files",
              type: "dataGrid",
              configuration: { label: "Files", minRows: 1 },
              collection: { collectionPath: "files" },
              rules: { minRows: "1" },
              children: {
                content: [
                  { id: "tags", type: "checkboxes", configuration: { label: "Tags", options: OPTIONS } },
                  { id: "sum", type: "number", configuration: { label: "Sum" }, rules: { value: "1 + 1" } },
                  { id: "locked", type: "text", configuration: { label: "Locked", readOnly: true } }
                ]
              }
            }
          ]
        }
      }
    } as unknown as FormDefinition;
    const written = scaffold(form, "form:files:minRows");
    expect(written.entries.map((entry) => entry.source)).toEqual([
      'test "Files is accepted at the minimum of 1"\n  # give every row an answer: a row left empty does not count toward the minimum\n  expect rows of files = 1\n  check\n  expect no error on files',
      'test "Files is refused below the minimum of 1"\n  remove row 0 of files\n  expect rows of files = 0\n  check\n  expect error on files: rows.min'
    ]);
    expect(written.note).toBe(
      "Some values could not be chosen from the rule; fill in the lines marked with a comment."
    );
    for (const entry of written.entries) {
      expect(kernelParseFormTests(entry.source, SIGNATURES).problems).toEqual([]);
    }
  });
});

describe("the words", () => {
  it("follow a host's catalog for the names and the notes", () => {
    const rule = ruleOf(SCAFFOLD_FORM, "form:perk:visibleWhen");
    const scaffolded = scaffoldTestsForRule(
      rule,
      SCAFFOLD_FORM.root,
      SCAFFOLD_FORM,
      createTestsNaming(SCAFFOLD_FORM.root, SCAFFOLD_FORM),
      SIGNATURES,
      {
        locale: "fr",
        catalog: { fr: { "tests.scaffold.name.show.holds": "{target} est affiche quand {condition}" } }
      }
    );
    expect(scaffolded.entries[0]!.name).toMatch(/^Perk est affiche quand /);
    // The other name has no French entry and falls back to English.
    expect(scaffolded.entries[1]!.name).toMatch(/^Perk is hidden unless /);
  });

  it("escapes a quote in a name so the header still parses", () => {
    const form = {
      id: "f",
      version: "1",
      schemaVersion: "1",
      root: {
        id: "form",
        type: "form",
        configuration: {},
        children: {
          content: [
            { id: "a", type: "text", configuration: { label: 'The "big" one' } },
            { id: "b", type: "text", configuration: { label: 'Say "hi"' }, rules: { visibleWhen: 'a = "x"' } }
          ]
        }
      }
    } as unknown as FormDefinition;
    const entry = scaffold(form, "form:b:visibleWhen").entries[0]!;
    const parsed = kernelParseFormTests(entry.source, SIGNATURES);
    expect(parsed.problems).toEqual([]);
    expect(parsed.scenarios[0]!.name).toBe(entry.name);
    expect(entry.name).toContain('Say "hi"');
  });
});

// The scaffolds are run on the browser's runtime, so the promise is checked end to end: the
// ones a form lets pass do. What cannot yet is named, with the reason, so a fix elsewhere shows
// up here as a test to move.
describe("running the scaffolds", () => {
  const statuses = async (form: FormDefinition, id: string): Promise<string[]> => {
    const results = await run(form, sources(form, id));
    return results.map((result) => result.status);
  };

  it("passes for the rules whose cases a form can reach", async () => {
    const passing = [
      "form:shown:visibleWhen",
      "form:hidden:visibleWhen",
      "form:needed:requiredWhen",
      "form:needed:enabledWhen",
      "form:needed:readonlyWhen",
      "form:needed:validWhen",
      "form:total:value",
      "form:constant:value",
      "form:perk:visibleWhen",
      "form:plain:visibleWhen",
      "form:bonus:visibleWhen",
      "form:big:visibleWhen",
      "form:small:visibleWhen",
      "form:both:visibleWhen",
      "form:either:visibleWhen",
      "form:admin_note:visibleWhen",
      "form:reference_id:visibleWhen",
      "form:kids:minRows",
      "form:kids:maxRows",
      "form:pets:minRows",
      "journeys:main:start:route:0",
      "journeys:main:start:route:1",
      "pdf:flagged:when"
    ];
    for (const id of passing) {
      expect(await statuses(SCAFFOLD_FORM, id), id).toEqual(expect.arrayContaining(["passed"]));
      expect(
        (await statuses(SCAFFOLD_FORM, id)).every((status) => status === "passed"),
        id
      ).toBe(true);
    }
  });

  it("passes for the day-solved rules", async () => {
    for (const id of ["form:soon:visibleWhen", "form:due:visibleWhen"]) {
      expect(await statuses(DAY_FORM, id), id).toEqual(["passed", "passed"]);
    }
  });

  it("passes for the fixture rules a browser can judge, and skips the server's own", async () => {
    for (const id of [
      "form:age_next_year:value",
      "form:nickname:enabledWhen",
      "form:nickname:readonlyWhen",
      "form:email:requiredWhen",
      "form:phone:visibleWhen",
      "form:pet_name:visibleWhen",
      "form:role_note:visibleWhen",
      "pdf:pets:when"
    ]) {
      expect(
        (await statuses(FORM_TESTS_FIXTURE, id)).every((status) => status === "passed"),
        id
      ).toBe(true);
    }
    expect(await statuses(FORM_TESTS_FIXTURE, "form:ref_number:validWhen")).toEqual(["skipped", "skipped"]);
  });

  it("leaves the marked lines to the author: the unsolved case does not pass by itself", async () => {
    expect(await statuses(SCAFFOLD_FORM, "form:odd:visibleWhen")).toEqual(["failed", "passed"]);
  });

  it("reaches the route once the pages before it are answered", async () => {
    const [source] = sources(FORM_TESTS_FIXTURE, "journeys:main:contact:route:0");
    // The author's part: the answers the first page needs, then Continue, above the scaffold's own.
    const answered = source!
      .replace("  set stop_code", '  set applicant_name = "Ada"\n  set age = 30\n  continue\n  set stop_code')
      .replace("  go to contact\n", "");
    expect((await run(FORM_TESTS_FIXTURE, [answered]))[0]!.status).toBe("passed");
  });

  it("reaches the other route of the same page, once the pages before it are answered", async () => {
    const [source] = sources(FORM_TESTS_FIXTURE, "journeys:main:contact:route:1");
    // As above: alone, `go to contact` is held at the first page's required name, so `expect page`
    // fails (the path, worked out from the answers, already holds).
    const alone = (await run(FORM_TESTS_FIXTURE, [source!]))[0]!;
    expect(alone.status).toBe("failed");
    expect(alone.steps.find((step) => step.status === "failed")).toMatchObject({
      code: "expect.page",
      actual: "intro",
      expected: "review"
    });
    const answered = source!
      .replace("  set wants_details", '  set applicant_name = "Ada"\n  set age = 30\n  continue\n  set wants_details')
      .replace("  go to contact\n", "");
    expect((await run(FORM_TESTS_FIXTURE, [answered]))[0]!.status).toBe("passed");
  });

  it("is known not to pass where the engine cannot say: a row's own state, and a step's", async () => {
    // Left open: the runtime driver reads one state for a row-scoped rule's
    // field whatever the row holds, and does not know step ids as fields. When either is fixed,
    // these go red: move the rules to the passing list above.
    expect(await statuses(SCAFFOLD_FORM, "form:kid_name:visibleWhen")).toEqual(["failed", "passed"]);
    expect(await statuses(SCAFFOLD_FORM, "form:two:visibleWhen")).toEqual(["failed", "failed"]);
    expect(await statuses(SCAFFOLD_FORM, "form:three:visibleWhen")).toEqual(["failed", "failed"]);
  });
});

describe("edge cases of the scaffold", () => {
  const FIX_FORM = {
    id: "fix-form",
    version: "1.0.0",
    schemaVersion: "1.0.0",
    root: {
      id: "form",
      type: "form",
      configuration: {},
      children: {
        content: [
          {
            id: "items",
            type: "dataGrid",
            configuration: { label: "Items" },
            collection: { collectionPath: "items" },
            children: {
              content: [
                { id: "qty", type: "number", configuration: { label: "Qty" } },
                { id: "line", type: "number", configuration: { label: "Line" }, rules: { value: "row.qty * 2" } }
              ]
            }
          },
          { id: "name", type: "text", configuration: { label: "Name" } },
          { id: "other", type: "text", configuration: { label: "Other" }, rules: { validWhen: 'name != "bad"' } },
          { id: "kind", type: "radio", configuration: { label: "Kind", options: [{ value: "1" }, { value: "2" }] } },
          { id: "extra", type: "text", configuration: { label: "Extra" }, rules: { visibleWhen: "kind = 2" } }
        ]
      }
    }
  } as unknown as FormDefinition;
  const statusesOf = async (id: string): Promise<string[]> =>
    (await run(FIX_FORM, sources(FIX_FORM, id))).map((result) => result.status);

  it("checks a row's calculation at the row's path, against the value its answers give", async () => {
    expect(sources(FIX_FORM, "form:line:value")).toEqual([
      'test "Line is calculated as row.qty * 2"\n  set items[0].qty = 2\n  expect items[0].line = 4'
    ]);
    expect(await statusesOf("form:line:value")).toEqual(["passed"]);
  });

  it("answers the field a validation guards when its condition reads another one", async () => {
    const [accepted, refused] = sources(FIX_FORM, "form:other:validWhen");
    expect(accepted).toContain('  set other = "x"\n  check\n  expect no error on other');
    expect(refused).toContain('  set name = "bad"\n  set other = "x"\n  check\n  expect error on other: rule');
    expect(await statusesOf("form:other:validWhen")).toEqual(["passed", "passed"]);
  });

  it("takes another option of a choice for the case that does not hold, never a value beside the bound", async () => {
    const [, fails] = sources(FIX_FORM, "form:extra:visibleWhen");
    expect(fails).toContain('  set kind = "1"');
    expect(await statusesOf("form:extra:visibleWhen")).toEqual(["passed", "passed"]);
  });
});

describe("a calculated field whose id the Tests language reads as a word of its own", () => {
  const WORD_FORM = {
    id: "word-form",
    version: "1.0.0",
    schemaVersion: "1.0.0",
    root: {
      id: "form",
      type: "form",
      configuration: {},
      children: {
        content: [
          { id: "count", type: "number", configuration: { label: "Count" } },
          { id: "page", type: "number", configuration: { label: "Page" }, rules: { value: "7" } },
          { id: "layout", type: "number", configuration: { label: "Layout" }, rules: { value: "count + 1" } },
          { id: "True", type: "number", configuration: { label: "Truth" }, rules: { value: "count * 2" } }
        ]
      }
    }
  } as unknown as FormDefinition;

  it("checks it through its backticked id, and the check passes", async () => {
    const page = sources(WORD_FORM, "form:page:value");
    const layout = sources(WORD_FORM, "form:layout:value");
    const truth = sources(WORD_FORM, "form:True:value");
    expect(page[0]).toContain("\n  expect `page` = 7");
    expect(layout[0]).toContain("\n  expect `layout` = count + 1");
    expect(truth[0]).toContain("\n  expect `True` = count * 2");
    expect((await run(WORD_FORM, [...page, ...layout, ...truth])).map((result) => result.status)).toEqual([
      "passed",
      "passed",
      "passed"
    ]);
  });
});

// Each form is small, and each scaffold is run as well as read: a line that sets the wrong field, or
// one the form calculates, reads well and fails.
describe("what a scaffold may set", () => {
  const field = (
    id: string,
    type: string,
    rules?: Record<string, unknown>,
    configuration?: Record<string, unknown>
  ): Record<string, unknown> => ({
    id,
    type,
    configuration: { label: id, ...configuration },
    ...(rules !== undefined ? { rules } : {})
  });
  const grid = (content: unknown[], id = "items"): Record<string, unknown> => ({
    id,
    type: "dataGrid",
    configuration: { label: id },
    collection: { collectionPath: id },
    children: { content }
  });
  const formOf = (content: unknown[], extra: Record<string, unknown> = {}): FormDefinition =>
    ({
      id: "f",
      version: "1",
      schemaVersion: "1",
      ...extra,
      root: { id: "form", type: "form", configuration: {}, children: { content } }
    }) as unknown as FormDefinition;
  /** The lines under each scenario's name, and how the scenario ran in the browser's runtime. */
  const written = async (form: FormDefinition, id: string): Promise<Array<{ lines: string[]; status: string }>> => {
    const texts = sources(form, id);
    const results = await run(form, texts);
    return texts.map((source, at) => ({
      lines: source
        .split("\n")
        .slice(1)
        .map((line) => line.trim()),
      status: results[at]!.status
    }));
  };
  const PICK = "Some values could not be chosen from the rule; fill in the lines marked with a comment.";

  describe("a cell read by its key (`row.<key>`)", () => {
    const cells = (rules: Record<string, unknown>): unknown =>
      grid([field("item_sku", "text", undefined, { dataKey: "sku" }), field("note", "text", rules)]);

    it("sets the cell stored under the key, never the form's field of that name", async () => {
      const form = formOf([field("sku", "text"), cells({ visibleWhen: 'row.sku = "A"' })]);
      const shown = await written(form, "form:note:visibleWhen");
      expect(shown.map((entry) => entry.lines)).toEqual([
        ['set items[0].sku = "A"', "expect items[0].note visible"],
        ['set items[0].sku = "x"', "expect items[0].note hidden"]
      ]);
      // The case that holds is the documented limit: the browser reads the row's template, not the row.
      expect(shown.map((entry) => entry.status)).toEqual(["failed", "passed"]);
      const checked = formOf([field("sku", "text"), cells({ validWhen: 'row.sku = "A"' })]);
      expect(await written(checked, "form:note:validWhen")).toEqual([
        {
          lines: ['set items[0].sku = "A"', 'set items[0].note = "x"', "check", "expect no error on items[0].note"],
          status: "passed"
        },
        {
          lines: ['set items[0].sku = "x"', 'set items[0].note = "x"', "check", "expect error on items[0].note: rule"],
          status: "passed"
        }
      ]);
    });

    it("does not read a cell by its id where it is stored under another key", () => {
      const form = formOf([cells({ visibleWhen: 'row.item_sku = "A"' })]);
      expect(sources(form, "form:note:visibleWhen")[0]).not.toContain("set ");
      expect(scaffold(form, "form:note:visibleWhen").note).toBe(PICK);
    });

    it("reads the target's own collection, where another one holds the same key", () => {
      const form = formOf([
        grid([field("other_sku", "text", undefined, { dataKey: "sku" })], "others"),
        cells({ visibleWhen: 'row.sku = "A"' })
      ]);
      expect(sources(form, "form:note:visibleWhen")[0]).toContain('set items[0].sku = "A"');
      // A rule outside every collection reads no row.
      const outside = formOf([cells({}), field("top", "text", { visibleWhen: 'row.sku = "A"' })]);
      expect(sources(outside, "form:top:visibleWhen")[0]).not.toContain("set ");
    });

    it("marks the cells of a condition it cannot solve", () => {
      const form = formOf([cells({ visibleWhen: "len(row.sku) > 2" })]);
      expect(sources(form, "form:note:visibleWhen")[0]).toContain(
        'set items[0].sku = ""  # pick a value that makes "len(row.sku) > 2" true'
      );
    });

    it("gives a calculation over keyed cells their values, one in a container of the row included", async () => {
      const form = formOf([
        grid([
          field("line_qty", "number", undefined, { dataKey: "qty" }),
          { ...field("size", "container"), children: { content: [field("km", "number")] } },
          field("cost", "number", { value: "row.qty * row.size.km" })
        ])
      ]);
      expect(await written(form, "form:cost:value")).toEqual([
        { lines: ["set items[0].qty = 2", "set items[0].size.km = 3", "expect items[0].cost = 6"], status: "passed" }
      ]);
    });
  });

  describe("a field the form calculates", () => {
    const form = formOf([
      field("a", "number"),
      field("flag", "checkbox"),
      field("b", "number", { value: "a + 1", validWhen: "flag = true" }),
      field("c", "text", { visibleWhen: "b > 5" }),
      field("d", "number", { value: "b * 2" }),
      field("e", "text", { visibleWhen: "b > 5 or flag = true" }),
      grid([
        field("qty", "number"),
        field("sub", "number", { value: "row.qty * 2" }),
        field("tax", "number", { value: "row.sub * 0.5" })
      ]),
      { ...grid([field("name", "text")], "pets"), rules: { minRows: "b" } }
    ]);

    it("is never set: the answers its formula reads are, marked for the author", async () => {
      const entries = await written(form, "form:c:visibleWhen");
      expect(entries.map((entry) => entry.lines)).toEqual([
        ['set a = ""  # pick a value that makes "b > 5" true', "expect c visible"],
        ['set a = ""  # pick a value that makes "b > 5" false', "expect c hidden"]
      ]);
      expect(scaffold(form, "form:c:visibleWhen").note).toBe(PICK);
      // The author's part, and the test holds.
      const [source] = sources(form, "form:c:visibleWhen");
      expect((await run(form, [source!.replace('""', "5")]))[0]!.status).toBe("passed");
    });

    it("leaves the other side of an `or` to hold the condition", async () => {
      expect((await written(form, "form:e:visibleWhen"))[0]).toEqual({
        lines: ["set flag = true", "expect e visible"],
        status: "passed"
      });
    });

    it("gives a calculation over it the numbers behind it", async () => {
      expect(await written(form, "form:d:value")).toEqual([
        { lines: ["set a = 2", "expect d = b * 2"], status: "passed" }
      ]);
    });

    it("marks a row's calculation over a calculated cell, whose value it does not know", () => {
      expect(sources(form, "form:tax:value")[0]).toContain(
        '\n  set items[0].qty = 2\n  expect items[0].tax = ""  # pick a value that makes "row.sub * 0.5" true'
      );
      expect(scaffold(form, "form:tax:value").note).toBe(PICK);
    });

    it("answers what it is calculated from before its own check is run", async () => {
      expect(await written(form, "form:b:validWhen")).toEqual([
        { lines: ["set flag = true", "set a = 1", "check", "expect no error on b"], status: "passed" },
        { lines: ["set flag = false", "set a = 1", "check", "expect error on b: rule"], status: "passed" }
      ]);
    });

    it("is no number to give a row limit", () => {
      const limit = sources(form, "form:pets:minRows");
      expect(limit).toHaveLength(1);
      expect(limit[0]).toContain('# pick answers that make "b" a limit above 0');
      expect(limit[0]).not.toContain("set b");
    });
  });

  describe("a row's calculation that reads no cell of its row", () => {
    it("answers a plain cell, since a row that holds no answer calculates nothing", async () => {
      const form = formOf([
        field("rate", "number"),
        grid([
          field("scan", "file"),
          field("tags", "checkboxes", undefined, { options: OPTIONS }),
          field("kind", "select", undefined, { options: OPTIONS }),
          field("fee", "number", { value: "rate * 2" }),
          field("seven", "number", { value: "7" }),
          field("points", "number", { value: 'if row.kind = "bronze" then 1 else 2' })
        ])
      ]);
      expect(await written(form, "form:fee:value")).toEqual([
        {
          lines: ["set rate = 2", 'set items[0].kind = "bronze"', "expect items[0].fee = 4"],
          status: "passed"
        }
      ]);
      expect(await written(form, "form:seven:value")).toEqual([
        { lines: ['set items[0].kind = "bronze"', "expect items[0].seven = 7"], status: "passed" }
      ]);
      // The cell answered is one the formula reads: the expected value is worked out with it.
      expect(await written(form, "form:points:value")).toEqual([
        { lines: ['set items[0].kind = "bronze"', "expect items[0].points = 1"], status: "passed" }
      ]);
    });

    it("marks the line where the row has no cell to answer", () => {
      const form = formOf([field("rate", "number"), grid([field("fee", "number", { value: "rate * 2" })])]);
      expect(sources(form, "form:fee:value")[0]).toContain(
        '\n  set rate = 2\n  expect items[0].fee = ""  # pick a value that makes "rate * 2" true'
      );
      expect(scaffold(form, "form:fee:value").note).toBe(PICK);
    });

    it("marks the line where the value turns on a default or on the rows themselves", () => {
      const form = formOf([
        grid([
          field("qty", "number"),
          field("kind", "text", { defaultValue: '"a"' }),
          field("x", "number", { value: 'if row.kind = "a" then row.qty else 9' }),
          field("y", "number", { value: "count(items)" })
        ])
      ]);
      expect(sources(form, "form:x:value")[0]).toContain('expect items[0].x = ""  # pick');
      expect(sources(form, "form:y:value")[0]).toContain('expect items[0].y = ""  # pick');
    });
  });

  describe("an answer the lines cannot be sure of", () => {
    it("marks a row's calculation over a field a show rule may hide", async () => {
      const rows = grid([field("t", "text"), field("x", "number", { value: "a + 1" })]);
      const own = formOf([field("on", "checkbox"), field("a", "number", { visibleWhen: "on" }), rows]);
      const [entry] = await written(own, "form:x:value");
      expect(entry!.lines).toEqual([
        "set a = 2",
        'set items[0].t = "x"',
        'expect items[0].x = ""  # pick a value that makes "a + 1" true'
      ]);
      expect(scaffold(own, "form:x:value").note).toBe(PICK);
      // The author's part: the field shown, and the value it then gives.
      const source = sources(own, "form:x:value")[0]!
        .replace("  set a", "  set on = true\n  set a")
        .replace('.x = ""', ".x = 3");
      expect((await run(own, [source]))[0]!.status).toBe("passed");
      // The rule of a container the field sits in hides it too.
      const box = {
        ...field("box", "container", { visibleWhen: "on" }),
        children: { content: [field("a", "number")] }
      };
      const within = formOf([field("on", "checkbox"), box, rows]);
      expect(sources(within, "form:x:value")[0]).toContain('expect items[0].x = ""  # pick');
      expect(scaffold(within, "form:x:value").note).toBe(PICK);
    });

    it("marks a row's calculation that a show rule may hide, by its own rule or its grid's", () => {
      const calculated = (rules: Record<string, unknown>): unknown =>
        field("x", "number", { value: "a + 1", ...rules });
      const own = grid([field("t", "text"), calculated({ visibleWhen: "on" })]);
      const whole = { ...grid([field("t", "text"), calculated({})]), rules: { visibleWhen: "on" } };
      for (const rows of [own, whole]) {
        const form = formOf([field("on", "checkbox"), field("a", "number"), rows]);
        expect(sources(form, "form:x:value")[0]).toContain('expect items[0].x = ""  # pick');
        expect(scaffold(form, "form:x:value").note).toBe(PICK);
      }
    });

    it("leaves the row answers to the author where a calculated total reads a grid's rows", async () => {
      const form = formOf([
        grid([field("qty", "number"), field("sub", "number", { value: "row.qty * 2" })]),
        field("total", "number", { value: 'sum(pluck(items, "sub"))' }),
        field("c", "text", { visibleWhen: "total > 5" })
      ]);
      expect(sources(form, "form:c:visibleWhen").map((source) => source.split("\n").slice(1))).toEqual([
        ['  # pick a value that makes "total > 5" true', "  expect c visible"],
        ['  # pick a value that makes "total > 5" false', "  expect c hidden"]
      ]);
      expect(scaffold(form, "form:c:visibleWhen").note).toBe(PICK);
      // Left as written, the counterpart passes on an empty grid; with a row answered, so does the case that holds.
      const [holds, fails] = sources(form, "form:c:visibleWhen");
      const answered = holds!.replace("  expect", "  set items[0].qty = 3\n  expect");
      expect((await run(form, [holds!, fails!, answered])).map((result) => result.status)).toEqual([
        "failed",
        "passed",
        "passed"
      ]);
    });
  });

  describe("a field with limits of its own", () => {
    const guarded = (
      type: string,
      configuration: Record<string, unknown>,
      extra: Record<string, unknown> = {}
    ): FormDefinition =>
      formOf([field("adult", "checkbox"), field("f", type, { validWhen: "adult" }, configuration)], extra);
    const RUN = ["passed", "passed"];
    const answersOf = async (form: FormDefinition) => {
      const entries = await written(form, "form:f:validWhen");
      return { set: entries.map((entry) => entry.lines[1]), status: entries.map((entry) => entry.status) };
    };

    it.each([
      ["a number's minimum", "number", { min: 18, max: 120 }, "18"],
      ["a number's minimum written as text", "number", { min: "18.5" }, "18.5"],
      ["a number's maximum", "number", { max: -5 }, "-5"],
      ["a date's minimum", "date", { min: "2027-01-01" }, '@"2027-01-01"'],
      ["a date's maximum", "date", { max: "2020-06-30" }, '@"2020-06-30"'],
      ["a text's minimum length", "text", { minLength: 3, maxLength: 5 }, '"xxx"'],
      ["a pattern the plain text matches", "textarea", { pattern: "[a-z]+" }, '"x"']
    ])("is answered inside %s", async (_name, type, configuration, literal) => {
      const form = guarded(type, configuration);
      expect(await answersOf(form)).toEqual({ set: [`set f = ${literal}`, `set f = ${literal}`], status: RUN });
      expect(scaffold(form, "form:f:validWhen").note).toBeUndefined();
    });

    it("is answered the same through a design system's type", async () => {
      const form = guarded("gcds-date", { min: "2027-01-01" }, { kinds: { "gcds-date": "date" } });
      expect((await answersOf(form)).status).toEqual(RUN);
    });

    it.each([
      ["a pattern the plain text does not match", { pattern: "[A-Z][0-9]+" }],
      ["a pattern the check does not run", { pattern: "(x+)+" }],
      ["a very long minimum", { minLength: 1e9 }]
    ])("is left to the author, marked, for %s", async (_name, configuration) => {
      const form = guarded("text", configuration);
      const { set } = await answersOf(form);
      expect(set).toEqual([
        'set f = ""  # pick a value that makes "adult" true',
        'set f = ""  # pick a value that makes "adult" false'
      ]);
      expect(scaffold(form, "form:f:validWhen").note).toBe(PICK);
    });

    it("passes once the author fills in what a pattern asks for", async () => {
      const form = guarded("text", { pattern: "[A-Z][0-9]+" });
      const filled = sources(form, "form:f:validWhen").map((source) => source.replace('f = ""', 'f = "A1"'));
      expect((await run(form, filled)).map((result) => result.status)).toEqual(RUN);
    });

    it("takes a value inside them where its own rule reads it, and marks one that cannot be", async () => {
      const own = (type: string, validWhen: string, configuration: Record<string, unknown>) =>
        formOf([field("f", type, { validWhen }, configuration)]);
      const top = own("number", "f != 5", { max: 5 });
      expect((await written(top, "form:f:validWhen")).map(({ lines, status }) => [lines[0], status])).toEqual([
        ["set f = 4", "passed"],
        ["set f = 5", "passed"]
      ]);
      const code = own("text", 'f != "AB123"', { minLength: 5 });
      expect((await written(code, "form:f:validWhen")).map(({ lines, status }) => [lines[0], status])).toEqual([
        ['set f = "xxxxx"', "passed"],
        ['set f = "AB123"', "passed"]
      ]);
      const below = own("number", "f >= 18", { min: 18 });
      expect(sources(below, "form:f:validWhen")[1]).toContain(
        '  set f = 17  # pick a value that makes "f >= 18" false\n  check'
      );
      expect(scaffold(below, "form:f:validWhen").note).toBe(PICK);
    });

    it("answers a row by a cell it can answer", async () => {
      const form = formOf([
        grid([
          field("ref", "text", undefined, { pattern: "[A-Z][0-9]+" }),
          field("age", "number", undefined, { min: 18 }),
          field("seven", "number", { value: "7" })
        ])
      ]);
      expect(await written(form, "form:seven:value")).toEqual([
        { lines: ["set items[0].age = 18", "expect items[0].seven = 7"], status: "passed" }
      ]);
    });
  });

  it("reads a design system's type as the base the definition's kinds map gives it", async () => {
    const form = formOf(
      [
        field("born", "gcds-date"),
        field("until", "gcds-date", { validWhen: 'born != "2020-01-01"' }),
        field("count", "acme-number"),
        field("next", "number", { value: "count + 1" })
      ],
      { kinds: { "gcds-date": "date", "acme-number": "number" } }
    );
    expect(await written(form, "form:until:validWhen")).toEqual([
      {
        lines: ['set born = @"2020-01-02"', 'set until = @"2026-01-01"', "check", "expect no error on until"],
        status: "passed"
      },
      {
        lines: ['set born = @"2020-01-01"', 'set until = @"2026-01-01"', "check", "expect error on until: rule"],
        status: "passed"
      }
    ]);
    expect(await written(form, "form:next:value")).toEqual([
      { lines: ["set count = 2", "expect next = count + 1"], status: "passed" }
    ]);
  });
});
