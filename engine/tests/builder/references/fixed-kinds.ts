/**
 * The references the frozen legacy oracles read wrongly, and the code under test now reads as
 * their consumers do. A differential that compares a reader or a rewriter whose answer changed
 * for one of them takes the matching mask: each takes exactly that kind out of a copy of what it
 * compares (or the journey, layout or text that holds it), so everything else is still held to
 * the oracle byte for byte. Each mask names the behaviour that changed.
 */
import { validateJourneyShape } from "../../../form-engine/core/schema/journey.js";
import type { ComponentNode } from "../../../form-engine/core/schema/types.js";
import { buildDataPaths } from "../../../form-engine/core/tree/data-scope.js";
import { isRecord } from "../../../form-engine/core/util/values.js";

/** Whether a journey condition is an expression tree (or the object form's `expression`), not a formula. */
function isConditionTree(condition: unknown): boolean {
  return isRecord(condition) && (typeof condition.kind === "string" || isRecord(condition.expression));
}

/** Whether a journey condition's text spells a scoped read (`row.`, `ancestor.`). */
function spellsScopedRead(condition: unknown): boolean {
  let text: string | undefined;
  if (typeof condition === "string") {
    text = condition;
  } else if (isRecord(condition) && typeof condition.formula === "string") {
    text = condition.formula;
  }
  return text !== undefined && /(^|[^A-Za-z0-9_.])(row|ancestor)\./.test(text);
}

/** The journeys of a journeys' block, or the one journey given. */
function journeysOf(value: unknown): unknown[] {
  if (isRecord(value) && Array.isArray(value.pages)) {
    return [value];
  }
  return isRecord(value) && Array.isArray(value.journeys) ? value.journeys : [];
}

/** Each node a journey page holds, and what it holds, with `visit` on it. */
function eachOwnNode(journeys: unknown, visit: (node: Record<string, unknown>) => void): void {
  const walk = (node: unknown): void => {
    if (!isRecord(node)) {
      return;
    }
    visit(node);
    for (const group of isRecord(node.children) ? Object.values(node.children) : []) {
      (Array.isArray(group) ? group : []).forEach(walk);
    }
  };
  for (const journey of journeysOf(journeys)) {
    for (const page of isRecord(journey) && Array.isArray(journey.pages) ? journey.pages : []) {
      (isRecord(page) && Array.isArray(page.components) ? page.components : []).forEach(walk);
    }
  }
}

/** Each route of every journey page, with `visit` on it. */
function eachRoute(journeys: unknown, visit: (route: Record<string, unknown>) => void): void {
  for (const journey of journeysOf(journeys)) {
    for (const page of isRecord(journey) && Array.isArray(journey.pages) ? journey.pages : []) {
      for (const route of isRecord(page) && Array.isArray(page.routes) ? page.routes : []) {
        if (isRecord(route)) {
          visit(route);
        }
      }
    }
  }
}

/** A journey condition held where `drop` says: a node's rule taken out, a route's condition taken out (the route stays). */
function dropConditions(journeys: unknown, drop: (condition: unknown) => boolean): void {
  eachOwnNode(journeys, (node) => {
    if (isRecord(node.rules)) {
      for (const [key, rule] of Object.entries(node.rules)) {
        if (drop(rule)) {
          delete node.rules[key];
        }
      }
    }
  });
  eachRoute(journeys, (route) => {
    if (route.when !== undefined && drop(route.when)) {
      delete route.when;
    }
  });
}

/**
 * A journey condition whose text reads `row.` or `ancestor.`: a journey condition has no entry
 * or ancestor in scope, so such a read names no field, and a rename now leaves it in a formula as
 * it always left it in a tree (the legacy rename followed it in a formula).
 */
export function withoutScopedJourneyConditions<T>(journeys: T): T {
  const copy = structuredClone(journeys);
  dropConditions(copy, spellsScopedRead);
  return copy;
}

