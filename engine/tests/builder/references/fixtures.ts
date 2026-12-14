/**
 * The definitions the reference index's differential tests run over: every form definition the
 * repository keeps as a fixture (found by walking the fixture folders for JSON holding a `root`
 * component), and definitions made by a seeded generator that puts every kind of reference in
 * every shape the readers know — data keys, scoping containers, repeating sections and grids,
 * rules with row keys, `pluck`, backticks and unparsed formulas, journeys with nodes of their
 * own, PDF layouts of both kinds, translations, print slots and test scenarios. A failing run
 * reproduces from its seed (`DATUM_FUZZ_SEED` moves the generated ones off their fixed seeds:
 * see `../../fuzz-seed.ts`).
 */
import { readdirSync, readFileSync, statSync } from "node:fs";
import { dirname, join, relative } from "node:path";
import { fileURLToPath } from "node:url";

import { sourceHash } from "../../../form-engine/core/localization/translations.js";
import * as agentForms from "../../fixtures/agent-form.js";
import * as coverageForms from "../../fixtures/coverage-forms.js";
import * as coverageOtherForms from "../../fixtures/coverage-other-forms.js";
import * as featureCoverageForms from "../../fixtures/feature-coverage-forms.js";
import * as presentationForm from "../../fixtures/presentation-form.js";
import { fixtureWithTests } from "../../form-tests/fixtures/form-tests-fixture.js";
import { FRESH_SEED, runsOf, seedFor } from "../../fuzz-seed.js";
import type { ComponentNode, FormDefinition } from "../../../form-engine/core/schema/types.js";

/** A small LCG: the same seed gives the same numbers. */
export function lcg(seed: number): () => number {
  let state = seed >>> 0 || 1;
  return () => {
    state = (Math.imul(state, 1664525) + 1013904223) >>> 0;
    return state / 4294967296;
  };
}

export interface Rng {
  next(): number;
  int(max: number): number;
  pick<T>(items: readonly T[]): T;
  chance(p: number): boolean;
}

export function rng(seed: number): Rng {
  const next = lcg(seed);
  return {
    next,
    int: (max) => Math.floor(next() * max),
    pick: (items) => items[Math.floor(next() * items.length)]!,
    chance: (p) => next() < p
  };
}

const REPO = join(dirname(fileURLToPath(import.meta.url)), "..", "..", "..", "..");

/** The folders the repository keeps form definitions in. */
const FIXTURE_DIRS = [
  "engine/tests",
  "engine/print-fixtures",
  "engine/feature-coverage",
  "packages",
  "site/docs/public/forms",
  "integrations",
  "bindings",
  "examples"
];

function walk(dir: string, out: string[]): void {
  let entries: string[];
  try {
    entries = readdirSync(dir);
  } catch {
    return;
  }
  for (const entry of entries) {
    if (
      entry === "node_modules" ||
      entry === "dist" ||
      entry === "build" ||
      entry === "target" ||
      entry.startsWith(".")
    ) {
      continue;
    }
    const full = join(dir, entry);
    const stat = statSync(full);
    if (stat.isDirectory()) {
      walk(full, out);
    } else if (entry.endsWith(".json") && stat.size < 4_000_000) {
      out.push(full);
    }
  }
}

function isDefinition(value: unknown): value is FormDefinition {
  const record = value as { root?: { id?: unknown; type?: unknown } | null } | null;
  return (
    typeof value === "object" &&
    value !== null &&
    !Array.isArray(value) &&
    typeof record!.root === "object" &&
    record!.root !== null &&
    typeof record!.root.id === "string" &&
    typeof record!.root.type === "string"
  );
}

/** Every definition found in `value`, itself or nested (a golden file holds many). */
function definitionsIn(value: unknown, out: FormDefinition[], depth = 0): void {
  if (depth > 8 || typeof value !== "object" || value === null) {
    return;
  }
  if (isDefinition(value)) {
    out.push(value);
    return;
  }
  for (const item of Array.isArray(value) ? value : Object.values(value)) {
    definitionsIn(item, out, depth + 1);
  }
}

