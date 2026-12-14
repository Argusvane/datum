import type { BuilderWords } from "../logic/builder-texts.js";
import { areaWords } from "../data/data-texts-en.js";
import {
  addNote,
  assignKeys,
  entriesPath,
  joinDataModelPath,
  type DataModel,
  type DataModelKind,
  type DataModelNode,
  type DataModelNote,
  type DataModelOption
} from "./data-model.js";
import { isRecord } from "../../core/util/values.js";
import { patternRefusal } from "../../core/schema/pattern-validity.js";
import { kernelRegexNestingMax, kernelRegexPatternMax } from "../../core/expressions/compile.js";

/**
 * Reading a JSON Schema — the subset of draft-07 and 2020-12 a form can use: the
 * types, properties and their order, `required`, `items`, choices (`enum`, `const`, a `oneOf`
 * of `const`s), `format`, the string and number bounds, titles and descriptions, and local
 * `$ref`s. What a form cannot hold is named in one note rather than silently lost.
 */

/** Keywords this reader acts on. */
const READ_KEYWORDS: ReadonlySet<string> = new Set([
  "type",
  "properties",
  "required",
  "items",
  "prefixItems",
  "enum",
  "const",
  "oneOf",
  "anyOf",
  "allOf",
  "$ref",
  "title",
  "description",
  "default",
  "format",
  "pattern",
  "minLength",
  "maxLength",
  "minimum",
  "maximum",
  "exclusiveMinimum",
  "exclusiveMaximum",
  "multipleOf",
  "minItems",
  "maxItems",
  "contentEncoding",
  "nullable"
]);

/** Keywords that say nothing a form needs, passed over without a note. */
const QUIET_KEYWORDS: ReadonlySet<string> = new Set([
  "$schema",
  "$id",
  "$comment",
  "$defs",
  "definitions",
  "$anchor",
  "examples",
  "readOnly",
  "writeOnly",
  "deprecated",
  "additionalProperties",
  "uniqueItems",
  "contentMediaType"
]);

/** The deepest a read looks into a schema or a sample; a place below it is left open, with a note. */
export const MAX_DEPTH = 32;

/**
 * The most places one read emits. Shared $refs expand once per use, so a small diamond of
 * definitions doubles the tree at every level; the cap turns that into a clear error.
 */
export const MAX_SCHEMA_NODES = 10_000;

/**
 * The most work one read spends folding schemas together: each `$ref` followed and each `allOf`
 * part folded in counts one, and each keyword, property and `required` entry it copies one
 * more. A diamond of `allOf`s doubles this work at every level without emitting a place, so
 * `MAX_SCHEMA_NODES` alone never stops it; past this cap the read ends with the same error.
 */
const MAX_SCHEMA_EXPANSION = 10 * MAX_SCHEMA_NODES;

interface ReadContext {
  /** Places read so far. */
  count: number;
  /** Work spent folding `$ref`s and `allOf` parts in so far (see `MAX_SCHEMA_EXPANSION`). */
  expanded: number;
  root: Record<string, unknown>;
  /** Each `$ref` followed so far, by its pointer, to what it points at. */
  targets: Map<string, unknown>;
  /** Keywords met that nothing here reads. */
  ignored: Set<string>;
  /** The words of the notes read here. */
  words: BuilderWords;
  /** Each choice value's key (see `valueKey`), by the object or string it was made from. */
  keys: { objects: WeakMap<object, string>; strings: Map<string, string> };
}

/** The kind each JSON Schema `type` name reads as; a `Map`, so a name like `toString` finds nothing. */
const TYPE_KINDS: ReadonlyMap<string, DataModelKind> = new Map<string, DataModelKind>([
  ["string", "string"],
  ["number", "number"],
  ["integer", "integer"],
  ["boolean", "boolean"],
  ["object", "object"],
  ["array", "array"],
  ["null", "null"]
]);

/** What `resolvePointer` gives for a pointer whose `%` escapes do not decode. */
const MALFORMED_POINTER: unique symbol = Symbol("malformed pointer");

/**
 * Follows a local JSON Pointer (`#`, `#/$defs/address`, `#/definitions/a~1b`), through own
 * members only, so `#/__proto__` points at nothing. `MALFORMED_POINTER` when a part's `%`
 * escapes do not decode (`#/$defs/a%`).
 */
