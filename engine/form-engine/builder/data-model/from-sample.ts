import { isFileAttachment } from "../../core/schema/file-upload.js";
import type { BuilderWords } from "../logic/builder-texts.js";
import { areaWords } from "../data/data-texts-en.js";
import { MAX_DEPTH, MAX_SCHEMA_NODES } from "./from-json-schema.js";
import {
  addNote,
  assignKeys,
  entriesPath,
  joinDataModelPath,
  type DataModel,
  type DataModelNode
} from "./data-model.js";

/**
 * Reading a JSON sample: an example of the document a form should produce, whose
 * values say what kind each key holds. Every entry of a list is read and merged, so a key one
 * entry has and another lacks is still found; a value that is `null` in one place and text in
 * another is text that may be `null`.
 *
 * A sample says what a value looks like, never what is required or allowed — that is a JSON
 * Schema's to say — so nothing read here is required, and no choices are inferred.
 */

type StringFormat = "date" | "date-time" | "email" | "uri";

type Shape =
  | { kind: "null" }
  | { kind: "boolean"; nullable: boolean }
  | { kind: "number"; nullable: boolean }
  | { kind: "string"; nullable: boolean; formats: Set<StringFormat | "none">; multiline: boolean }
  | { kind: "file"; nullable: boolean }
  | { kind: "array"; nullable: boolean; items: Shape | undefined }
  | { kind: "object"; nullable: boolean; keys: Map<string, Shape> }
  | { kind: "mixed"; nullable: boolean; kinds: Set<string> }
  /** A list or object nested deeper than a read looks, left open. */
  | { kind: "deep"; nullable: boolean; was: "array" | "object" };

export interface DataModelFromSampleOptions {
  /** Text longer than this many characters reads as multi-line; default 80. */
  longText?: number;
  /** The words of the notes read here, in the builder's locale; English when absent. */
  words?: BuilderWords;
}

const DATE = /^(\d{4})-(\d{2})-(\d{2})$/;
const DATE_TIME = /^\d{4}-\d{2}-\d{2}[T ]\d{2}:\d{2}(:\d{2}(\.\d+)?)?(Z|[+-]\d{2}:?\d{2})?$/;
const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const URI = /^https?:\/\/\S+$/;

function formatOf(value: string): StringFormat | "none" {
  const date = DATE.exec(value);
  if (date) {
    const month = Number(date[2]);
    const day = Number(date[3]);
    return month >= 1 && month <= 12 && day >= 1 && day <= 31 ? "date" : "none";
  }
  if (DATE_TIME.test(value)) {
    return "date-time";
  }
  if (EMAIL.test(value)) {
    return "email";
  }
  if (URI.test(value)) {
    return "uri";
  }
  return "none";
}

/** One read of a sample: its options, and the places its shapes hold so far. */
interface SampleRead {
  longText: number;
  words: BuilderWords;
  /** Distinct places made so far: the top, each key of an object, each list's entries. */
  places: number;
}

/** Counts one more place, and ends the read past the schema reader's cap. */
function countPlace(read: SampleRead): void {
  read.places += 1;
  if (read.places > MAX_SCHEMA_NODES) {
    throw new Error(read.words.text("dataModel.sample.tooBig", { max: MAX_SCHEMA_NODES.toLocaleString("en-US") }));
  }
}

/** The kind a value reads as, as a shape names it; anything JSON lacks reads as its `typeof`. */
function kindOf(value: unknown, depth: number): Shape["kind"] | { other: string } {
  if (typeof value === "boolean" || typeof value === "number" || typeof value === "string") {
    return typeof value as "boolean" | "number" | "string";
  }
  if (Array.isArray(value)) {
    return depth > MAX_DEPTH ? "deep" : "array";
  }
  if (typeof value === "object" && value !== null) {
    if (isFileAttachment(value)) {
      return "file";
    }
    return depth > MAX_DEPTH ? "deep" : "object";
  }
  return { other: typeof value };
}

/** The kind a shape adds to a mixed one: a place left open by depth still names its own kind. */
function kindsOf(shape: Exclude<Shape, { kind: "null" }>): string[] {
  if (shape.kind === "mixed") {
    return [...shape.kinds];
  }
  return [shape.kind === "deep" ? shape.was : shape.kind];
}

/**
 * Folds one value of the sample into the shape read so far at its place, in place: `into` is
 * this read's own, so a list's entries merge into one shape and every key costs one visit, however
 * many entries a list has. A value nested deeper than `MAX_DEPTH` is not looked into.
 */
function absorb(into: Shape | undefined, value: unknown, read: SampleRead, depth: number): Shape {
  if (into === undefined) {
    countPlace(read);
  }
  if (value === null || value === undefined) {
    if (into === undefined || into.kind === "null") {
      return { kind: "null" };
    }
    into.nullable = true;
    return into;
  }
  const kind = kindOf(value, depth);
  if (into !== undefined && into.kind !== "null") {
    const same = typeof kind === "string" && into.kind === kind;
    if (!same || into.kind === "mixed") {
      const kinds = new Set(kindsOf(into));
      kinds.add(kindsOf(fresh(kind, value))[0]!);
      return { kind: "mixed", nullable: into.nullable, kinds };
    }
    absorbSame(into, value, read, depth);
    return into;
  }
  const shape = fresh(kind, value);
  if (into?.kind === "null") {
    shape.nullable = true;
  }
  absorbSame(shape, value, read, depth);
  return shape;
}