let repoCache: Array<{ name: string; definition: FormDefinition }> | undefined;

/**
 * A renderer's name in a placeholder, in either spelling: the `$` names (`{{$page}}`, `{{$row.qty}}`)
 * and the bare words they were spelt with before (`{{page}}`, `{{row.qty}}`, `{{host.x}}`). The
 * frozen legacy oracles read the old words as the renderer's and a `$` name as a field's; the
 * code under test reads a bare name as a field's and a `$` name as the renderer's (#92), so the
 * two disagree on both by design.
 */
const RENDERER_PLACEHOLDER =
  /\{\{\s*(?:\$[^{}]*?|page|pages|pageNumber|pageCount|rowNumber|rowIndex|rowCount|title|date|(?:host|receipt|row|ancestor)\.[^{}]*?)\s*\}\}/g;

/**
 * `value` with every placeholder naming one of the renderer's names taken out of each of its
 * strings ({@link RENDERER_PLACEHOLDER}), so the differentials hold the code under test to the
 * oracles on the placeholders whose meaning did not change: those that read a field. A string
 * with no such placeholder, and so every formula, stays as it is.
 */
export function withoutRendererPlaceholders<T>(value: T): T {
  if (typeof value === "string") {
    return value.replace(RENDERER_PLACEHOLDER, "") as T;
  }
  if (Array.isArray(value)) {
    const next = value.map((item) => withoutRendererPlaceholders(item));
    return (next.some((item, at) => item !== value[at]) ? next : value) as T;
  }
  if (value !== null && typeof value === "object") {
    const entries: Array<[string, unknown]> = [];
    let changed = false;
    for (const [key, item] of Object.entries(value as Record<string, unknown>)) {
      const next = withoutRendererPlaceholders(item);
      changed = changed || next !== item;
      entries.push([key, next]);
    }
    return (changed ? Object.fromEntries(entries) : value) as T;
  }
  return value;
}

/** The repository's fixture definitions, each named by its file (and its place in the file). */
export function repositoryDefinitions(): Array<{ name: string; definition: FormDefinition }> {
  if (repoCache) {
    return repoCache;
  }
  const files: string[] = [];
  for (const dir of FIXTURE_DIRS) {
    walk(join(REPO, dir), files);
  }
  const found: Array<{ name: string; definition: FormDefinition }> = [];
  const seen = new Set<string>();
  for (const file of files.sort()) {
    let parsed: unknown;
    try {
      parsed = JSON.parse(readFileSync(file, "utf8"));
    } catch {
      continue;
    }
    const definitions: FormDefinition[] = [];
    definitionsIn(parsed, definitions);
    definitions.forEach((definition, at) => {
      const key = JSON.stringify(definition);
      if (!seen.has(key)) {
        seen.add(key);
        found.push({ name: `${relative(REPO, file)}#${at}`, definition: withoutRendererPlaceholders(definition) });
      }
    });
  }
  // The definitions the engine's TypeScript fixtures export, and the form-test fixtures with their scenarios.
  const modules: Array<[string, Record<string, unknown>]> = [
    ["agent-form", agentForms],
    ["coverage-forms", coverageForms],
    ["coverage-other-forms", coverageOtherForms],
    ["feature-coverage-forms", featureCoverageForms],
    ["presentation-form", presentationForm]
  ];
  const exported: Array<[string, unknown]> = [
    ["form-tests-fixture main", fixtureWithTests("main")],
    ["form-tests-fixture clock", fixtureWithTests("clock")]
  ];
  for (const [file, module] of modules) {
    for (const [name, value] of Object.entries(module)) {
      let made: unknown = value;
      if (typeof value === "function" && value.length === 0 && /Form$|Definition$|form$/.test(name)) {
        try {
          made = (value as () => unknown)();
        } catch {
          continue;
        }
      }
      exported.push([`${file}.${name}`, made]);
    }
  }
  for (const [name, value] of exported) {
    const definitions: FormDefinition[] = [];
    definitionsIn(value, definitions);
    definitions.forEach((definition, at) => {
      const key = JSON.stringify(definition);
      if (!seen.has(key)) {
        seen.add(key);
        found.push({ name: `${name}#${at}`, definition: withoutRendererPlaceholders(structuredClone(definition)) });
      }
    });
  }
  repoCache = found;
  return found;
}