function resolvePointer(root: Record<string, unknown>, ref: string): unknown {
  if (ref === "#") {
    return root;
  }
  if (!ref.startsWith("#/")) {
    return undefined;
  }
  let cursor: unknown = root;
  for (const raw of ref.slice(2).split("/")) {
    let decoded: string;
    try {
      decoded = decodeURIComponent(raw);
    } catch {
      return MALFORMED_POINTER;
    }
    const part = decoded.replace(/~1/g, "/").replace(/~0/g, "~");
    if (Array.isArray(cursor)) {
      cursor = cursor[Number(part)];
    } else if (isRecord(cursor) && Object.hasOwn(cursor, part)) {
      cursor = cursor[part];
    } else {
      return undefined;
    }
  }
  return cursor;
}

/**
 * Walks the syntax characters of `pattern`, skipping escapes and what a class holds: `visit` gets
 * each with its index and the group depth once it is read. Returns the depth at the end.
 */
function scanPattern(pattern: string, visit: (char: string, index: number, depth: number) => void): number {
  let depth = 0;
  let inClass = false;
  for (let index = 0; index < pattern.length; index += 1) {
    const char = pattern.charAt(index);
    if (char === "\\") {
      index += 1;
      continue;
    }
    if (inClass) {
      if (char === "]") {
        inClass = false;
      }
      continue;
    }
    if (char === "[") {
      inClass = true;
    } else if (char === "(") {
      depth += 1;
    } else if (char === ")") {
      depth -= 1;
    }
    visit(char, index, depth);
  }
  return depth;
}

/**
 * `pattern` split at each `|` outside any group or class: its top-level branches. An anchor
 * binds to its own branch only (`^a|b$` is "starts with a, or ends with b").
 */
function topLevelBranches(pattern: string): string[] {
  const branches: string[] = [];
  let start = 0;
  scanPattern(pattern, (char, index, depth) => {
    if (char === "|" && depth === 0) {
      branches.push(pattern.slice(start, index));
      start = index + 1;
    }
  });
  branches.push(pattern.slice(start));
  return branches;
}

/** Whether `pattern` is one non-capturing group around everything: `(?:…)`. */
function isWrapped(pattern: string): boolean {
  if (!pattern.startsWith("(?:") || !pattern.endsWith(")")) {
    return false;
  }
  let closedEarly = false as boolean;
  const depth = scanPattern(pattern, (char, index, at) => {
    if (char === ")" && at === 0 && index < pattern.length - 1) {
      closedEarly = true;
    }
  });
  return !closedEarly && depth === 0;
}

/**
 * A JSON Schema `pattern` — found anywhere in the text, as ECMA-262 `test` does — as a form's
 * pattern, which the whole answer must match (`^(?:…)$`, the `pattern` attribute's reading).
 * Each top-level branch is read on its own, as its anchors bind to it alone: an anchored
 * branch keeps its body, and an unanchored side becomes "anything" (`^a|b$` is
 * `(?:a)[\s\S]*|[\s\S]*(?:b)`). Refused, with a note, when the form's reading (the `u` flag)
 * cannot compile it, and when the kernel would refuse the converted pattern (see
 * `patternRefusedNote`), as the assistant's import drops a risky one.
 */
export function patternForForm(pattern: string, given?: BuilderWords): { pattern?: string; note?: DataModelNote } {
  const words = areaWords(given);
  const result = topLevelBranches(pattern)
    .map((branch) => {
      const anchoredStart = branch.startsWith("^");
      const anchoredEnd = branch.endsWith("$") && !branch.endsWith("\\$");
      let body = branch.slice(anchoredStart ? 1 : 0, anchoredEnd ? branch.length - 1 : branch.length);
      if (anchoredStart && anchoredEnd) {
        while (isWrapped(body)) {
          body = body.slice(3, -1);
        }
        return body;
      }
      return `${anchoredStart ? "" : "[\\s\\S]*"}(?:${body})${anchoredEnd ? "" : "[\\s\\S]*"}`;
    })
    .join("|");
  try {
    new RegExp(`^(?:${result})$`, "u");
  } catch {
    return {
      note: {
        code: "pattern-unusable",
        level: "warning",
        message: words.text("dataModel.pattern.unusable", { pattern })
      }
    };
  }
  const refused = patternRefusedNote(pattern, result, words);
  return refused ? { note: refused } : { pattern: result };
}