/**
 * For a delete: a journey condition stored as an expression tree (the legacy delete never read
 * one), one whose text reads `row.` or `ancestor.` (the legacy delete read an `ancestor.` read as
 * the field's), and a worked-out value's formula (it reads the page's own fields, and the legacy
 * delete dropped a value whose formula spelt a form component), and a Check answers step's wording
 * of a row (now listed and cleared).
 */
export function withoutJourneyConditionsDeleteReadsNow<T>(journeys: T): T {
  const copy = structuredClone(journeys);
  dropConditions(copy, (condition) => isConditionTree(condition) || spellsScopedRead(condition));
  eachOwnNode(copy, (node) => {
    if (node.type === "journey-value" && isRecord(node.configuration)) {
      delete node.configuration.value;
    }
  });
  // A Check answers step's wording of a row, which the legacy delete neither listed nor cleared.
  for (const journey of journeysOf(copy)) {
    for (const page of isRecord(journey) && Array.isArray(journey.pages) ? journey.pages : []) {
      if (isRecord(page) && isRecord(page.review)) {
        delete page.review.labels;
      }
    }
  }
  return copy;
}

/** Each node of every generated layout's tree, with `visit` on it. */
function eachPdfNode(pdf: unknown, visit: (node: Record<string, unknown>) => void): void {
  const walk = (node: unknown): void => {
    if (!isRecord(node)) {
      return;
    }
    visit(node);
    for (const group of isRecord(node.children) ? Object.values(node.children) : []) {
      (Array.isArray(group) ? group : []).forEach(walk);
    }
  };
  for (const layout of isRecord(pdf) && Array.isArray(pdf.layouts) ? pdf.layouts : []) {
    if (isRecord(layout) && layout.kind === "generated") {
      walk(layout.root);
    }
  }
}

/** For a delete: a text block's expression tree, which the legacy delete never read (it is now listed and cleared). */
export function withoutPdfExpressions<T>(pdf: T): T {
  const copy = structuredClone(pdf);
  eachPdfNode(copy, (node) => {
    if (isRecord(node.configuration)) {
      delete node.configuration.expression;
    }
  });
  return copy;
}

/** For a delete: the printed form's header and footer, whose placeholders the legacy delete neither listed nor cleared. */
export function withoutPrintSlots<T extends { configuration?: unknown }>(root: T): T {
  const copy = structuredClone(root);
  if (isRecord(copy.configuration)) {
    delete copy.configuration.print;
  }
  return copy;
}

/**
 * For a rename of the journeys' block: a journey the journeys' reader refuses, which the legacy
 * rename left as it was while a delete read it (a rename now follows every journey a delete reads).
 */
export function withoutRefusedJourneys<T>(journeys: T): T {
  const copy: unknown = structuredClone(journeys);
  if (isRecord(copy) && Array.isArray(copy.journeys)) {
    copy.journeys = copy.journeys.filter((journey: unknown) => validateJourneyShape(journey).length === 0);
  }
  return copy as T;
}

/**
 * For the layouts' missing bindings: a generated layout's field binding (`componentId`), which the
 * legacy check read as an id alone, and now reads as the renderer resolves it (an id, else a value
 * path outside any collection).
 */
export function withoutPdfFieldBindings<T>(pdf: T): T {
  const copy = structuredClone(pdf);
  eachPdfNode(copy, (node) => {
    if (node.type === "pdf-field" && isRecord(node.configuration)) {
      delete node.configuration.componentId;
    }
  });
  return copy;
}

/**
 * For a delete: a generated layout's field binding (`componentId`) that is the id of one component
 * and the value path of another. The renderer prints the component whose id it is, so a delete of
 * the other no longer lists or clears it (the legacy delete read it by the path as well).
 */
export function withoutPdfFieldBindingsIdAndPath<T>(pdf: T, root: ComponentNode): T {
  const paths = buildDataPaths(root);
  const ambiguous = new Set<string>();
  for (const [id, path] of paths) {
    if (path !== id && paths.has(path)) {
      ambiguous.add(path);
    }
  }
  const copy = structuredClone(pdf);
  eachPdfNode(copy, (node) => {
    if (
      node.type === "pdf-field" &&
      isRecord(node.configuration) &&
      ambiguous.has(node.configuration.componentId as string)
    ) {
      delete node.configuration.componentId;
    }
  });
  return copy;
}