// --- the generator -------------------------------------------------------------------------

const WORDS = [
  "amount",
  "name",
  "email",
  "items",
  "sku",
  "qty",
  "address",
  "city",
  "row",
  "host",
  "page",
  "total",
  "and",
  "lines",
  "note"
];

interface Made {
  root: ComponentNode;
  ids: string[];
  /** Each repeating section's id and its row fields' keys. */
  sections: Array<{ id: string; keys: string[] }>;
  dataPaths: string[];
}

function makeTree(r: Rng): Made {
  const ids: string[] = [];
  const sections: Made["sections"] = [];
  const taken = new Set<string>(["root"]);
  const newId = (): string => {
    let id = r.chance(0.6) ? r.pick(WORDS) : `${r.pick(WORDS)}_${r.int(4)}`;
    while (taken.has(id)) {
      id = `${id}${r.int(10)}`;
    }
    taken.add(id);
    ids.push(id);
    return id;
  };
  const field = (inRow: boolean): ComponentNode => {
    const id = newId();
    const configuration: Record<string, unknown> = { label: r.chance(0.8) ? `Label ${id}` : "" };
    if (r.chance(inRow ? 0.4 : 0.25)) {
      configuration.dataKey = r.chance(0.5) ? `k_${id}` : r.pick(WORDS);
    }
    return { id, type: r.pick(["text", "number", "select"]), configuration };
  };
  const container = (depth: number, inRow: boolean): ComponentNode => {
    const kind = r.int(4);
    const id = newId();
    const children: ComponentNode[] = [];
    const count = 1 + r.int(depth > 1 ? 2 : 4);
    const row = kind >= 2;
    for (let at = 0; at < count; at += 1) {
      children.push(depth < 3 && r.chance(0.25) ? container(depth + 1, inRow || row) : field(inRow || row));
    }
    if (kind === 0) {
      return { id, type: "group", configuration: { label: id }, children: { content: children } };
    }
    if (kind === 1) {
      return {
        id,
        type: "container",
        configuration: {
          label: id,
          ...(r.chance(0.3) ? { scopeData: false } : {}),
          ...(r.chance(0.3) ? { dataKey: `d_${id}` } : {})
        },
        children: { content: children }
      };
    }
    const keys = children.map((child) =>
      typeof (child.configuration as Record<string, unknown>).dataKey === "string"
        ? ((child.configuration as Record<string, unknown>).dataKey as string)
        : child.id
    );
    sections.push({ id, keys });
    return {
      id,
      type: kind === 2 ? "repeatingSection" : "dataGrid",
      configuration: { label: id },
      collection: {
        ...(r.chance(0.3) ? { collectionPath: r.chance(0.5) ? id : `c_${id}` } : {}),
        ...(r.chance(0.7) ? { itemFields: children.map((child) => child.id) } : {})
      },
      children: { content: children }
    };
  };
  const content: ComponentNode[] = [];
  const top = 3 + r.int(6);
  for (let at = 0; at < top; at += 1) {
    content.push(r.chance(0.4) ? container(1, false) : field(false));
  }
  const root: ComponentNode = { id: "root", type: "form", configuration: {}, children: { content } };
  return { root, ids, sections, dataPaths: [] };
}