/**
 * The note that leaves out `converted`, the form's reading of a schema's `pattern`, when the
 * kernel refuses it (`patternRefusal`): too long or nested too deep for the definition check
 * (the wrapping may be what takes it over), or a shape the run never runs, which under the
 * default policy fails every non-empty answer.
 */
export function patternRefusedNote(pattern: string, converted: string, words: BuilderWords): DataModelNote | undefined {
  const refusal = patternRefusal(converted);
  if (refusal === undefined) {
    return undefined;
  }
  let message: string;
  if (refusal === "tooLong") {
    message = words.text("dataModel.pattern.tooLong", { max: kernelRegexPatternMax().toLocaleString("en-US") });
  } else if (refusal === "tooDeep") {
    message = words.text("dataModel.pattern.tooDeep", { pattern, max: kernelRegexNestingMax() });
  } else {
    message = words.text("dataModel.pattern.risky", { pattern });
  }
  return { code: "pattern-refused", level: "warning", message };
}

function kindOfValues(values: readonly unknown[]): DataModelKind {
  if (values.length === 0) {
    return "unknown";
  }
  if (values.every((value) => typeof value === "string")) {
    return "string";
  }
  if (values.every((value) => typeof value === "number")) {
    return values.every((value) => Number.isInteger(value)) ? "integer" : "number";
  }
  if (values.every((value) => typeof value === "boolean")) {
    return "boolean";
  }
  return "unknown";
}

function optionOf(value: unknown, extra: { title?: unknown; description?: unknown } = {}): DataModelOption {
  const option: DataModelOption = { value: String(value) };
  if (typeof extra.title === "string" && extra.title !== "" && extra.title !== option.value) {
    option.label = extra.title;
  }
  if (typeof extra.description === "string" && extra.description !== "") {
    option.description = extra.description;
  }
  return option;
}

function isNullSchema(value: unknown): boolean {
  return (
    isRecord(value) &&
    (value.type === "null" || (Array.isArray(value.type) && value.type.length === 1 && value.type[0] === "null"))
  );
}

function isConstBranch(value: unknown): value is Record<string, unknown> {
  return isRecord(value) && "const" in value;
}

/** `{ "const": "" }` alone: the blank a form's export allows beside an optional answer. */
function isBlankBranch(value: unknown): boolean {
  return isRecord(value) && Object.keys(value).length === 1 && value.const === "";
}

/** How many entries a keyword's value holds, for the expansion budget. */
function sizeOf(value: unknown): number {
  if (isRecord(value)) {
    return Object.keys(value).length;
  }
  return Array.isArray(value) ? value.length : 0;
}

/** Charges `work` to the read's expansion budget, and throws past `MAX_SCHEMA_EXPANSION`. */
function chargeExpansion(context: ReadContext, work: number): void {
  context.expanded += work;
  if (context.expanded > MAX_SCHEMA_EXPANSION) {
    throw new Error(context.words.text("dataModel.schema.tooBig", { max: MAX_SCHEMA_NODES.toLocaleString("en-US") }));
  }
}

/** Keywords whose tightest value is the largest: every part's lower bound must hold. */
const LOWER_BOUNDS: ReadonlySet<string> = new Set(["minimum", "exclusiveMinimum", "minLength", "minItems"]);

/** Keywords whose tightest value is the smallest: every part's upper bound must hold. */
const UPPER_BOUNDS: ReadonlySet<string> = new Set(["maximum", "exclusiveMaximum", "maxLength", "maxItems"]);

/** The lower and upper bound a value of each kind must lie between. */
const BOUND_PAIRS: Partial<Record<DataModelKind, readonly [string, string]>> = {
  number: ["minimum", "maximum"],
  integer: ["minimum", "maximum"],
  string: ["minLength", "maxLength"],
  array: ["minItems", "maxItems"]
};

/** Keywords a form keeps one of, so two parts asking for different ones cannot both be kept. */
const SINGLE_VALUED: ReadonlySet<string> = new Set(["pattern", "format"]);

/** The values a schema allows, when it lists them (`const` or `enum`). */
function allowedValues(schema: Record<string, unknown>): readonly unknown[] | undefined {
  if ("const" in schema) {
    return [schema.const];
  }
  return Array.isArray(schema.enum) ? schema.enum : undefined;
}

