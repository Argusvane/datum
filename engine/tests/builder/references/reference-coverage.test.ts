import { readdirSync, readFileSync, statSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

import { describe, expect, it } from "vitest";

import { collectReferences } from "../../../form-engine/builder/references/collect.js";
import { collectTestReferences } from "../../../form-engine/builder/references/collect-tests.js";
import { REFERENCE_KINDS as BUILDER_KINDS } from "../../../form-engine/builder/references/registry.js";
import { TEST_REFERENCE_KINDS } from "../../../form-engine/builder/references/registry-tests.js";
import { REFERENCE_KIND_FIELDS } from "../../../form-engine/builder/references/registry-fields.js";
import type { PropertyEditorField } from "../../../form-engine/core/schema/contracts.js";
import { pdfComponentDefinitions } from "../../../form-engine/render/pdf/pdf-components.js";
import { pdfTemplateComponentDefinitions } from "../../../form-engine/render/pdf/pdf-template-components.js";
import { generatedDefinition } from "./fixtures.js";

/**
 * Every place in the definition's schema, and in the documents kept beside it, that can hold a
 * formula, a value path, a component id or a placeholder template has a kind of reference in the
 * registry, or is on the short list below of fields that deliberately are not followed. A field
 * added to the schema that names a component fails here until the index knows it.
 *
 * The schema is read from the TypeScript sources (the types reachable from `FormDefinition`, and
 * the print settings the form root's configuration holds), from the inspector descriptions of the
 * PDF layouts' node types, and from the kinds of name the test language records. A member counts
 * as one that may name the form when its type is a formula or an expression, when its name is
 * one the schema uses for such a thing, or when its comment says it names one.
 */

const ENGINE = join(dirname(fileURLToPath(import.meta.url)), "..", "..", "..", "form-engine");

/** Fields that look like references and deliberately have no kind, each with why. */
const NOT_FOLLOWED: Readonly<Record<string, string>> = {
  // Each one is the document itself, not a reference in it: its references are collected inside.
  "FormDefinition.journey": "the journeys' block; its references are the journey kinds",
  "FormDefinition.pdf": "the layouts' block; its references are the PDF kinds",
  "FormDefinition.tests": "the tests' block; its references are the test kinds",
  "FormDefinition.translations": "the translations map; its references are the translation kinds",
  // A component's own storage, which moves with it: no other component is named.
  "CollectionBinding.collectionPath":
    "the section's own entries' place, which follows its own id (`followCollectionPath`)",
  // Words, not names: a title or a description may say anything.
  "Journey.name": "the journey's name, words",
  "Journey.texts": "the journey's own words",
  "JourneyPage.title": "the page's title, words",
  "JourneyPage.description": "the page's description, words",
  "JourneyPage.texts": "the page's own words",
  // The journey's own ids, which the journeys mode renames itself.
  "PresentationNode.id": "a node of the journey's own, named by its own id",
  // The validation's end is a word, not a path.
  "JourneyValidationSettings.end": "where validation ends (`client` or `server`), a word",
  // A translation entry's text is the translation; the kinds that hold placeholders read it.
  "TranslationEntry.text": "a translated text; the translation kinds that hold placeholders read it",
  // Names in the PDF's own namespace, never the form's.
  "PdfFieldMapping.pdfField": "an AcroForm field's name in the template PDF",
  "PdfSignatureConfiguration.field": "the signature field's name in the PDF",
  "PdfTemplateArea.field": "the settings of the AcroForm field an area adds to the PDF",
  "component:pdf-widget.source.kind": "which kind of source fills it, a word",
  "component:pdf-area.source.kind": "which kind of source fills it, a word",
  // The test language's other names: none is a name of the form's tree.
  "FormTestRef.kind:layout": "a PDF layout's id; layouts are renamed by their label, never their id",
  "FormTestRef.kind:code": "a validation code",
  "FormTestRef.kind:host": "a key of the host's context"
};

const TYPE = /\b(RuleSource|Expression|ExpressionNode)\b/;
const NAMES = new Set([
  "componentId",
  "collectionPath",
  "itemFields",
  "fills",
  "to",
  "when",
  "formula",
  "expression",
  "path",
  "labels",
  "defaultJourneyId",
  "components",
  "lang",
  "field",
  "pdfField"
]);
const SAYS = /\{\{|placeholder|value path|component id|component's id|page id|journey id|by id\b|by its id/i;

interface Declaration {
  body: string;
  heritage: string;
}

function sources(): string[] {
  const out: string[] = [];
  const walk = (dir: string): void => {
    for (const entry of readdirSync(dir)) {
      const full = join(dir, entry);
      if (statSync(full).isDirectory()) {
        walk(full);
      } else if (full.endsWith(".ts")) {
        out.push(full);
      }
    }
  };
  walk(join(ENGINE, "core", "schema"));
  return [
    ...out,
    join(ENGINE, "core", "form-tests", "form-test-types.ts"),
    join(ENGINE, "core", "localization", "translations.ts"),
    join(ENGINE, "core", "expressions", "expression.ts")
  ];
}

/** How a character moves the brace depth: one in at `{`, one out at `}`. */
function braceStep(ch: string | undefined): number {
  if (ch === "{") {
    return 1;
  }
  return ch === "}" ? -1 : 0;
}

/** How a character moves the bracket depth, over braces, parentheses and angle brackets. */
function bracketStep(ch: string | undefined): number {
  if (ch === "{" || ch === "(" || ch === "<") {
    return 1;
  }
  return ch === "}" || ch === ")" || ch === ">" ? -1 : 0;
}

/** The exported interfaces and type aliases of the schema's sources, by name. */
function declarations(): Map<string, Declaration> {
  const found = new Map<string, Declaration>();
  for (const file of sources()) {
    const text = readFileSync(file, "utf8");
    // Where a declaration ends is found with its comments blanked out, which may hold any character.
    const bare = text
      .replace(/\/\*[\s\S]*?\*\//g, (comment) => comment.replace(/[^\n]/g, " "))
      .replace(/\/\/[^\n]*/g, (comment) => " ".repeat(comment.length));
    const head = /export (interface|type) (\w+)(<[^>{=]*>)?(\s+extends\s+([^{]+))?\s*([{=])/g;
    let match: RegExpExecArray | null;
    while ((match = head.exec(bare)) !== null) {
      const start = head.lastIndex;
      let end = start;
      if (match[6] === "{") {
        for (let depth = 1; end < text.length; end += 1) {
          depth += braceStep(bare[end]);
          if (depth === 0) {
            break;
          }
        }
      } else {
        for (let depth = 0; end < text.length; end += 1) {
          const ch = bare[end];
          depth += bracketStep(ch);
          if (ch === ";" && depth <= 0) {
            break;
          }
        }
      }
      found.set(match[2]!, { body: text.slice(start, end), heritage: match[5] ?? "" });
    }
  }
  return found;
}

/** The members of a declaration's body, with the comment over each; the members of an inline object of a union too. */
function members(body: string): Array<{ name: string; type: string; doc: string }> {
  const out: Array<{ name: string; type: string; doc: string }> = [];
  let depth = 0;
  let doc = "";
  for (const line of body.split("\n")) {
    const before = depth;
    for (const ch of line) {
      depth += braceStep(ch);
    }
    if (/^\s*(\/\*\*|\*)/.test(line)) {
      doc += line;
      continue;
    }
    const member = /^\s*(?:readonly\s+)?(\w+)\??:\s*(.*)$/.exec(line);
    if (member && before === 0) {
      out.push({ name: member[1]!, type: member[2]!, doc });
    }
    doc = "";
  }
  for (const object of body.matchAll(/\{([^{}]*)\}/g)) {
    for (const member of object[1]!.matchAll(/(\w+)\??:\s*([^;]+)/g)) {
      if (!out.some((entry) => entry.name === member[1])) {
        out.push({ name: member[1]!, type: member[2]!.trim(), doc: "" });
      }
    }
  }
  return out;
}

/** The declarations reachable from the definition (and the print settings its root's configuration holds). */
function reachable(all: Map<string, Declaration>): string[] {
  const seen = new Set<string>();
  const queue = ["FormDefinition", "PrintConfiguration"];
  while (queue.length > 0) {
    const name = queue.shift()!;
    if (seen.has(name) || !all.has(name)) {
      continue;
    }
    seen.add(name);
    const declaration = all.get(name)!;
    for (const used of `${declaration.body} ${declaration.heritage}`.matchAll(/\b([A-Z]\w+)\b/g)) {
      queue.push(used[1]!);
    }
  }
  return [...seen];
}

function schemaFields(): string[] {
  const all = declarations();
  const out = new Set<string>();
  for (const name of reachable(all)) {
    for (const member of members(all.get(name)!.body)) {
      if (TYPE.test(member.type) || NAMES.has(member.name) || SAYS.test(member.doc)) {
        out.add(`${name}.${member.name}`);
      }
    }
  }
  // The kinds of name a scenario records.
  const ref = all.get("FormTestRef")!;
  const kinds = /kind:\s*([^;]+);/.exec(ref.body)![1]!;
  for (const kind of kinds.matchAll(/"(\w+)"/g)) {
    out.add(`FormTestRef.kind:${kind[1]}`);
  }
  return [...out];
}

function descriptorFields(): string[] {
  const out: string[] = [];
  const flat = (fields: readonly PropertyEditorField[]): PropertyEditorField[] =>
    fields.flatMap((field) => [
      field,
      ...flat(((field as { fields?: PropertyEditorField[] }).fields ?? []) as PropertyEditorField[])
    ]);
  for (const definition of [...pdfComponentDefinitions(), ...pdfTemplateComponentDefinitions()]) {
    const fields = flat(
      ((definition as { propertyEditor?: { fields?: PropertyEditorField[] } }).propertyEditor?.fields ??
        []) as PropertyEditorField[]
    );
    for (const field of fields) {
      const last = field.propertyPath.split(".").pop()!;
      const description =
        typeof field.description === "string" ? field.description : JSON.stringify(field.description ?? "");
      if (
        ["component-selector", "path", "formula", "expression"].includes(field.type) ||
        last === "componentId" ||
        last === "collectionPath" ||
        description.includes("{{")
      ) {
        out.push(`component:${definition.type}.${field.propertyPath}`);
      }
    }
  }
  return out;
}

const REFERENCE_KINDS = [...BUILDER_KINDS, ...TEST_REFERENCE_KINDS];
const COVERED = new Set(Object.values(REFERENCE_KIND_FIELDS).flat());

describe("the reference index covers the schema", () => {
  it("names a kind (or a reason) for every schema field that can name the form", () => {
    const fields = [...schemaFields(), ...descriptorFields()];
    expect(fields.length).toBeGreaterThan(30);
    expect(fields.filter((field) => !COVERED.has(field) && NOT_FOLLOWED[field] === undefined)).toEqual([]);
  });

  it("lists no field the schema does not have", () => {
    const all = declarations();
    const descriptors = new Set(descriptorFields());
    const stale = [...COVERED, ...Object.keys(NOT_FOLLOWED)].filter((field) => {
      if (field.startsWith("component:")) {
        return !descriptors.has(field);
      }
      if (field.startsWith("FormTestRef.kind:") || field.startsWith("FormTestGiven.")) {
        return false;
      }
      const [owner, member, ...rest] = field.split(".");
      // A key of a node's free-form configuration (a journey's own nodes) is not a TypeScript member.
      return rest.length === 0 && !members(all.get(owner!)?.body ?? "").some((entry) => entry.name === member);
    });
    expect(stale).toEqual([]);
  });

  it("gives every kind a field, and finds every kind in a definition that has them all", () => {
    for (const kind of REFERENCE_KINDS) {
      expect(REFERENCE_KIND_FIELDS[kind.id].length, kind.id).toBeGreaterThan(0);
    }
    const found = new Set<string>();
    for (let seed = 1; seed <= 60; seed += 1) {
      const definition = generatedDefinition(seed);
      const source = {
        root: definition.root,
        journey: definition.journey,
        pdf: definition.pdf,
        translations: definition.translations,
        tests: definition.tests
      };
      for (const reference of collectReferences(source, undefined, (from, out) =>
        collectTestReferences(from.tests, [], out)
      )) {
        found.add(reference.kind);
      }
    }
    expect(REFERENCE_KINDS.map((kind) => kind.id).filter((id) => !found.has(id))).toEqual([]);
  });
});
