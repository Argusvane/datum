/**
 * How the journeys' references follow a component's rename. A page's question (an id in its
 * list, or a question node's `componentId`), an alias's `fills` and a worked-out value's `to`
 * follow when they are the old id exactly; a route's condition and the conditions of a node the
 * journey owns follow path by path ({@link renameConditionPaths}); a Check answers step's row
 * wording moves to the new id's key, in its place. A worked-out value's formula reads the page's
 * own fields (the overlay works it out from those alone), so it is left as written. Every journey
 * the index reads is followed, whether or not the journeys' reader accepts it, as a delete reads it.
 */
import type { JourneyConfiguration } from "../../core/schema/journey.js";
import { journeyLeadingSegment } from "../../core/journey/journey-shared.js";
import { isRecord } from "../../core/util/values.js";
import { mapRuleSourcePaths } from "../formula/rename.js";
import { collectJourneyReferences } from "./collect-journeys.js";
import { applyDocumentEdits, type DocumentEdit } from "./document-edits.js";
import type { PathSegment, Reference } from "./reference-types.js";

/** A path read from outside the form's answers: an entry's, an ancestor's, the host's or the component's own. */
export function isScopedPath(path: string): boolean {
  return (
    path === "component" ||
    path.startsWith("component.") ||
    path.startsWith("row.") ||
    path.startsWith("ancestor.") ||
    path.startsWith("host.")
  );
}

/** `path` with its leading segment `from` replaced by `to`; `path` itself when it does not lead with `from`. */
export function renamePathSegment(path: string, from: string, to: string): string {
  if (from === "" || from === to || isScopedPath(path) || journeyLeadingSegment(path) !== from) {
    return path;
  }
  return `${to}${path.slice(from.length)}`;
}

/**
 * A condition with every form-scoped path that leads with `from` renamed to lead with `to`, all
 * the way down, whatever the expression's shape: a tree's `path` nodes and a formula's paths
 * alike. A journey condition reads the form's answers by component id and has no entry, ancestor
 * or host in scope (the journeys' diagnostics refuse those reads), so a scoped path
 * ({@link isScopedPath}) names no field in a tree or in a formula. The condition itself when
 * none does.
 */
export function renameConditionPaths<T>(condition: T, from: string, to: string): T {
  if (from === "" || from === to) {
    return condition;
  }
  const formula = (text: string): string => mapRuleSourcePaths(text, (path) => renamePathSegment(path, from, to));
  const visit = (value: unknown): unknown => {
    if (typeof value === "string") {
      // A formula string: a condition on its own, or the object form's `formula` (see below).
      return formula(value);
    }
    if (Array.isArray(value)) {
      // Set inside the callback below, which the narrowing from this assignment cannot see.
      let changed = false as boolean;
      const next = value.map((item) => {
        const renamed = typeof item === "string" ? item : visit(item);
        changed ||= renamed !== item;
        return renamed;
      });
      return changed ? next : value;
    }
    if (!isRecord(value)) {
      return value;
    }
    if (value.kind === "path" && typeof value.path === "string") {
      const path = renamePathSegment(value.path, from, to);
      return path === value.path ? value : { ...value, path };
    }
    // Strings inside a tree are literals and names; only the object form's `formula` is a
    // formula (a node has a `kind`, the object form has none).
    const formulaKey = value.kind === undefined && typeof value.formula === "string" ? "formula" : undefined;
    // Set inside the callback below, which the narrowing from this assignment cannot see.
    let changed = false as boolean;
    const entries = Object.entries(value).map(([key, item]) => {
      const renamed = key === formulaKey || typeof item !== "string" ? visit(item) : item;
      changed ||= renamed !== item;
      return [key, renamed] as const;
    });
    // Defined, not assigned: a key such as `__proto__` stays a key of the copy, as written.
    return changed ? Object.fromEntries(entries) : value;
  };
  return typeof condition === "string" ? (formula(condition) as T) : (visit(condition) as T);
}

/** `labels` with the key `from` renamed `to`, in its place; the same object when it has no such key. A Check answers step words its rows by component id. */
export function renameReviewLabels<T extends Record<string, unknown>>(labels: T, from: string, to: string): T {
  if (!Object.prototype.hasOwnProperty.call(labels, from)) {
    return labels;
  }
  return Object.fromEntries(Object.entries(labels).map(([key, value]) => [key === from ? to : key, value])) as T;
}

/** The value at `path` under `document`. */
function valueAt(document: unknown, path: readonly PathSegment[]): unknown {
  let cursor = document;
  for (const segment of path) {
    cursor = (cursor as Record<PathSegment, unknown> | undefined)?.[segment];
  }
  return cursor;
}

/**
 * The edit one journey reference takes when `from` is renamed `to`, at its site under `document`
 * (the journeys' block, or a node of a journey designer's tree); none when it does not name `from`.
 */
export function renameJourneyEdit(
  document: unknown,
  reference: Reference,
  from: string,
  to: string
): Extract<DocumentEdit, { op: "set" }> | undefined {
  const { target, site } = reference;
  switch (reference.kind) {
    case "journey-question":
    case "journey-fills":
    case "journey-value-to":
      return target.type === "component" && target.id === from ? { path: site.path, op: "set", value: to } : undefined;
    case "journey-own-rule":
    case "journey-route-when": {
      const condition = target.type === "condition" ? target.source : undefined;
      const renamed = renameConditionPaths(condition, from, to);
      return renamed === condition ? undefined : { path: site.path, op: "set", value: renamed };
    }
    case "journey-review-label": {
      if (target.type !== "component" || target.id !== from) {
        return undefined;
      }
      const path = site.path.slice(0, -1);
      return {
        path,
        op: "set",
        value: renameReviewLabels(valueAt(document, path) as Record<string, unknown>, from, to)
      };
    }
    default:
      // A worked-out value's formula reads the page's own fields; a route's page and the default journey are no component.
      return undefined;
  }
}

/**
 * The journeys' block with the component `from` renamed to `to` in every journey it declares,
 * whether or not the journeys' reader accepts it: a delete reads every one of them, and a journey
 * refused now (two pages sharing an id, a node of the wrong shape) is one the author is fixing,
 * which would keep a stale id once fixed. Only the references the index found are rewritten, at
 * their own places, so nothing else in a refused journey is touched. Every other key is kept as
 * it is. The block itself when nothing in it names `from`.
 */
export function renameJourneyReferencesIn(
  configuration: JourneyConfiguration | undefined,
  from: string,
  to: string
): JourneyConfiguration | undefined {
  if (!Array.isArray(configuration?.journeys as unknown) || from === "" || from === to) {
    return configuration;
  }
  const edits = collectJourneyReferences(configuration)
    .map((reference) => renameJourneyEdit(configuration, reference, from, to))
    .filter((edit) => edit !== undefined);
  return applyDocumentEdits(configuration, edits);
}
