/**
 * How the two answer-writing catalogues find a field in what the form draws: the path grammar, the
 * index of the drawn models, the table a row template field belongs to, the nearest names for a
 * misspelt one, and where a journey presentation's own field stands. Resolving a reference stays
 * with each catalogue, which reads its rows from its own runtime.
 */
import type { PresentationIndex } from "../../core/journey/presentation.js";
import { editDistance } from "../../core/util/edit-distance.js";
import type { RenderComponentModel } from "../../render/core/component-model.js";
import { unfillableStaticKind } from "./kinds.js";
import type { WritabilityPlace } from "./writability.js";

/** The runtime's own path grammar (the form's value paths), at most `FIELD_PATH_MAX` characters. */
export const FIELD_PATH_PATTERN = /^@?[A-Za-z0-9_-]+(\[\d+\])?(\.[A-Za-z0-9_-]+(\[\d+\])?)*$/u;
export const FIELD_PATH_MAX = 256;

const SUGGESTIONS_CAP = 5;
const SUGGESTION_DISTANCE = 3;

/** The drawn models by component id and by value path. */
export interface ModelIndex {
  /** The first model of each id that is not a row's copy (a row cell shares its template's id). */
  modelById: Map<string, RenderComponentModel>;
  /** Every value path drawn, row cells included; the first model wins a shared path. */
  modelByPath: Map<string, RenderComponentModel>;
}

/** What the form draws, as a field is looked up in it. */
export interface DrawnFields extends ModelIndex {
  models: readonly RenderComponentModel[];
  /** Row template field id → its key within an entry (`qty`). */
  rowKeys: Map<string, string>;
}

export function indexModels(models: readonly RenderComponentModel[]): ModelIndex {
  const modelById = new Map<string, RenderComponentModel>();
  const modelByPath = new Map<string, RenderComponentModel>();
  for (const model of models) {
    if (!modelById.has(model.id) || model.row === undefined) {
      modelById.set(model.id, model);
    }
    if (!modelByPath.has(model.valuePath)) {
      modelByPath.set(model.valuePath, model);
    }
    for (const entry of model.rows?.entries ?? []) {
      for (const cell of entry) {
        if (!modelByPath.has(cell.valuePath)) {
          modelByPath.set(cell.valuePath, cell);
        }
      }
    }
  }
  return { modelById, modelByPath };
}

/**
 * A budget timer for the wait on the drawn models, that can be disarmed once the race it guards is won (nothing is
 * left armed per read).
 */
export function budgetTimer(ms: number): { expired: Promise<"timer">; clear(): void } {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const expired = new Promise<"timer">((resolve) => {
    timer = setTimeout(() => resolve("timer"), ms);
  });
  return {
    expired,
    clear() {
      if (timer !== undefined) {
        clearTimeout(timer);
        timer = undefined;
      }
    }
  };
}

/** A row-entry path taken apart: `items[2].qty` → the collection, the row and the key within it. */
export interface RowPath {
  collection: string;
  index: number;
  key: string;
}

export function rowPathOf(path: string): RowPath | undefined {
  const match = /^(.*?)\[(\d+)\]\.(.+)$/u.exec(path);
  if (match === null) {
    return undefined;
  }
  const [, collection, index, key] = match;
  if (collection === undefined || index === undefined || key === undefined || collection.includes("[")) {
    return undefined;
  }
  return { collection, index: Number(index), key };
}

/** The table a row template field belongs to, when it is one. */
export function ownerOfTemplate(drawn: DrawnFields, model: RenderComponentModel): RenderComponentModel | undefined {
  if (!drawn.rowKeys.has(model.id) || model.row !== undefined) {
    return undefined;
  }
  let current = model.parentId !== undefined ? drawn.modelById.get(model.parentId) : undefined;
  while (current !== undefined) {
    if (current.rows !== undefined) {
      return current;
    }
    current = current.parentId !== undefined ? drawn.modelById.get(current.parentId) : undefined;
  }
  return undefined;
}

/** Up to five paths or ids within an edit distance of three of `ref`, nearest first. */
export function suggestionsFor(ref: string, drawn: DrawnFields): string[] {
  const candidates = new Set<string>();
  for (const model of drawn.models) {
    if (model.parentId === undefined || model.row !== undefined || unfillableStaticKind(model) !== undefined) {
      continue;
    }
    candidates.add(model.valuePath);
    candidates.add(model.id);
  }
  const lower = ref.toLowerCase();
  return [...candidates]
    .map((candidate) => ({ candidate, distance: editDistance(lower, candidate.toLowerCase()) }))
    .filter(({ distance }) => distance <= SUGGESTION_DISTANCE)
    .sort((a, b) => a.distance - b.distance || a.candidate.localeCompare(b.candidate))
    .slice(0, SUGGESTIONS_CAP)
    .map(({ candidate }) => candidate);
}

/**
 * The part of a running form that says which page a presentation's own field is drawn on. A tried
 * runtime's type shows only some of the index's records, so the index is typed loosely here and
 * each record is read when it is there.
 */
export interface PresentingRuntime {
  presentationIndex?(): object | undefined;
  journeyView?(): { pageId?: string | undefined } | undefined;
}

function placesIn(runtime: PresentingRuntime): Partial<Pick<PresentationIndex, "ownKeys" | "pageOf">> | undefined {
  return runtime.presentationIndex?.();
}

/**
 * Whether a model is a journey presentation's own value field: a node of kind
 * `"field"` whose answer the running presentation keeps under its own `@` key (`ownKeys`). The
 * presentation's other `@` nodes are not: its container, its own layouts and static drawings,
 * and the placeholders that stand for a form field drawn on the page (that field is written by
 * its own path).
 */
export function isOwnValueField(model: RenderComponentModel, runtime: PresentingRuntime): boolean {
  return model.valuePath.startsWith("@") && placesIn(runtime)?.ownKeys?.[model.id] === model.valuePath;
}

/**
 * Where an `@` model stands, for `writabilityOf`: whether it is an own value field on the journey's
 * current page. The drawn models hold every page's own nodes, so the page is read from the
 * presentation index, never from them; a model the index cannot place is on no page.
 */
export function placeOf(model: RenderComponentModel, runtime: PresentingRuntime): WritabilityPlace | undefined {
  if (!model.valuePath.startsWith("@")) {
    return undefined;
  }
  const page = placesIn(runtime)?.pageOf?.[model.id];
  return {
    ownFieldOnPage: isOwnValueField(model, runtime) && page !== undefined && page === runtime.journeyView?.()?.pageId
  };
}