/**
 * A value as a key that equal JSON values share. A diamond of shared definitions folds the
 * same choices thousands of times, so each object's or string's key is made once per read and
 * kept: made afresh, one large value would cost its whole length at every fold.
 */
function valueKey(value: unknown, context: ReadContext): string {
  const { objects, strings } = context.keys;
  if (typeof value === "string") {
    let key = strings.get(value);
    if (key === undefined) {
      key = JSON.stringify(value);
      strings.set(value, key);
    }
    return key;
  }
  if (value !== null && typeof value === "object") {
    let key = objects.get(value);
    if (key === undefined) {
      // `JSON.stringify` gives `undefined` for what it cannot write (an object whose `toJSON` gives nothing).
      key = (JSON.stringify(value) as string | undefined) ?? "undefined";
      objects.set(value, key);
    }
    return key;
  }
  // `JSON.stringify` gives `undefined` for `undefined`, a function or a symbol.
  return (JSON.stringify(value) as string | undefined) ?? "undefined";
}

/** The most of a value a note shows. */
const SHOWN_VALUE_LENGTH = 80;

/** A value as a note shows it: its key, cut short when long. */
function shownValue(value: unknown, context: ReadContext): string {
  const key = valueKey(value, context);
  return key.length > SHOWN_VALUE_LENGTH ? `${key.slice(0, SHOWN_VALUE_LENGTH)}…` : key;
}

/**
 * Schemas that all describe one value — an `allOf`'s parts, or a `$ref`'s target and the
 * siblings beside it — folded into one that asks for all of them. Properties are merged and
 * `required` joined; a property or the `items` that more than one part describes becomes an
 * `allOf` of each part's schema, folded in turn when it is read; the `allOf` lists are joined.
 * Of the bounds the tightest is kept, and of the choices those every part allows. What a form
 * cannot hold together (two patterns, two formats, choices with none in common) keeps the first
 * part's, with a note. Anything else is laid over in order, so a later title or description
 * stands, as a `$ref`'s sibling title does over its target's.
 */
function foldSchemas(
  parts: ReadonlyArray<Record<string, unknown>>,
  context: ReadContext,
  notes: DataModelNote[]
): Record<string, unknown> {
  const merged: Record<string, unknown> = {};
  // Each property's schemas in the order the parts give them; a Map, as a property may be
  // called `__proto__`.
  const properties = new Map<string, Set<unknown>>();
  const items = new Set<unknown>();
  const allOf: unknown[] = [];
  const required: string[] = [];
  for (const part of parts) {
    chargeExpansion(
      context,
      sizeOf(part) + sizeOf(part.properties) + sizeOf(part.required) + sizeOf(part.enum) + sizeOf(part.allOf)
    );
    for (const keyword of Object.keys(part)) {
      const value = part[keyword];
      const held = Object.hasOwn(merged, keyword) ? merged[keyword] : undefined;
      if (keyword === "properties") {
        if (isRecord(value)) {
          for (const name of Object.keys(value)) {
            const schemas = properties.get(name) ?? new Set<unknown>();
            addPart(schemas, value[name]);
            properties.set(name, schemas);
          }
        }
      } else if (keyword === "items") {
        // A tuple's `items` is a list of schemas, which the reader only notes; the first stands.
        if (!Array.isArray(value)) {
          addPart(items, value);
        } else if (!Array.isArray(held)) {
          merged.items = value;
        }
      } else if (keyword === "allOf" && Array.isArray(value)) {
        for (const entry of value) {
          allOf.push(entry);
        }
      } else if (keyword === "required") {
        if (Array.isArray(value)) {
          required.push(...value.filter((entry): entry is string => typeof entry === "string"));
        }
      } else if (keyword === "enum" || keyword === "const") {
        // Read together, once per part, below.
      } else if (typeof held === "number" && typeof value === "number" && LOWER_BOUNDS.has(keyword)) {
        merged[keyword] = Math.max(held, value);
      } else if (typeof held === "number" && typeof value === "number" && UPPER_BOUNDS.has(keyword)) {
        merged[keyword] = Math.min(held, value);
      } else if (held !== undefined && held !== value && SINGLE_VALUED.has(keyword)) {
        notes.push({
          code: "parts-disagree",
          level: "warning",
          message: context.words.text("dataModel.schema.partsDisagree", {
            keyword,
            kept: shownValue(held, context),
            other: shownValue(value, context)
          })
        });
      } else {
        defineOwn(merged, keyword, value);
      }
    }
    foldChoices(merged, part, context, notes);
  }
  if (properties.size > 0) {
    const folded: Record<string, unknown> = {};
    for (const [name, schemas] of properties) {
      defineOwn(folded, name, allOfParts(schemas));
    }
    merged.properties = folded;
  }
  if (items.size > 0 && !Array.isArray(merged.items)) {
    merged.items = allOfParts(items);
  }
  if (allOf.length > 0) {
    merged.allOf = allOf;
  }
  if (required.length > 0) {
    merged.required = [...new Set(required)];
  }
  return merged;
}