/** A formula over the form: reads by id, in backticks, of a row's key, of a section's column, a scope, a literal, or one that does not parse. */
function makeFormula(r: Rng, made: Made, rowKeys: readonly string[]): string {
  const any = (): string => (made.ids.length > 0 ? r.pick(made.ids) : "x");
  const part = (): string => {
    switch (r.int(12)) {
      case 0:
        return `\`${any()}\``;
      case 1:
        return rowKeys.length > 0 ? `row.${r.pick(rowKeys)}` : `row.${any()}`;
      case 2:
        return `ancestor.${any()}`;
      case 3: {
        const section = made.sections.length > 0 ? r.pick(made.sections) : undefined;
        return section
          ? `count(pluck(${section.id}, ${r.chance(0.5) ? '"' : "'"}${section.keys.length > 0 ? r.pick(section.keys) : "x"}${r.chance(0.2) ? ".sub" : ""}${r.chance(0.5) ? '"' : "'"}))`
          : "1";
      }
      case 4:
        return `"${any()}"`;
      case 5:
        return `${any()}.sub`;
      case 6:
        return `host.${any()}`;
      case 7:
        return `myPlugin(${any()})`;
      case 8:
        return `${any()}[0].x`;
      default:
        return any();
    }
  };
  const joined = `${part()} ${r.pick(["=", ">", "<", "!="])} ${r.chance(0.5) ? part() : String(r.int(9))}${r.chance(0.3) ? ` and ${part()} = 1` : ""}`;
  return r.chance(0.06) ? `${joined} >` : joined;
}

function makeExpressionTree(r: Rng, made: Made): unknown {
  const path = (): unknown => ({ kind: "path", path: r.chance(0.8) ? r.pick(made.ids) : `row.${r.pick(made.ids)}` });
  return {
    kind: "binary",
    operator: "gt",
    left: path(),
    right: r.chance(0.5) ? { kind: "literal", value: 1 } : path()
  };
}

function makeRuleSource(r: Rng, made: Made, rowKeys: readonly string[]): unknown {
  const text = makeFormula(r, made, rowKeys);
  return r.chance(0.25) ? { formula: text, ...(r.chance(0.5) ? { run: "sandbox" } : {}) } : text;
}

function makeCondition(r: Rng, made: Made): unknown {
  const kind = r.int(4);
  return kind === 0 ? makeExpressionTree(r, made) : makeRuleSource(r, made, []);
}

function placeholders(r: Rng, made: Made): string {
  const one = (): string => {
    switch (r.int(7)) {
      case 0:
        return "{{ page }}";
      case 1:
        return `{{row.${r.pick(made.ids)}}}`;
      case 2:
        return `{{ ${r.pick(made.ids)}.sub }}`;
      case 3:
        return `{{${r.pick(made.ids)}[0].x}}`;
      default:
        return `{{${r.pick(made.ids)}}}`;
    }
  };
  return `Dear ${one()}, ${r.chance(0.5) ? one() : "thanks"}`;
}

function rulesFor(root: ComponentNode, r: Rng, made: Made): void {
  const rowKeysOf = new Map<string, string[]>();
  for (const section of made.sections) {
    rowKeysOf.set(section.id, section.keys);
  }
  const visit = (node: ComponentNode, rowKeys: readonly string[]): void => {
    if (node.id !== "root" && r.chance(0.55)) {
      const rules: Record<string, unknown> = {};
      for (const key of ["visibleWhen", "requiredWhen", "value", "filter", "defaultValue"]) {
        if (r.chance(0.35)) {
          rules[key] = makeRuleSource(r, made, rowKeys);
        }
      }
      if (Object.keys(rules).length > 0) {
        node.rules = rules as never;
      }
    }
    for (const group of Object.values(node.children ?? {})) {
      for (const child of group) {
        visit(child, rowKeysOf.get(node.id) ?? rowKeys);
      }
    }
  };
  visit(root, []);
}

