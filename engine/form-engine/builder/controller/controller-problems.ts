/**
 * The checks behind a held-back Save and the notes beside a box: what is wrong with a draft, in
 * words, by the property it belongs to. Kept apart from the controller, which asks for them per
 * component and keeps the answer for a revision.
 */
import type { ComponentNode } from "../../core/schema/types.js";
import { kernelStructureLimitsInverted, kernelStructureMessage, kernelStructureNameMax, kernelStructureVersionMax } from "../../core/expressions/definition-structure.js";
import { isPrototypeName } from "../../core/tree/prototype-names.js";
import { isPlainObject } from "./controller-property-paths.js";
import type { FormIdentity, BuilderNote } from "./controller-types.js";

/**
 * What is wrong with an identity's id and version against the kernel's limits, in words, by field
 * (the Identity section and {@link BuilderController.setIdentity} read the same limits).
 */
export function identityLimitProblems(identity: FormIdentity | undefined): { id?: string; version?: string } {
  const problems: { id?: string; version?: string } = {};
  if (identity && identity.id.trim().length > kernelStructureNameMax()) {
    problems.id = `The id can be at most ${kernelStructureNameMax()} characters.`;
  }
  if (identity && identity.version.trim().length > kernelStructureVersionMax()) {
    problems.version = `The version can be at most ${kernelStructureVersionMax()} characters.`;
  }
  return problems;
}

/**
 * The page id `after` (a configuration) gives its node that a map cannot key, when `before` did
 * not already have it. A journey page's texts are translated under its page id
 * (`translations.journeys.<journey>.pages.<page>`), and a map cannot hold a name every object has, so no write gives a page one; a page that already has one keeps it until renamed.
 */
export function newReservedPageId(before: unknown, after: unknown): string | undefined {
  const next = isPlainObject(after) ? after.pageId : undefined;
  if (typeof next !== "string" || !isPrototypeName(next.trim())) {
    return undefined;
  }
  const previous = isPlainObject(before) ? before.pageId : undefined;
  return previous === next ? undefined : next.trim();
}

/** The sentence the definition's structure check gives the same page id. */
export function reservedPageIdMessage(pageId: string): string {
  return kernelStructureMessage("journey.page.id.reserved", undefined, pageId);
}

/**
 * A note under the maximum when a field's limits contradict each other (`minLength` above
 * `maxLength`, a number's or a date's `min` above its `max`), as the definition's check reads
 * them and in its sentence: the run ignores such a pair, so it is a warning, never a problem
 * that holds a Save back.
 */
export function invertedLimitNotes(node: ComponentNode): BuilderNote[] {
  if (!isPlainObject(node.configuration)) {
    return [];
  }
  const configuration = node.configuration;
  const code = "component.limits.inverted";
  const message = kernelStructureMessage(code, undefined);
  const notes: BuilderNote[] = [];
  if (kernelStructureLimitsInverted(node.type, { minLength: configuration.minLength, maxLength: configuration.maxLength })) {
    notes.push({ target: "maxLength", message, severity: "warning", code });
  }
  if (kernelStructureLimitsInverted(node.type, { min: configuration.min, max: configuration.max })) {
    notes.push({ target: "max", message, severity: "warning", code });
  }
  return notes;
}