/** Narrows the choices `merged` holds to those `part` allows too (see `foldSchemas`). */
function foldChoices(
  merged: Record<string, unknown>,
  part: Record<string, unknown>,
  context: ReadContext,
  notes: DataModelNote[]
): void {
  const theirs = allowedValues(part);
  if (theirs === undefined) {
    return;
  }
  const ours = allowedValues(merged);
  let common: readonly unknown[] = theirs;
  if (ours !== undefined) {
    const allowed = new Set(theirs.map((value) => valueKey(value, context)));
    common = ours.filter((value) => allowed.has(valueKey(value, context)));
    if (common.length === 0) {
      notes.push({
        code: "no-common-choice",
        level: "warning",
        message: context.words.text("dataModel.schema.noCommonChoice")
      });
      return;
    }
  }
  // A `const` on either side leaves the one value it names, and stays a `const`.
  if ("const" in part || "const" in merged) {
    delete merged.enum;
    merged.const = common[0];
  } else {
    merged.enum = common;
  }
}

/**
 * A schema with its `$ref` resolved and its `allOf` folded in, every part and sibling asking for
 * its own conditions as well (the 2020-12 reading; see `foldSchemas`). An `allOf` nested more
 * than `MAX_DEPTH` deep is left out, with a note.
 */
function flatten(
  schema: Record<string, unknown>,
  context: ReadContext,
  stack: readonly string[],
  notes: DataModelNote[],
  depth = 0
): { schema: Record<string, unknown>; stack: readonly string[] } | "cycle" {
  let current = schema;
  let refs = stack;
  let hops = 0;
  while (typeof current.$ref === "string" && hops < MAX_DEPTH) {
    const ref = current.$ref;
    if (!ref.startsWith("#")) {
      notes.push({
        code: "ref-not-followed",
        level: "warning",
        message: context.words.text("dataModel.ref.notFollowed", { ref })
      });
      const { $ref: _ignored, ...rest } = current;
      current = rest;
      break;
    }
    if (refs.includes(ref)) {
      return "cycle";
    }
    let target = context.targets.get(ref);
    if (!context.targets.has(ref)) {
      target = resolvePointer(context.root, ref);
      context.targets.set(ref, target);
    }
    if (target === MALFORMED_POINTER) {
      notes.push({
        code: "ref-malformed",
        level: "warning",
        message: context.words.text("dataModel.ref.malformed", { ref })
      });
      current = { ...current };
      delete current.$ref;
      break;
    }
    if (!isRecord(target)) {
      notes.push({
        code: "ref-missing",
        level: "warning",
        message: context.words.text("dataModel.ref.missing", { ref })
      });
      const { $ref: _ignored, ...rest } = current;
      current = rest;
      break;
    }
    chargeExpansion(context, 1);
    const { $ref: _ref, ...siblings } = current;
    current = foldSchemas([target, siblings], context, notes);
    refs = [...refs, ref];
    hops += 1;
  }
  if (Array.isArray(current.allOf)) {
    const { allOf, ...rest } = current;
    const folded: Array<Record<string, unknown>> = [];
    const parts = depth < MAX_DEPTH ? allOf : [];
    if (parts.length < allOf.length && !notes.some((note) => note.code === "too-deep")) {
      notes.push({ code: "too-deep", level: "warning", message: context.words.text("dataModel.schema.tooDeep") });
    }
    for (const part of parts) {
      if (!isRecord(part)) {
        continue;
      }
      chargeExpansion(context, 1);
      const flat = flatten(part, context, refs, notes, depth + 1);
      if (flat !== "cycle") {
        folded.push(flat.schema);
      }
    }
    current = foldSchemas([...folded, rest], context, notes);
  }
  return { schema: current, stack: refs };
}