function makeJourneys(r: Rng, made: Made): unknown {
  const ownNode = (depth: number): Record<string, unknown> => {
    const kind = r.int(4);
    const id = `own_${r.int(1000)}`;
    if (kind === 0) {
      return { id, type: "journey-field", configuration: { componentId: r.pick(made.ids) } };
    }
    if (kind === 1) {
      return {
        id,
        type: "journey-value",
        configuration: {
          to: r.pick(made.ids),
          value: r.chance(0.5) ? makeCondition(r, made) : `${r.pick(made.ids)} + 1`
        }
      };
    }
    const node: Record<string, unknown> = {
      id,
      type: r.pick(["text", "group"]),
      configuration: { label: id, ...(r.chance(0.5) ? { fills: r.pick(made.ids) } : {}) }
    };
    if (r.chance(0.6)) {
      const rules: Record<string, unknown> = {};
      for (const key of ["visibleWhen", "enabledWhen", "requiredWhen", "readonlyWhen", "validWhen"]) {
        if (r.chance(0.4)) {
          rules[key] = makeCondition(r, made);
        }
      }
      node.rules = rules;
    }
    if (depth < 2 && r.chance(0.4)) {
      node.children = { content: [ownNode(depth + 1), ...(r.chance(0.5) ? [ownNode(depth + 1)] : [])] };
    }
    return node;
  };
  const journeys = Array.from({ length: 1 + r.int(2) }, (_, j) => {
    const pages = Array.from({ length: 1 + r.int(3) }, (_, p) => {
      const components = Array.from({ length: 1 + r.int(4) }, () => (r.chance(0.5) ? r.pick(made.ids) : ownNode(0)));
      const page: Record<string, unknown> = { id: `p${j}_${p}`, title: r.chance(0.7) ? `Page ${p}` : "", components };
      if (r.chance(0.5)) {
        page.routes = Array.from({ length: 1 + r.int(3) }, () => ({
          ...(r.chance(0.8) ? { when: makeCondition(r, made) } : {}),
          to: r.chance(0.8) ? `p${j}_${r.int(3)}` : "end"
        }));
      }
      if (r.chance(0.3)) {
        page.kind = "review";
        page.review = {
          labels: Object.fromEntries(Array.from({ length: 1 + r.int(3) }, () => [r.pick(made.ids), `Row ${r.int(9)}`]))
        };
      }
      return page;
    });
    return { id: `j${j}`, name: r.chance(0.7) ? `Journey ${j}` : "", pages };
  });
  return { journeys, ...(r.chance(0.5) ? { defaultJourneyId: "j0" } : {}) };
}