/** An empty shape of a value's kind, which `absorbSame` then fills from the value. */
function fresh(kind: ReturnType<typeof kindOf>, value: unknown): Exclude<Shape, { kind: "null" }> {
  if (typeof kind !== "string") {
    return { kind: "mixed", nullable: false, kinds: new Set([kind.other]) };
  }
  switch (kind) {
    case "string":
      return { kind, nullable: false, formats: new Set(), multiline: false };
    case "array":
      return { kind, nullable: false, items: undefined };
    case "object":
      return { kind, nullable: false, keys: new Map() };
    case "deep":
      return { kind, nullable: false, was: Array.isArray(value) ? "array" : "object" };
    default:
      return { kind: kind as "boolean" | "number" | "file", nullable: false };
  }
}

/** Folds a value into a shape of its own kind. */
function absorbSame(shape: Exclude<Shape, { kind: "null" }>, value: unknown, read: SampleRead, depth: number): void {
  switch (shape.kind) {
    case "string": {
      const text = value as string;
      // An empty value says nothing about the format the others agree on.
      if (text.trim() !== "") {
        shape.formats.add(formatOf(text));
      }
      shape.multiline ||= text.includes("\n") || text.length > read.longText;
      return;
    }
    case "array":
      for (const entry of value as unknown[]) {
        shape.items = absorb(shape.items, entry, read, depth + 1);
      }
      return;
    case "object":
      for (const [key, entry] of Object.entries(value as Record<string, unknown>)) {
        shape.keys.set(key, absorb(shape.keys.get(key), entry, read, depth + 1));
      }
      return;
    default:
      return;
  }
}

/** Places made so far by one read, held to the schema reader's cap. */
interface Count {
  places: number;
}

function toNode(shape: Shape, key: string, path: string, words: BuilderWords, count: Count): DataModelNode {
  count.places += 1;
  if (count.places > MAX_SCHEMA_NODES) {
    throw new Error(words.text("dataModel.sample.tooBig", { max: MAX_SCHEMA_NODES.toLocaleString("en-US") }));
  }
  switch (shape.kind) {
    case "null": {
      const node: DataModelNode = { key, path, kind: "null" };
      addNote(node, { code: "only-null", level: "info", message: words.text("dataModel.onlyNull") });
      return node;
    }
    case "boolean":
    case "number":
    case "file":
      return { key, path, kind: shape.kind, ...(shape.nullable ? { nullable: true } : {}) };
    case "string": {
      const node: DataModelNode = { key, path, kind: "string", ...(shape.nullable ? { nullable: true } : {}) };
      const formats = [...shape.formats];
      const only = formats.length === 1 ? formats[0] : undefined;
      if (only !== undefined && only !== "none") {
        node.format = only;
      } else if (shape.multiline) {
        node.format = "multiline";
      }
      return node;
    }
    case "deep": {
      const node: DataModelNode = { key, path, kind: "unknown", ...(shape.nullable ? { nullable: true } : {}) };
      addNote(node, { code: "too-deep", level: "warning", message: words.text("dataModel.sample.tooDeep") });
      return node;
    }
    case "mixed": {
      const node: DataModelNode = { key, path, kind: "unknown", ...(shape.nullable ? { nullable: true } : {}) };
      addNote(node, {
        code: "several-kinds",
        level: "warning",
        message: words.text("dataModel.sample.severalKinds", {
          kinds: [...shape.kinds].sort().join(words.text("dataModel.sep"))
        })
      });
      return node;
    }
    case "array": {
      const node: DataModelNode = { key, path, kind: "array", ...(shape.nullable ? { nullable: true } : {}) };
      if (shape.items) {
        node.items = toNode(shape.items, "", entriesPath(path), words, count);
      } else {
        addNote(node, { code: "empty-list", level: "warning", message: words.text("dataModel.sample.emptyList") });
      }
      return node;
    }
    case "object": {
      const node: DataModelNode = {
        key,
        path,
        kind: "object",
        children: [],
        ...(shape.nullable ? { nullable: true } : {})
      };
      // Each member is a place, so an object with more than the cap ends here, before its keys are made.
      if (count.places + shape.keys.size > MAX_SCHEMA_NODES) {
        throw new Error(words.text("dataModel.sample.tooBig", { max: MAX_SCHEMA_NODES.toLocaleString("en-US") }));
      }
      for (const { name, key: childKey, note } of assignKeys([...shape.keys.keys()])) {
        const child = toNode(shape.keys.get(name)!, childKey, joinDataModelPath(path, childKey), words, count);
        if (childKey !== name) {
          child.sourceKey = name;
        }
        if (note) {
          addNote(child, note);
        }
        node.children!.push(child);
      }
      return node;
    }
  }
}

/**
 * The data model a JSON sample implies. The sample must be an object at the top — the answers
 * of a form are always an object — and throws otherwise.
 */
export function dataModelFromSample(value: unknown, options: DataModelFromSampleOptions = {}): DataModel {
  if (!value || typeof value !== "object" || Array.isArray(value)) {
    throw new Error(areaWords(options.words).text("dataModel.sample.notObject"));
  }
  const words = areaWords(options.words);
  const shape = absorb(undefined, value, { longText: options.longText ?? 80, words, places: 0 }, 0);
  const root = toNode(shape, "", "", words, { places: 0 });
  return { source: "sample", root, notes: [] };
}