/**
 * Sets `name` on `target` as a plain data property. Assigning it would run the `__proto__` setter
 * for a property of that name, swapping the prototype of `target` and losing the property;
 * defining it keeps it an ordinary own key, which the key assignment downstream then renames as
 * it does at the top level.
 */
function defineOwn(target: Record<string, unknown>, name: string, value: unknown): void {
  Object.defineProperty(target, name, { value, enumerable: true, writable: true, configurable: true });
}

/**
 * Adds `schema` to the schemas one value must meet. A bare `allOf` adds its parts, so a property
 * folded at every level of a chain of definitions stays one flat list; and a schema already
 * there is not added again, so the two sides of a diamond of shared definitions add one.
 */
function addPart(schemas: Set<unknown>, schema: unknown): void {
  if (isRecord(schema) && Array.isArray(schema.allOf) && Object.keys(schema).length === 1) {
    for (const part of schema.allOf) {
      schemas.add(part);
    }
  } else {
    schemas.add(schema);
  }
}

/** The schemas one value must meet as one: the only one, or an `allOf` that `flatten` folds. */
function allOfParts(schemas: ReadonlySet<unknown>): unknown {
  if (schemas.size === 1) {
    return [...schemas][0];
  }
  if (schemas.has(false)) {
    return false;
  }
  const parts = [...schemas].filter(isRecord);
  if (parts.length === 0) {
    return true;
  }
  return parts.length === 1 ? parts[0] : { allOf: parts };
}

/** Whether an object schema is the attachment a file field stores (`{ storage, name, type, size }`). */
function isAttachmentSchema(schema: Record<string, unknown>): boolean {
  const properties = schema.properties;
  return isRecord(properties) && ["storage", "name", "type", "size"].every((key) => key in properties);
}