function makePdf(r: Rng, made: Made): unknown {
  const sectionPath = (): string => {
    const section = made.sections.length > 0 ? r.pick(made.sections) : undefined;
    return section ? section.id : r.pick(made.ids);
  };
  const node = (depth: number): Record<string, unknown> => {
    const id = `n${r.int(100000)}`;
    switch (r.int(6)) {
      case 0:
        return { id, type: "pdf-field", configuration: { componentId: r.chance(0.9) ? r.pick(made.ids) : "" } };
      case 1:
        return {
          id,
          type: r.pick(["pdf-repeat", "pdf-table"]),
          configuration: { collectionPath: r.chance(0.3) ? `${sectionPath()}` : sectionPath() },
          ...(depth < 2 ? { children: { body: [node(depth + 1)] } } : {})
        };
      case 2:
        return {
          id,
          type: "pdf-text",
          configuration: {
            text: r.chance(0.7) ? placeholders(r, made) : { default: placeholders(r, made), fr: placeholders(r, made) }
          }
        };
      case 3:
        return { id, type: "pdf-text", configuration: { text: "x", expression: makeExpressionTree(r, made) } };
      case 4:
        return { id, type: "pdf-signature", configuration: { label: placeholders(r, made) } };
      default:
        return {
          id,
          type: "pdf-section",
          configuration: { label: "Section" },
          ...(depth < 2 ? { children: { body: [node(depth + 1), node(depth + 1)] } } : {})
        };
    }
  };
  const source = (): Record<string, unknown> => {
    switch (r.int(5)) {
      case 0:
        return { kind: "component", componentId: r.pick(made.ids) };
      case 1:
        return { kind: "path", path: r.chance(0.5) ? r.pick(made.ids) : `${r.pick(made.ids)}.sub` };
      case 2:
        return { kind: "template", text: r.chance(0.3) ? `{{${r.pick(made.ids)}}}` : placeholders(r, made) };
      case 3:
        return { kind: "expression", expression: makeRuleSource(r, made, []) };
      default:
        return { kind: "literal", value: "x" };
    }
  };
  const layouts = Array.from({ length: 1 + r.int(3) }, (_, at) => {
    const when = r.chance(0.5) ? { when: makeRuleSource(r, made, []) } : {};
    if (r.chance(0.5)) {
      return {
        id: `l${at}`,
        kind: "generated",
        name: r.chance(0.7) ? `Layout ${at}` : "",
        ...when,
        ...(r.chance(0.2) ? { accessibility: { lang: "en" } } : {}),
        root: {
          id: "document",
          type: "pdf-document",
          configuration: {},
          children: { body: Array.from({ length: 1 + r.int(5) }, () => node(0)) }
        }
      };
    }
    return {
      id: `l${at}`,
      kind: "template",
      name: `Template ${at}`,
      ...when,
      template: { storage: "base64", name: "t.pdf", type: "application/pdf", size: 0 },
      fields: Array.from({ length: r.int(4) }, (_, f) => ({ pdfField: `F${f}`, source: source() })),
      ...(r.chance(0.7)
        ? {
            areas: Array.from({ length: r.int(3) }, (_, a) => ({
              id: `a${a}`,
              ...(r.chance(0.5) ? { label: `Area ${a}` } : {}),
              page: 1,
              rect: { x: 0, y: 0, width: 1, height: 1 },
              source: source()
            }))
          }
        : {})
    };
  });
  return { layouts };
}

function makeTranslations(r: Rng, made: Made, definition: FormDefinition): unknown {
  const entry = (text: string): unknown => ({ text, source: "h" });
  const fr: Record<string, unknown> = {
    components: Object.fromEntries(made.ids.filter(() => r.chance(0.3)).map((id) => [id, { label: entry(`L ${id}`) }]))
  };
  const journeys =
    (
      definition.journey as
        | {
            journeys?: Array<{ id: string; pages: Array<{ id: string; review?: { labels: Record<string, string> } }> }>;
          }
        | undefined
    )?.journeys ?? [];
  const labelled = journeys.flatMap((journey) =>
    journey.pages
      .filter((page) => page.review)
      .map((page) => [journey.id, page.id, Object.keys(page.review!.labels)] as const)
  );
  if (labelled.length > 0) {
    fr.journeys = Object.fromEntries(
      labelled.map(([journeyId, pageId, keys]) => [
        journeyId,
        { pages: { [pageId]: { review: { labels: Object.fromEntries(keys.map((key) => [key, entry(`R ${key}`)])) } } } }
      ])
    );
  }
  // A print slot's translation, as fresh as its default (its fingerprint is the default's) or stale.
  const print = (
    definition.root.configuration as { print?: { header?: { start?: string }; footer?: { end?: string } } }
  ).print;
  const slot = (text: string | undefined): unknown => ({
    text: placeholders(r, made),
    source: text !== undefined && r.chance(0.5) ? sourceHash(text) : "h"
  });
  fr.form = { print: { header: { start: slot(print?.header?.start) }, footer: { end: slot(print?.footer?.end) } } };
  const layouts = ((definition.pdf as { layouts?: Array<Record<string, unknown>> } | undefined)?.layouts ?? []).filter(
    (layout) => layout.kind === "generated"
  );
  if (layouts.length > 0) {
    fr.pdf = Object.fromEntries(
      layouts.map((layout) => {
        const nodes: Record<string, unknown> = {};
        const stack = [layout.root as Record<string, unknown>];
        while (stack.length > 0) {
          const node = stack.pop()!;
          if (node.type === "pdf-text") {
            nodes[node.id as string] = { text: entry(placeholders(r, made)) };
          }
          if (node.type === "pdf-signature") {
            nodes[node.id as string] = { label: entry(placeholders(r, made)) };
          }
          for (const group of Object.values((node.children as Record<string, unknown[]> | undefined) ?? {})) {
            stack.push(...(group as Array<Record<string, unknown>>));
          }
        }
        return [layout.id as string, { nodes }];
      })
    );
  }
  return { fr };
}

