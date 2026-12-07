/**
 * Small forms and fills drawn from a seed, for the invariants held between the browser's runtime
 * and the kernel (`both-sides-invariants.test.ts`). A form mixes, at random, the features the two
 * have disagreed over: plain fields with constraints, the state rules and calculations over other
 * fields, the hidden-value behaviours, a repeating section and a data grid whose cells carry the
 * same rules written with `row.`, `rowIndex()` and `rowCount()`, totals over a section, and a text
 * box sharing a choice's key behind a `visibleWhen`. A fill is a list of steps through the
 * runtime's public API, answers that break a constraint among them.
 *
 * Kept out on purpose, as questions already open: `power()` (its last digit can differ between
 * engines), a formula reading a key no component owns, a choice with no usable options (it takes
 * any shape), a rule run on one side only (`run: "server"`), and anything reading `host.` or
 * `today()`. What the generated cases themselves found is kept out where a comment says so, each
 * pointing at its case under "known divergences" in the test file.
 */
import type { ComponentNode, ComponentRules, FormDefinition } from "../form-engine/core/schema/types.js";
import type { Answer, Step } from "./both-sides-harness.js";

export type Random = () => number;

/** A generator of numbers in [0, 1) from a seed (mulberry32): neighbouring seeds share nothing. */
export function randomFrom(seed: number): Random {
  let state = seed >>> 0;
  return () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let t = state;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export type Kind = "text" | "number" | "checkbox" | "select" | "radio";

/** A field of a generated form: where its answer lives and what may be written there. */
export interface GeneratedField {
  id: string;
  /** The answer's key: the component's `dataKey`, else its id. */
  key: string;
  kind: Kind;
  /** A choice's option values. */
  options: string[];
  /** The collection path of the section or grid the field is a cell of. */
  collection?: string;
}

export interface GeneratedCollection {
  path: string;
  type: "repeatingSection" | "dataGrid";
  /** How many rows the form opens with, as far as the generator knows. */
  opensWith: number;
  /** The most rows a grid may hold, when it says. */
  maxRows?: number;
}

export interface GeneratedForm {
  definition: FormDefinition;
  fields: GeneratedField[];
  collections: GeneratedCollection[];
}

export interface GeneratedCase {
  definition: FormDefinition;
  steps: Step[];
}

const KINDS: readonly Kind[] = ["text", "number", "number", "checkbox", "checkbox", "select", "radio"];
const OPTION_VALUES: readonly string[] = ["red", "blue", "green"];
const TEXTS: readonly string[] = ["a", "abc", "hello", "Teal", "x1", "42", "two words", "abcdefghijkl", "<b>"];
const NUMBERS: readonly number[] = [0, 1, 2, 3, 5, 10, -1, 2.5, 100];

/** How often a field of each kind is a calculation. */
const CALCULATES: Record<Kind, number> = { number: 0.3, text: 0.12, checkbox: 0.06, select: 0, radio: 0 };

const chance = (random: Random, odds: number): boolean => random() < odds;
const whole = (random: Random, from: number, to: number): number => from + Math.floor(random() * (to - from + 1));
const pick = <T>(random: Random, items: readonly T[]): T => items[Math.floor(random() * items.length)] as T;

/** Something a formula can read: a field by the name it has in the formula's scope. */
interface Readable {
  ref: string;
  kind: Kind;
  options: string[];
}

interface Scope {
  readables: Readable[];
  /** Whether the formula is a cell's, so `rowIndex()` and `rowCount()` mean something. */
  inRow: boolean;
  /** Whether a cell's calculation may read `rowIndex()` and `rowCount()`; its rules always may. */
  countsInCalculations?: boolean;
  /** The sections a form-level formula may total, each with the number cells it holds. */
  totals: Array<{ path: string; cells: string[] }>;
}

function atom(random: Random, scope: Scope): string {
  if (scope.inRow && chance(random, 0.25)) {
    return pick(random, [
      `rowIndex() = ${whole(random, 1, 3)}`,
      "rowIndex() > 1",
      `rowCount() >= ${whole(random, 1, 3)}`,
      "rowIndex() = rowCount()",
      `rowCount() = ${whole(random, 1, 3)}`
    ]);
  }
  if (scope.totals.length > 0 && chance(random, 0.2)) {
    const total = pick(random, scope.totals);
    const cell = total.cells.length > 0 ? pick(random, total.cells) : undefined;
    return cell !== undefined && chance(random, 0.7)
      ? pick(random, [
          `sum(pluck(${total.path}, "${cell}")) > ${whole(random, 1, 10)}`,
          `count(pluck(${total.path}, "${cell}")) >= ${whole(random, 1, 2)}`
        ])
      : `count(${total.path}) >= ${whole(random, 1, 3)}`;
  }
  if (scope.readables.length === 0) {
    return scope.inRow ? `rowIndex() <= ${whole(random, 1, 2)}` : pick(random, ["true", "false"]);
  }
  const { ref, kind, options } = pick(random, scope.readables);
  if (kind === "checkbox") {
    return pick(random, [ref, `${ref} = true`, `not(${ref})`, `${ref} != true`, `${ref} = false`]);
  }
  if (kind === "number") {
    const k = pick(random, [0, 1, 2, 5]);
    return pick(random, [`${ref} > ${k}`, `${ref} >= ${k}`, `${ref} < ${k}`, `${ref} = ${k}`, `${ref} != null`]);
  }
  if (kind === "text") {
    return pick(random, [`${ref} = "abc"`, `not(empty(${ref}))`, `empty(${ref})`, `len(${ref}) > 2`, `${ref} != "a"`]);
  }
  const option = pick(random, options);
  return pick(random, [`${ref} = "${option}"`, `${ref} != "${option}"`, `empty(${ref})`, `not(empty(${ref}))`]);
}

function condition(random: Random, scope: Scope): string {
  const first = atom(random, scope);
  const roll = random();
  if (roll < 0.2) {
    return `${first} and ${atom(random, scope)}`;
  }
  if (roll < 0.35) {
    return `${first} or ${atom(random, scope)}`;
  }
  if (roll < 0.42) {
    return `not(${first})`;
  }
  return first;
}

/** A check on the field's own answer (`component`), sometimes against another field. */
function validity(random: Random, kind: Kind, options: readonly string[], scope: Scope): string {
  if (chance(random, 0.3)) {
    return condition(random, scope);
  }
  if (kind === "number") {
    const other = scope.readables.filter((readable) => readable.kind === "number");
    if (other.length > 0 && chance(random, 0.4)) {
      return `component ${pick(random, ["<=", ">=", "!="])} ${pick(random, other).ref}`;
    }
    return `component ${pick(random, ["<=", ">=", "!=", "<"])} ${pick(random, [0, 2, 5, 10])}`;
  }
  if (kind === "text") {
    return pick(random, ['component != "abc"', "len(component) <= 4", 'not(contains(component, "x"))']);
  }
  if (kind === "checkbox") {
    return "component = true";
  }
  return `component != "${pick(random, options)}"`;
}

function numberOperand(random: Random, scope: Scope): string {
  const numbers = scope.readables.filter((readable) => readable.kind === "number");
  if (scope.inRow && chance(random, 0.2)) {
    return pick(random, ["rowIndex()", "rowCount()"]);
  }
  return numbers.length > 0 && chance(random, 0.85)
    ? pick(random, numbers).ref
    : String(pick(random, [0, 1, 2, 3, 10]));
}

/** A calculation of a field of this kind. */
function calculation(random: Random, kind: Kind, given: Scope): string {
  const scope = { ...given, inRow: given.inRow && given.countsInCalculations === true };
  if (kind === "checkbox") {
    return condition(random, scope);
  }
  if (kind === "text") {
    const texts = scope.readables.filter((readable) => readable.kind !== "checkbox" && readable.kind !== "number");
    const text = texts.length > 0 ? pick(random, texts).ref : '"none"';
    return pick(random, [
      `upper(${text})`,
      `concat(${text}, "-", ${text})`,
      `if ${condition(random, scope)} then "yes" else "no"`,
      `if ${condition(random, scope)} then ${text}`
    ]);
  }
  if (!scope.inRow && scope.totals.length > 0 && chance(random, 0.6)) {
    const total = pick(random, scope.totals);
    if (total.cells.length > 0 && chance(random, 0.8)) {
      const list = `pluck(${total.path}, "${pick(random, total.cells)}")`;
      return pick(random, [`sum(${list})`, `sum(${list})`, `max(${list})`, `min(${list})`, `count(${list})`]);
    }
    return `count(${total.path})`;
  }
  const a = numberOperand(random, scope);
  const b = numberOperand(random, scope);
  return pick(random, [
    `${a} * ${whole(random, 2, 10)}`,
    `${a} + ${b}`,
    `${a} - ${b}`,
    `${a} * ${b}`,
    `${a} / ${b}`,
    `coalesce(${a}, 0) + 1`,
    `round(${a} / 3)`,
    `if ${condition(random, scope)} then ${a} else ${b}`,
    `if ${condition(random, scope)} then ${a}`
  ]);
}

interface Planned extends GeneratedField {
  /** The field is written by hand: the "other" text box and its choice, whose rules are fixed. */
  fixed?: ComponentNode;
}

function plan(random: Random, prefix: string, count: number, collection: string | undefined): Planned[] {
  const fields: Planned[] = [];
  for (let at = 0; at < count; at += 1) {
    const kind = pick(random, KINDS);
    const id = `${prefix}${at}`;
    const options = kind === "select" || kind === "radio" ? OPTION_VALUES.slice(0, whole(random, 1, 3)) : [];
    fields.push({ id, key: id, kind, options, ...(collection !== undefined ? { collection } : {}) });
  }
  return fields;
}

/**
 * "Other, please specify": a choice, a tick, and a text box that shares the choice's key and
 * shows while the tick is set. The text box's own checks apply to the key only while it shows.
 */
function otherPattern(random: Random, prefix: string, collection: string | undefined): Planned[] {
  const pickId = `${prefix}pick`;
  const allowId = `${prefix}allow`;
  const kind: Kind = chance(random, 0.5) ? "radio" : "select";
  const options = OPTION_VALUES.slice(0, whole(random, 1, 3));
  const inside = collection !== undefined ? { collection } : {};
  return [
    {
      id: allowId,
      key: allowId,
      kind: "checkbox",
      options: [],
      ...inside,
      fixed: { id: allowId, type: "checkbox", configuration: { label: "Something else?" } }
    },
    {
      id: pickId,
      key: pickId,
      kind,
      options,
      ...inside,
      fixed: {
        id: pickId,
        type: kind,
        configuration: {
          label: "Choice",
          ...(chance(random, 0.2) ? { required: true } : {}),
          options: options.map((value) => ({ value, label: value }))
        }
      }
    },
    {
      id: `${prefix}other`,
      key: pickId,
      kind: "text",
      options,
      ...inside,
      fixed: {
        id: `${prefix}other`,
        type: "text",
        configuration: {
          label: "Other",
          dataKey: pickId,
          // In a row the text box carries no check of its own: the browser does not apply one
          // there (see "known divergences" in both-sides-invariants.test.ts).
          ...(collection === undefined && chance(random, 0.6) ? { maxLength: whole(random, 3, 6) } : {}),
          ...(collection === undefined && chance(random, 0.4) ? { pattern: "[A-Za-z ]+" } : {})
        },
        rules: { visibleWhen: collection !== undefined ? `row.${allowId} = true` : `${allowId} = true` }
      }
    }
  ];
}

function configurationOf(random: Random, field: Planned, strict: number): Record<string, unknown> {
  const configuration: Record<string, unknown> = { label: field.id.toUpperCase() };
  if (chance(random, 0.25 * strict)) {
    configuration.required = true;
  }
  if (field.kind === "text") {
    if (chance(random, 0.3 * strict)) {
      configuration.maxLength = whole(random, 3, 8);
    }
    if (chance(random, 0.15 * strict)) {
      configuration.minLength = 2;
    }
    if (chance(random, 0.2 * strict)) {
      configuration.pattern = pick(random, ["[a-z]+", "[A-Za-z ]+", "\\d+"]);
    }
  } else if (field.kind === "number") {
    if (chance(random, 0.3 * strict)) {
      configuration.min = pick(random, [0, 1, 2]);
    }
    if (chance(random, 0.3 * strict)) {
      configuration.max = pick(random, [3, 5, 10]);
    }
  } else if (field.kind !== "checkbox") {
    configuration.options = field.options.map((value) => ({ value, label: value }));
  }
  return configuration;
}

interface Odds {
  /** Scales the odds of what refuses an answer: a constraint, `requiredWhen`, `validWhen`. */
  strict: number;
  /** Whether the field may be hidden by a rule or a setting of its own. */
  hides: boolean;
  /** Whether the field may ask to be required or validated while hidden. */
  asksWhileHidden: boolean;
}

/** The field's node: its constraints, and each rule with its own odds, read from `scope`. */
function nodeOf(random: Random, field: Planned, scope: Scope, odds: Odds): ComponentNode {
  if (field.fixed !== undefined) {
    return field.fixed;
  }
  const { strict } = odds;
  const configuration = configurationOf(random, field, strict);
  const rules: ComponentRules = {};
  if (chance(random, CALCULATES[field.kind])) {
    rules.value = calculation(random, field.kind, scope);
  }
  if (odds.hides && chance(random, 0.3)) {
    rules.visibleWhen = condition(random, scope);
    const behaviour = random();
    if (behaviour < 0.2) {
      configuration.hiddenValueBehavior = "retain";
    } else if (behaviour < 0.35) {
      configuration.hiddenValueBehavior = "clear";
    } else if (behaviour < 0.4) {
      configuration.hiddenValueBehavior = "exclude-from-submission";
    }
    if (odds.asksWhileHidden && chance(random, 0.08)) {
      configuration.hiddenRequiredBehavior = "required";
    }
    // Validated while hidden only where the hidden answer is sent: the browser checks one it
    // leaves out or clears, which the kernel never sees (see "known divergences").
    if (odds.asksWhileHidden && chance(random, 0.08) && (behaviour < 0.2 || behaviour >= 0.4)) {
      configuration.hiddenValidationBehavior = "validate";
    }
  } else if (odds.hides && chance(random, 0.04)) {
    configuration.hidden = true;
  }
  if (chance(random, 0.08)) {
    rules.enabledWhen = condition(random, scope);
  }
  if (chance(random, 0.08)) {
    rules.readonlyWhen = condition(random, scope);
  }
  if (chance(random, 0.18 * strict)) {
    rules.requiredWhen = condition(random, scope);
  }
  if (chance(random, 0.18 * strict)) {
    rules.validWhen = validity(random, field.kind, field.options, scope);
  }
  return {
    id: field.id,
    type: field.kind,
    configuration,
    ...(Object.keys(rules).length > 0 ? { rules } : {})
  };
}

const readableOf = (field: GeneratedField, prefix: string): Readable => ({
  ref: `${prefix}${field.key}`,
  kind: field.kind,
  options: field.options
});

/** One key once, as the choice reads it: the "other" text box shares its choice's key. */
function uniqueByRef(readables: Readable[]): Readable[] {
  const seen = new Set<string>();
  return readables.filter((readable) => !seen.has(readable.ref) && seen.add(readable.ref).size > 0);
}

export function generateForm(random: Random): GeneratedForm {
  // Half the forms refuse little, so that as many fills are accepted and stored as are refused.
  const strict = chance(random, 0.5) ? 0.25 : 1;
  const top: Planned[] = plan(random, "a", whole(random, 2, 5), undefined);
  if (chance(random, 0.25)) {
    top.push(...otherPattern(random, "", undefined));
  }
  const collections: Array<GeneratedCollection & { cells: Planned[]; node: ComponentNode }> = [];
  const wanted: Array<{ path: string; type: "repeatingSection" | "dataGrid"; prefix: string }> = [];
  if (chance(random, 0.55)) {
    wanted.push({ path: "items", type: "repeatingSection", prefix: "i" });
  }
  if (chance(random, 0.45)) {
    wanted.push({ path: "lines", type: "dataGrid", prefix: "g" });
  }
  for (const { path, type, prefix } of wanted) {
    const cells = plan(random, prefix, whole(random, 1, 4), path);
    if (chance(random, 0.2)) {
      cells.push(...otherPattern(random, prefix, path));
    }
    collections.push({ path, type, opensWith: 0, cells, node: { id: path, type, configuration: {} } });
  }
  // Totals over a section, placed before or after it in the document: a number worked out from
  // its rows, which the fields after it may read.
  const totals = collections.map((collection) => ({
    path: collection.path,
    cells: collection.cells.filter((cell) => cell.kind === "number" && cell.fixed === undefined).map((cell) => cell.key)
  }));

  // The top-level order: the plain fields, with each collection dropped in somewhere among them.
  const order: Array<Planned | (typeof collections)[number]> = [...top];
  for (const collection of collections) {
    order.splice(whole(random, 0, order.length), 0, collection);
  }

  const children: ComponentNode[] = [];
  const before: Readable[] = [];
  const everyTop = uniqueByRef(top.map((field) => readableOf(field, "")));
  for (const entry of order) {
    if ("cells" in entry) {
      const rowBefore: Readable[] = [];
      const everyCell = uniqueByRef(entry.cells.map((cell) => readableOf(cell, "row.")));
      // Either the row's calculations read `rowIndex()` and `rowCount()` or its cells may be
      // hidden, not both: over a row whose every answer is hidden the browser's calculations
      // count it and the kernel's do not (see "known divergences" in both-sides-invariants.test.ts).
      const counts = chance(random, 0.5);
      // A section hidden as a whole posts no row, so a cell in it never asks to be checked while
      // hidden: the browser would, over rows the kernel is not sent (see "known divergences").
      const sectionHides = chance(random, 0.1);
      const content = entry.cells.map((cell) => {
        // A cell reads the cells before it in its row and the form's fields; now and then any
        // cell of the row, which is how a calculation cycle comes about.
        const reads = chance(random, 0.1) ? everyCell : rowBefore;
        const outer = chance(random, 0.5) ? everyTop : [];
        const scope = {
          readables: uniqueByRef([...reads, ...outer]),
          inRow: true,
          countsInCalculations: counts,
          totals: []
        };
        const node = nodeOf(random, cell, scope, { strict, hides: !counts, asksWhileHidden: !sectionHides });
        rowBefore.push(readableOf(cell, "row."));
        return node;
      });
      const configuration: Record<string, unknown> = { label: entry.path };
      if (entry.type === "dataGrid") {
        const minRows = chance(random, 0.4) ? whole(random, 1, 2) : 0;
        if (minRows > 0) {
          configuration.minRows = minRows;
        }
        const maxRows = chance(random, 0.4) ? minRows + whole(random, 0, 2) : undefined;
        if (maxRows !== undefined && maxRows > 0) {
          configuration.maxRows = maxRows;
          entry.maxRows = maxRows;
        }
        const initialRows = chance(random, 0.5) ? whole(random, 0, 2) : undefined;
        if (initialRows !== undefined) {
          configuration.initialRows = initialRows;
        }
        entry.opensWith = Math.max(minRows, Math.min(initialRows ?? 1, entry.maxRows ?? 500));
      }
      const rules: ComponentRules = {};
      if (sectionHides) {
        rules.visibleWhen = condition(random, { readables: before, inRow: false, totals: [] });
        if (chance(random, 0.3)) {
          configuration.hiddenValueBehavior = pick(random, ["retain", "clear"]);
        }
      }
      children.push({
        id: entry.path,
        type: entry.type,
        configuration,
        ...(Object.keys(rules).length > 0 ? { rules } : {}),
        collection:
          entry.type === "dataGrid"
            ? { collectionPath: entry.path }
            : { itemFields: [...new Set(entry.cells.map((cell) => cell.key))] },
        children: { content }
      });
    } else {
      // A form's field reads the fields before it; now and then any field, a later one included.
      const reads = chance(random, 0.12) ? everyTop : before;
      const scope = { readables: reads, inRow: false, totals };
      children.push(nodeOf(random, entry, scope, { strict, hides: true, asksWhileHidden: true }));
      if (!before.some((readable) => readable.ref === entry.key)) {
        before.push(readableOf(entry, ""));
      }
    }
  }

  return {
    definition: {
      id: "f",
      version: "1",
      schemaVersion: "1",
      root: { id: "root", type: "form", configuration: {}, children: { content: children } }
    },
    fields: [...top, ...collections.flatMap((collection) => collection.cells)].map(
      ({ id, key, kind, options, collection }) => ({
        id,
        key,
        kind,
        options,
        ...(collection !== undefined ? { collection } : {})
      })
    ),
    collections: collections.map(({ path, type, opensWith, maxRows }) => ({
      path,
      type,
      opensWith,
      ...(maxRows !== undefined ? { maxRows } : {})
    }))
  };
}

/** An answer of the field's kind: usually one the field can hold, sometimes one over a limit. */
export function answerFor(random: Random, field: GeneratedField): Answer {
  if (field.kind === "checkbox") {
    return chance(random, 0.65);
  }
  if (field.kind === "number") {
    return pick(random, NUMBERS);
  }
  if (field.kind === "text") {
    // The "other" text box writes the choice's key: an option's value as often as free text.
    return field.options.length > 0 && chance(random, 0.4) ? pick(random, field.options) : pick(random, TEXTS);
  }
  return chance(random, 0.9) ? pick(random, field.options) : "purple";
}

export function generateSteps(random: Random, form: GeneratedForm): Step[] {
  const steps: Step[] = [];
  const rows = new Map(form.collections.map((collection) => [collection.path, collection.opensWith]));
  const pathOf = (field: GeneratedField): string => {
    if (field.collection === undefined) {
      return field.key;
    }
    const count = rows.get(field.collection) ?? 0;
    const most = form.collections.find((collection) => collection.path === field.collection)?.maxRows;
    // Mostly a row that is there; now and then the next one, which the write itself makes. Never
    // a row past a grid's `maxRows`: Add stops there, and past it the two sides list different
    // errors beside `rows.max` (see "known divergences" in both-sides-invariants.test.ts).
    const next = count === 0 || chance(random, 0.08) ? count : whole(random, 0, count - 1);
    const row = most !== undefined ? Math.min(next, most - 1) : next;
    rows.set(field.collection, Math.max(count, row + 1));
    return `${field.collection}[${row}].${field.key}`;
  };
  const length = whole(random, 3, 12);
  for (let at = 0; at < length; at += 1) {
    const roll = random();
    const collection = form.collections.length > 0 ? pick(random, form.collections) : undefined;
    if (collection !== undefined && roll < 0.22) {
      steps.push({ do: "addRow", at: collection.path });
      rows.set(collection.path, (rows.get(collection.path) ?? 0) + 1);
    } else if (collection !== undefined && roll < 0.26 && (rows.get(collection.path) ?? 0) > 0) {
      const count = rows.get(collection.path) ?? 0;
      steps.push({ do: "removeRow", at: collection.path, row: whole(random, 0, count - 1) });
      rows.set(collection.path, count - 1);
    } else if (roll < 0.32) {
      steps.push({ do: "clear", path: pathOf(pick(random, form.fields)) });
    } else if (roll < 0.45) {
      const values: Record<string, Answer> = {};
      for (let n = whole(random, 2, 3); n > 0; n -= 1) {
        const field = pick(random, form.fields);
        values[pathOf(field)] = answerFor(random, field);
      }
      steps.push({ do: "setValues", values });
    } else {
      const field = pick(random, form.fields);
      steps.push({ do: "set", path: pathOf(field), value: answerFor(random, field) });
    }
  }
  return steps;
}

/** A form the generator keeps (see {@link hidesThroughCalculation}) and a fill of it. */
export function generateCase(random: Random): GeneratedCase {
  let form = generateForm(random);
  while (hidesThroughCalculation(form.definition)) {
    form = generateForm(random);
  }
  return { definition: form.definition, steps: generateSteps(random, form) };
}

/** A field as the definition writes it: its id, the key its answer lives at, its type and a choice's options. */
export interface Cell {
  id: string;
  key: string;
  type: string;
  options: string[];
}

export function cellOf(node: ComponentNode): Cell {
  const configuration = (node.configuration ?? {}) as { dataKey?: unknown; options?: unknown };
  const options = Array.isArray(configuration.options)
    ? configuration.options.map((option: { value?: unknown }) => String(option.value))
    : [];
  return {
    id: node.id,
    key: typeof configuration.dataKey === "string" ? configuration.dataKey : node.id,
    type: node.type,
    options
  };
}

/** Whether `id` is read by name anywhere in `node`'s rules or settings (a formula, a `pluck`, a shared key). */
function mentions(node: ComponentNode, id: string): boolean {
  return named(JSON.stringify([node.rules ?? {}, node.configuration ?? {}, node.children ?? {}]), id);
}

/** Whether `text` holds `id` as a whole name. */
export function named(text: string, id: string): boolean {
  return new RegExp(`(^|[^A-Za-z0-9_])${id}([^A-Za-z0-9_]|$)`).test(text);
}

/** The definition with the form's children replaced. */
function withChildren(definition: FormDefinition, content: ComponentNode[]): FormDefinition {
  return { ...definition, root: { ...definition.root, children: { content } } };
}

/** Every definition one removal smaller: a component nothing else reads, a rule, a setting. */
function smallerDefinitions(definition: FormDefinition, steps: readonly Step[]): FormDefinition[] {
  const out: FormDefinition[] = [];
  const top = definition.root.children?.content ?? [];
  // A field a step still writes stays: a write at a key no field holds is no honest fill.
  const written = JSON.stringify(steps);
  const unwritten = (node: ComponentNode): boolean => !named(written, cellOf(node).key) && !named(written, node.id);
  const replaced = (at: number, node: ComponentNode | undefined): FormDefinition =>
    withChildren(definition, [...top.slice(0, at), ...(node ? [node] : []), ...top.slice(at + 1)]);
  const smallerNodes = (node: ComponentNode): ComponentNode[] => {
    const nodes: ComponentNode[] = [];
    for (const rule of Object.keys(node.rules ?? {})) {
      const rules = Object.fromEntries(Object.entries(node.rules ?? {}).filter(([name]) => name !== rule));
      const bare: ComponentNode = { ...node };
      delete bare.rules;
      nodes.push(Object.keys(rules).length > 0 ? { ...bare, rules } : bare);
    }
    const configuration = (node.configuration ?? {}) as Record<string, unknown>;
    for (const setting of Object.keys(configuration)) {
      // A choice keeps its options and a field its key: without them it is another field.
      if (setting !== "label" && setting !== "options" && setting !== "dataKey") {
        nodes.push({
          ...node,
          configuration: Object.fromEntries(Object.entries(configuration).filter(([name]) => name !== setting))
        });
      }
    }
    return nodes;
  };
  top.forEach((node, at) => {
    const others = top.filter((other) => other !== node);
    const cells = node.children?.content ?? [];
    if (
      unwritten(node) &&
      cells.every(unwritten) &&
      ![node, ...cells].some((each) => others.some((other) => mentions(other, each.id)))
    ) {
      out.push(replaced(at, undefined));
    }
    cells.forEach((cell, cellAt) => {
      const rest = cells.filter((other) => other !== cell);
      if (unwritten(cell) && ![...others, ...rest].some((other) => mentions(other, cell.id))) {
        out.push(replaced(at, { ...node, children: { content: rest } }));
      }
      for (const smaller of smallerNodes(cell)) {
        out.push(
          replaced(at, {
            ...node,
            children: { content: [...cells.slice(0, cellAt), smaller, ...cells.slice(cellAt + 1)] }
          })
        );
      }
    });
    for (const smaller of smallerNodes(node)) {
      out.push(replaced(at, smaller));
    }
  });
  return out;
}

/** The most forms and fills a shrink tries before it hands back what it has. */
const SHRINK_BUDGET = 600;

/**
 * Takes steps, then components, rules and settings away, one at a time, while `check` still finds
 * something wrong (a form the browser will not open counts as nothing wrong).
 */
export async function shrink(
  check: (definition: FormDefinition, steps: readonly Step[]) => Promise<string | undefined>,
  definition: FormDefinition,
  steps: readonly Step[]
): Promise<{ definition: FormDefinition; steps: readonly Step[] }> {
  let spent = 0;
  const fails = async (candidate: FormDefinition, fill: readonly Step[]): Promise<boolean> => {
    spent += 1;
    try {
      return (await check(candidate, fill)) !== undefined;
    } catch {
      return false;
    }
  };
  let shrunk = true;
  while (shrunk && spent < SHRINK_BUDGET) {
    shrunk = false;
    for (let at = steps.length - 1; at >= 0 && spent < SHRINK_BUDGET; at -= 1) {
      const fewer = [...steps.slice(0, at), ...steps.slice(at + 1)];
      if (await fails(definition, fewer)) {
        steps = fewer;
        shrunk = true;
      }
    }
    for (const smaller of smallerDefinitions(definition, steps)) {
      if (spent >= SHRINK_BUDGET) {
        break;
      }
      if (await fails(smaller, steps)) {
        definition = smaller;
        shrunk = true;
        break;
      }
    }
  }
  return { definition, steps };
}

/** A field of the form or a cell of a section, with the section it is a cell of. */
export interface Member {
  node: ComponentNode;
  cell: Cell;
  within?: ComponentNode;
}

export function membersOf(definition: FormDefinition): Member[] {
  return (definition.root.children?.content ?? []).flatMap((node): Member[] =>
    node.collection === undefined
      ? [{ node, cell: cellOf(node) }]
      : (node.children?.content ?? []).map((inner) => ({ node: inner, cell: cellOf(inner), within: node }))
  );
}

export const pathOf = (section: ComponentNode): string => section.collection?.collectionPath ?? section.id;

/**
 * Every member whose answer can move whether `member` shows: the ones its `visibleWhen` (and its
 * section's) names, and through those the ones their calculations and visibility name in turn. A
 * section's path names all its cells, and so does `rowIndex()` or `rowCount()` in a cell's
 * formula, since which rows count turns on which hold an answer. `calculated` holds the ones
 * reached by way of a calculation or a calculated answer.
 */
function movers(members: readonly Member[], member: Member): { all: Set<Member>; calculated: Set<Member> } {
  const all = new Set<Member>();
  const calculated = new Set<Member>();
  interface Formula {
    text: string;
    within: ComponentNode | undefined;
    calculation: boolean;
  }
  const formulasOf = (each: Member, calculation: boolean, value: boolean): Formula[] => [
    ...[each.node.rules?.visibleWhen, each.within?.rules?.visibleWhen]
      .filter((rule) => rule !== undefined)
      .map((rule) => ({ text: JSON.stringify(rule), within: each.within, calculation })),
    ...(value && each.node.rules?.value !== undefined
      ? [{ text: JSON.stringify(each.node.rules.value), within: each.within, calculation: true }]
      : [])
  ];
  const pending = formulasOf(member, member.node.rules?.value !== undefined, false);
  for (let formula = pending.pop(); formula !== undefined; formula = pending.pop()) {
    const { text, within, calculation } = formula;
    const countsRows = /row(Index|Count)\(\)/.test(text);
    for (const other of members) {
      const read =
        named(text, other.cell.key) ||
        (other.within !== undefined && named(text, pathOf(other.within))) ||
        (countsRows && other.within !== undefined && other.within === within);
      const through = calculation || other.node.rules?.value !== undefined;
      const reached = through ? calculated : all;
      if (read && !reached.has(other)) {
        reached.add(other);
        all.add(other);
        pending.push(...formulasOf(other, through, true));
      }
    }
  }
  return { all, calculated };
}

/**
 * The members a forged answer for could feed a loop: a field whose showing turns on its own
 * answer (through its rule, a calculation or a row count), and everything such a field reads.
 * A loop can settle more than one way, and the answers a fold is first handed pick the way, on
 * both sides, so a forged answer there is not one the kernel can be held to ignore (see "known
 * divergences" for one written out).
 */
export function loopFed(members: readonly Member[]): Set<Member> {
  const fed = new Set<Member>();
  for (const member of members) {
    const moved = movers(members, member).all;
    if (moved.has(member)) {
      moved.forEach((other) => fed.add(other));
    }
  }
  return fed;
}

/**
 * Whether a calculation of the form reads its own result, straight or through other
 * calculations. Neither side finds such a loop through a row when the form is opened, only when
 * an answer wakes it, and a forged row can: the kernel then refuses the submission, in a hidden
 * section too (see "known divergences").
 */
export function calculationLoops(members: readonly Member[]): boolean {
  const reads = (member: Member): Member[] => {
    const text = JSON.stringify(member.node.rules?.value ?? "");
    return members.filter(
      (other) => named(text, other.cell.key) || (other.within !== undefined && named(text, pathOf(other.within)))
    );
  };
  return members.some((member) => {
    const found = new Set<Member>();
    const pending = reads(member);
    for (let other = pending.pop(); other !== undefined; other = pending.pop()) {
      if (!found.has(other)) {
        found.add(other);
        pending.push(...reads(other));
      }
    }
    return member.node.rules?.value !== undefined && found.has(member);
  });
}

/**
 * Whether some field's showing turns on its own answer by way of a calculation or a calculated
 * answer (a section of calculated cells shown while a count of its own rows is nought). The
 * kernel finds such a fold unsettled; the browser posts one of the views it passed through (see
 * "known divergences" in both-sides-invariants.test.ts), so no such form is generated.
 */
export function hidesThroughCalculation(definition: FormDefinition): boolean {
  const members = membersOf(definition);
  return members.some((member) => movers(members, member).calculated.has(member));
}