function read(
  input: unknown,
  key: string,
  path: string,
  context: ReadContext,
  stack: readonly string[],
  depth: number
): DataModelNode {
  const node: DataModelNode = { key, path, kind: "unknown" };
  context.count += 1;
  if (context.count > MAX_SCHEMA_NODES) {
    throw new Error(context.words.text("dataModel.schema.tooBig", { max: MAX_SCHEMA_NODES.toLocaleString("en-US") }));
  }
  if (input === true || input === undefined) {
    return node;
  }
  if (input === false) {
    addNote(node, { code: "never", level: "warning", message: context.words.text("dataModel.schema.never") });
    return node;
  }
  if (!isRecord(input)) {
    return node;
  }
  if (depth > MAX_DEPTH) {
    addNote(node, { code: "too-deep", level: "warning", message: context.words.text("dataModel.schema.tooDeep") });
    return node;
  }
  const notes: DataModelNote[] = [];
  const flat = flatten(input, context, stack, notes);
  for (const note of notes) {
    addNote(node, note);
  }
  if (flat === "cycle") {
    addNote(node, { code: "recursive", level: "warning", message: context.words.text("dataModel.schema.recursive") });
    return node;
  }
  let schema = flat.schema;
  const refs = flat.stack;
  for (const keyword of Object.keys(schema)) {
    if (!READ_KEYWORDS.has(keyword) && !QUIET_KEYWORDS.has(keyword)) {
      context.ignored.add(keyword);
    }
  }

  // An answer the form may send blank, as a form's export writes it (`anyOf: [<the answer>,
  // { const: "" }]`): the answer itself, its choices and bounds read as written.
  const either = schema.anyOf;
  if (Array.isArray(either) && either.length === 2 && either.some(isBlankBranch)) {
    const answer = either.find((branch) => !isBlankBranch(branch));
    if (isRecord(answer) && !isConstBranch(answer)) {
      const { anyOf: _blank, ...rest } = schema;
      const inner = flatten(answer, context, refs, []);
      const folded: DataModelNote[] = [];
      schema = inner === "cycle" ? rest : foldSchemas([inner.schema, rest], context, folded);
      for (const note of folded) {
        addNote(node, note);
      }
    }
  }

  // Choices, and the X-or-null shape, from oneOf / anyOf.
  let options: DataModelOption[] | undefined;
  let nullable = schema.nullable === true;
  if (schema.nullable === true) {
    addNote(node, {
      code: "openapi-nullable",
      level: "info",
      message: context.words.text("dataModel.schema.nullable")
    });
  }
  for (const combinator of ["oneOf", "anyOf"] as const) {
    const branches = schema[combinator];
    if (!Array.isArray(branches) || branches.length === 0) {
      continue;
    }
    if (branches.every(isConstBranch)) {
      options = branches.filter((branch) => branch.const !== null).map((branch) => optionOf(branch.const, branch));
      nullable ||= branches.some((branch) => branch.const === null);
      const kind = kindOfValues(branches.map((branch) => branch.const).filter((value) => value !== null));
      if (schema.type === undefined) {
        schema = { ...schema, type: kind === "unknown" ? undefined : kind };
      }
    } else {
      const others = branches.filter((branch) => !isNullSchema(branch));
      nullable ||= others.length < branches.length;
      if (others.length > 1) {
        addNote(node, {
          code: "first-choice",
          level: "warning",
          message: context.words.text("dataModel.schema.firstChoice", { count: others.length, combinator })
        });
      }
      const first = others[0];
      if (isRecord(first)) {
        const { [combinator]: _dropped, ...rest } = schema;
        const inner = flatten(first, context, refs, []);
        // The keywords beside the choice hold too, as a $ref's siblings do (see `foldSchemas`).
        const folded: DataModelNote[] = [];
        schema = inner === "cycle" ? rest : foldSchemas([inner.schema, rest], context, folded);
        for (const note of folded) {
          addNote(node, note);
        }
      }
    }
  }

  // The type, stated or implied.
  let types: string[] = [];
  if (Array.isArray(schema.type)) {
    types = schema.type.filter((type): type is string => typeof type === "string");
  } else if (typeof schema.type === "string") {
    types = [schema.type];
  }
  nullable ||= types.includes("null");
  const nonNull = types.filter((type) => type !== "null");
  let kind: DataModelKind;
  if (nonNull.length > 1) {
    kind = "unknown";
    addNote(node, {
      code: "several-kinds",
      level: "warning",
      message: context.words.text("dataModel.schema.severalKinds", {
        kinds: nonNull.join(context.words.text("dataModel.sep"))
      })
    });
  } else if (nonNull.length === 1) {
    kind = TYPE_KINDS.get(nonNull[0]!) ?? "unknown";
  } else if (types.length === 1) {
    kind = "null";
  } else if (isRecord(schema.properties)) {
    kind = "object";
  } else if (schema.items !== undefined || schema.prefixItems !== undefined) {
    kind = "array";
  } else if (Array.isArray(schema.enum)) {
    kind = kindOfValues(schema.enum.filter((value) => value !== null));
  } else if ("const" in schema) {
    kind = kindOfValues([schema.const]);
  } else {
    kind = "unknown";
  }
  node.kind = kind;
  const bounds = BOUND_PAIRS[kind];
  if (bounds) {
    // Folded parts can each be met alone and none together: `allOf: [{ minimum: 10 }, { maximum: 5 }]`.
    const [low, high] = bounds;
    const min = schema[low];
    const max = schema[high];
    if (typeof min === "number" && typeof max === "number" && min > max) {
      addNote(node, {
        code: "bounds-disagree",
        level: "warning",
        message: context.words.text("dataModel.schema.boundsDisagree", { low, high, min, max })
      });
    }
  }
  if (nullable && kind !== "null") {
    node.nullable = true;
  }

  if (Array.isArray(schema.enum)) {
    if (schema.enum.includes(null) && kind !== "null") {
      node.nullable = true;
    }
    options = schema.enum.filter((value) => value !== null).map((value) => optionOf(value));
  } else if ("const" in schema && schema.const !== null && options === undefined) {
    options = [optionOf(schema.const)];
    addNote(node, { code: "one-value", level: "info", message: `One value is allowed: ${String(schema.const)}.` });
  }
  if (options && options.length > 0 && kind !== "boolean" && kind !== "object" && kind !== "array") {
    node.options = options;
  }

  if (typeof schema.title === "string" && schema.title !== "") {
    node.label = schema.title;
  }
  if (typeof schema.description === "string" && schema.description !== "") {
    node.description = schema.description;
  }
  if ("default" in schema) {
    node.default = schema.default;
  }

  if (kind === "string") {
    if (typeof schema.format === "string" && schema.format !== "") {
      node.format = schema.format;
    }
    if (typeof schema.pattern === "string" && schema.pattern !== "") {
      const converted = patternForForm(schema.pattern, context.words);
      if (converted.pattern !== undefined) {
        node.pattern = converted.pattern;
      }
      if (converted.note) {
        addNote(node, converted.note);
      }
    }
    for (const bound of ["minLength", "maxLength"] as const) {
      const value = schema[bound];
      if (typeof value === "number" && Number.isFinite(value) && value >= 0) {
        node[bound] = Math.floor(value);
      }
    }
    if (schema.contentEncoding === "base64") {
      node.kind = "file";
      addNote(node, {
        code: "base64-file",
        level: "warning",
        message: context.words.text("dataModel.schema.base64")
      });
    }
  }

  if (kind === "number" || kind === "integer") {
    if (typeof schema.minimum === "number") {
      node.minimum = schema.minimum;
    }
    if (typeof schema.maximum === "number") {
      node.maximum = schema.maximum;
    }
    const unchecked = ["exclusiveMinimum", "exclusiveMaximum", "multipleOf"].filter(
      (keyword) => schema[keyword] !== undefined
    );
    if (unchecked.length > 0) {
      addNote(node, {
        code: "number-bounds",
        level: "info",
        message: context.words.text("dataModel.schema.unchecked", {
          keywords: unchecked.join(context.words.text("dataModel.sep"))
        })
      });
    }
  }

  if (kind === "object") {
    if (isAttachmentSchema(schema)) {
      node.kind = "file";
      return node;
    }
    const properties = isRecord(schema.properties) ? schema.properties : {};
    const required = new Set(
      Array.isArray(schema.required)
        ? schema.required.filter((entry): entry is string => typeof entry === "string")
        : []
    );
    const names = Object.keys(properties);
    // Each property is a place, so an object with more than the cap ends here, before its keys are made.
    if (context.count + names.length > MAX_SCHEMA_NODES) {
      throw new Error(context.words.text("dataModel.schema.tooBig", { max: MAX_SCHEMA_NODES.toLocaleString("en-US") }));
    }
    node.children = [];
    for (const { name, key: childKey, note } of assignKeys(names)) {
      const child = read(properties[name], childKey, joinDataModelPath(path, childKey), context, refs, depth + 1);
      if (childKey !== name) {
        child.sourceKey = name;
      }
      if (note) {
        addNote(child, note);
      }
      if (required.has(name)) {
        child.required = true;
      }
      node.children.push(child);
    }
  }

  if (kind === "array") {
    if (Array.isArray(schema.items) || schema.prefixItems !== undefined) {
      addNote(node, { code: "tuple", level: "warning", message: context.words.text("dataModel.schema.tuple") });
    } else if (schema.items !== undefined) {
      node.items = read(schema.items, "", entriesPath(path), context, refs, depth + 1);
      // A list of choices keeps the choices on its entries.
      if (options && options.length > 0 && !node.items.options) {
        node.items.options = options;
      }
    }
    if (typeof schema.minItems === "number" && schema.minItems >= 1) {
      node.minItems = Math.floor(schema.minItems);
    }
    if (typeof schema.maxItems === "number" && Number.isFinite(schema.maxItems) && schema.maxItems >= 0) {
      node.maxItems = Math.floor(schema.maxItems);
    }
  }
  return node;
}

/**
 * The data model a JSON Schema describes. The schema must describe an object at the top —
 * the answers of a form are always an object — and throws otherwise.
 */
export function dataModelFromJsonSchema(schema: unknown, given?: BuilderWords): DataModel {
  const words = areaWords(given);
  if (!isRecord(schema)) {
    throw new Error(words.text("dataModel.schema.notObject"));
  }
  const context: ReadContext = {
    count: 0,
    expanded: 0,
    root: schema,
    targets: new Map(),
    ignored: new Set(),
    words,
    keys: { objects: new WeakMap(), strings: new Map() }
  };
  const root = read(schema, "", "", context, [], 0);
  if (root.kind !== "object") {
    throw new Error(words.text("dataModel.schema.topObject"));
  }
  const model: DataModel = { source: "schema", root, notes: [] };
  if (root.label) {
    model.title = root.label;
  }
  if (root.description) {
    model.description = root.description;
  }
  if (context.ignored.size > 0) {
    model.notes.push({
      code: "ignored-keywords",
      level: "info",
      message: words.text("dataModel.schema.ignored", {
        keywords: [...context.ignored].sort().join(words.text("dataModel.sep"))
      })
    });
  }
  return model;
}