function makeTests(r: Rng, made: Made): unknown {
  const scenarios = Array.from({ length: 1 + r.int(3) }, (_, at) => {
    const lines = [`test "case ${at}"`];
    if (r.chance(0.4)) {
      lines.push(`given journey = j${r.int(2)}`);
    }
    if (r.chance(0.4)) {
      lines.push('given locale = "fr"');
    }
    for (let step = 0; step < 2 + r.int(5); step += 1) {
      const id = r.pick(made.ids);
      const section = made.sections.length > 0 ? r.pick(made.sections) : undefined;
      switch (r.int(7)) {
        case 0:
          lines.push(`set ${id} = ${r.int(9)}`);
          break;
        case 1:
          lines.push(`expect ${id} = ${r.int(9)}`);
          break;
        case 2:
          if (section && section.keys.length > 0) {
            lines.push(`add row to ${section.id} with ${r.pick(section.keys)} = 2`);
          }
          break;
        case 3:
          lines.push(`expect ${id} > 1 and \`${r.pick(made.ids)}\` != 2`);
          break;
        case 4:
          if (section && section.keys.length > 0) {
            lines.push(`expect count(pluck(${section.id}, "${r.pick(section.keys)}")) = 1`);
          }
          break;
        case 5:
          lines.push(`clear ${id}`);
          break;
        default:
          lines.push("expect page = p0_0");
      }
    }
    return { id: `s${at}`, source: lines.join("\n") };
  });
  return { scenarios };
}

/** A definition made from `seed`, with every document beside the tree. */
export function generatedDefinition(seed: number): FormDefinition {
  const r = rng(seed);
  const made = makeTree(r);
  rulesFor(made.root, r, made);
  if (r.chance(0.6)) {
    (made.root.configuration as Record<string, unknown>).print = {
      header: { start: placeholders(r, made), ...(r.chance(0.5) ? { end: "{{date}}" } : {}) },
      footer: { ...(r.chance(0.5) ? { start: "{{page}} / {{pages}}" } : {}), end: placeholders(r, made) }
    };
  }
  const definition: FormDefinition = { id: `gen-${seed}`, version: "1.0.0", schemaVersion: "1", root: made.root };
  definition.journey = makeJourneys(r, made) as never;
  definition.pdf = makePdf(r, made) as never;
  definition.translations = makeTranslations(r, made, definition) as never;
  definition.tests = makeTests(r, made) as never;
  return withoutRendererPlaceholders(definition);
}

/**
 * `count` generated definitions (times `DATUM_FUZZ_RUNS`), on seeds 1, 2, 3 and on, each moved by
 * `DATUM_FUZZ_SEED` when it is set; a fresh one's name says the seed that makes it again.
 */
export function generatedDefinitions(count: number): Array<{ name: string; definition: FormDefinition }> {
  return Array.from({ length: runsOf(count) }, (_, at) => {
    const seed = seedFor(at + 1);
    return {
      name: FRESH_SEED ? `generated #${at} (generatedDefinition(${seed}))` : `generated #${at}`,
      definition: generatedDefinition(seed)
    };
  });
}

/** Every component id under `root`, the root first, in tree order. */
export function idsOf(root: ComponentNode): string[] {
  const out: string[] = [];
  const visit = (node: ComponentNode): void => {
    out.push(node.id);
    for (const group of Object.values(node.children ?? {})) {
      if (Array.isArray(group)) {
        group.forEach(visit);
      }
    }
  };
  visit(root);
  return out;
}