/**
 * For an open designer's follow-up: a field's or a template source's component id that is no id
 * (it holds a `.` or a `[`). A field's such binding is a value path, which now follows a move of
 * the data as the renderer resolves it; a template source's names nothing, as the fill reads the
 * id alone, and no longer follows as the leading name of a path in an open designer.
 */
export function isComponentIdThatIsNoId(key: string, value: unknown): boolean {
  return (key === "componentId" || key === "source.componentId") && typeof value === "string" && /[.[]/.test(value);
}

/**
 * For an open designer's follow-up: a bare placeholder led by a word the frozen oracles read as a
 * scope (`{{host.x}}`, `{{row.x}}`, `{{ancestor.x}}`, `{{component.x}}`). The oracles leave one as
 * written; a bare name now always reads a field (#92), so it follows a rename or a move of that
 * field's data. The fixtures hold none (`withoutRendererPlaceholders`), but a rename to `host` or
 * `row` makes one in an open tree, and from the next step on the two differ by design. Whether
 * `text` (a text, or a tree's and its drafts' JSON) holds one.
 */
export function spellsScopeWordPlaceholder(text: string): boolean {
  return /\{\{\s*(?:host|row|ancestor|component)\.[^{}]*\}\}/.test(text);
}

/**
 * For a duplicate (`copyOf`): the key each rule of the copy reads in its grid row (`row.<key>`), or
 * in a section copied with it (`pluck(<copy>, "<key>")`). A copied row field with no data key takes
 * its row key from its id, which the copy renames, so the copy's rules now read the copy's keys
 * (#59); the frozen copy left them reading the original's. Each such read is masked to `row.*` or
 * `pluck(<copy>, "*")`, in a copy of the copied subtree. The key plucked from a section that was
 * not copied (`copies`: the ids of the copy) is no such read, and stays.
 */
export function withRowKeyReadsMasked<T>(node: T, copies: ReadonlySet<string>): T {
  return withRowKeyReadsMaskedIn(node, (id) => copies.has(id));
}

/** Each rule's `row.<key>` read masked to `row.*`, and the key each plucks from a section `copied` picks to `*`, in place, in a rules object. */
export function maskRowKeyReads(rules: Record<string, unknown>, copied: (id: string) => boolean): void {
  const mask = (text: string): string =>
    text
      .replace(/(^|[^A-Za-z0-9_.`])row\.[A-Za-z_][A-Za-z0-9_-]*/g, "$1row.*")
      .replace(
        /(\bpluck\(\s*`?([A-Za-z][A-Za-z0-9_-]*)`?\s*,\s*)("[^"\\]*"|'[^'\\]*')/g,
        (whole, before: string, section: string) => (copied(section) ? `${before}"*"` : whole)
      );
  for (const [key, rule] of Object.entries(rules)) {
    if (typeof rule === "string") {
      rules[key] = mask(rule);
    } else if (isRecord(rule) && typeof rule.formula === "string") {
      rule.formula = mask(rule.formula);
    }
  }
}

/**
 * {@link withRowKeyReadsMasked} over a whole tree, for the nodes `masked` picks by id alone: a
 * run that duplicates components and goes on editing (the controller fuzz) masks the copies'
 * reads, every other node's rules still held to the oracle byte for byte.
 */
export function withRowKeyReadsMaskedIn<T>(node: T, masked: (id: string) => boolean): T {
  const copy = structuredClone(node);
  const walk = (value: unknown): void => {
    if (!isRecord(value)) {
      return;
    }
    if (isRecord(value.rules) && typeof value.id === "string" && masked(value.id)) {
      maskRowKeyReads(value.rules, masked);
    }
    for (const group of isRecord(value.children) ? Object.values(value.children) : []) {
      (Array.isArray(group) ? group : []).forEach(walk);
    }
  };
  walk(copy);
  return copy;
}
