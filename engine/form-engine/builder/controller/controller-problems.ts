/**
 * The checks behind a held-back Save and the notes beside a box: what is wrong with a draft, in
 * words, by the property it belongs to. Kept apart from the controller, which asks for them per
 * component and keeps the answer for a revision.
 */
import type { ComponentNode } from "../../core/schema/types.js";
import {
  kernelStructureLimitsInverted,
  kernelStructureMessage,
  kernelStructureNameMax,
  kernelStructureVersionMax
} from "../../core/expressions/definition-structure.js";
import { isPrototypeName } from "../../core/tree/prototype-names.js";
import { asRecord, isRecord } from "../../core/util/values.js";
import { validationCodesRaisedBy } from "../../validation/core/field-constraints.js";
import { ENGINE_VALIDATION_CODES } from "../../core/localization/validation-messages.js";
import { paperOnlyApplies, readComponentPrintSettings } from "../../render/core/print-options.js";
import { assertValidComponentId } from "../../core/tree/component-id.js";
import { NESTING_MAX, nestsPast } from "../../core/tree/nesting.js";
import { DATA_GRID_COMPONENT_TYPE, DATA_GRID_ROWS_CAP } from "../../core/schema/data-grid.js";
import { DATA_KEY_PROPERTY } from "../../core/tree/data-scope.js";
import { TABS_COMPONENT_TYPE, readTabDescriptors } from "../../render/core/tab-descriptors.js";
import { FORM_ROOT_COMPONENT_TYPE } from "../property-editor/inspector-model.js";
import { kernelParseFormula } from "../../core/expressions/formula.js";
import { formulaFunctionSignatures } from "../../core/expressions/function-table.js";
import type { Expression } from "../../core/expressions/expression.js";
import { ruleExpression, ruleText } from "../property-editor/rule-source.js";
import { componentName } from "../component-name.js";
import { formulaErrorText } from "../logic/builder-texts.js";
import { refusesForm, unownedReadText, unownedReadsOf, type UnownedRead } from "../logic/unowned-reads.js";
import {
  SCOPE_DATA_PROPERTY,
  rowBoundOf,
  renameDataProblem,
  checkDataKeyFor,
  checkScopeDataFor
} from "./controller-data-paths.js";
import type { ControllerInternals } from "./controller-internals.js";
import { readPropertyPath } from "../../core/tree/property-path.js";
import { canonicalJson } from "./controller-property-paths.js";
import { ancestorsOf } from "./controller-tree-shape.js";
import type { FormIdentity, BuilderNote, BuilderProblem } from "./controller-types.js";
import { newlyRepeatedChromeId } from "./translation-rules.js";
import { kernelKindBase } from "../../core/schema/component-kinds.js";
import { kernelOptionChoiceOf } from "../../validation/wasm/portable-options.js";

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
  const next = isRecord(after) ? after.pageId : undefined;
  if (typeof next !== "string" || !isPrototypeName(next.trim())) {
    return undefined;
  }
  const previous = isRecord(before) ? before.pageId : undefined;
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
  if (!isRecord(node.configuration)) {
    return [];
  }
  const configuration = node.configuration;
  const code = "component.limits.inverted";
  const message = kernelStructureMessage(code, undefined);
  const notes: BuilderNote[] = [];
  if (
    kernelStructureLimitsInverted(node.type, { minLength: configuration.minLength, maxLength: configuration.maxLength })
  ) {
    notes.push({ target: "maxLength", message, severity: "warning", code });
  }
  if (kernelStructureLimitsInverted(node.type, { min: configuration.min, max: configuration.max })) {
    notes.push({ target: "max", message, severity: "warning", code });
  }
  return notes;
}

/**
 * Why `nextIdRaw` cannot be `currentId`'s new id, or `undefined`. `reserved: false` leaves out an
 * id kept off new nodes ({@link BuilderController.reservedIdError}), for a caller that says it
 * after the tree owner's own word on the id ({@link problemsOf}).
 */
export function validateId(
  controller: ControllerInternals,
  currentId: string,
  nextIdRaw: string,
  options: { reserved?: boolean } = {}
): string | undefined {
  const nextId = nextIdRaw.trim();
  if (nextId === currentId) {
    return undefined;
  }
  if (nextId.length === 0) {
    return "ID is required.";
  }
  // The form's root is the definition, not a component: its id is never re-seated (`renameWith`
  // refuses it), so a new one is refused as it is typed rather than at Save.
  if (currentId === controller.rootId()) {
    return controller.builderWords().text("controller.renameFailed");
  }
  if (controller.editor.componentTree().find(nextId)) {
    return `ID "${nextId}" already exists.`;
  }
  const claimed = controller.claimedIdError(nextId);
  if (claimed) {
    return claimed;
  }
  try {
    assertValidComponentId(nextId);
  } catch (error) {
    return error instanceof Error ? error.message : controller.builderWords().text("controller.idInvalid");
  }
  // A Save writes the draft's configuration with the id: a data key it clears or sets moves
  // the answer as much as the id does, so the two are checked together.
  return (
    renameDataProblem(controller, currentId, nextId, controller.drafts.get(currentId)?.configuration) ??
    (options.reserved === false ? undefined : controller.reservedIdError(nextId))
  );
}

/**
 * Everything holding back a Save of `componentId`'s draft, in the order a panel lists them:
 * a pending id that cannot be used, a CSS class the renderer would drop, a data key that is
 * unusable or clashes, then what the tree's owner checks of the properties the
 * draft changes (`BuilderControllerOptions.problems`). Kept per component — the Form panel asks about the root
 * and the inspector about the selection, and neither is held back by the other's problem.
 * Empty for a component with nothing wrong, or none at all.
 */
export function problemsOf(controller: ControllerInternals, componentId: string | undefined): BuilderProblem[] {
  if (componentId === undefined || !controller.editor.componentTree().find(componentId)) {
    return [];
  }
  const cached = problemCacheOf(controller).byId.get(componentId);
  if (cached) {
    return cached.map((problem) => ({ ...problem }));
  }
  const problems: BuilderProblem[] = [];
  const draft = controller.drafts.get(componentId);
  const idProblem = draft ? validateId(controller, componentId, draft.id, { reserved: false }) : undefined;
  if (idProblem) {
    problems.push({ target: "id", message: idProblem });
  } else {
    const twins = twinCount(controller, componentId);
    // A form written elsewhere can carry one id twice; it opens (Save is never refused for a
    // problem), but every edit by that id reaches the first only, so the id box
    // says so until a draft gives the twin an id of its own.
    if (twins > 1 && (draft === undefined || draft.id.trim() === componentId)) {
      problems.push({
        target: "id",
        message: `${twins} components have the id "${componentId}"; give each an id of its own (edits by this id reach the first one only).`
      });
    }
  }
  const cssProblem = controller.checkCssClassesFor(componentId).error;
  if (cssProblem) {
    problems.push({ target: "cssClass", message: cssProblem });
  }
  const keyProblem = checkDataKeyFor(controller, componentId);
  if (keyProblem) {
    problems.push({ target: DATA_KEY_PROPERTY, message: keyProblem });
  } else {
    const scopeProblem = checkScopeDataFor(controller, componentId);
    if (scopeProblem) {
      problems.push({ target: SCOPE_DATA_PROPERTY, message: scopeProblem });
    }
  }
  problems.push(...identityProblemsFor(controller, componentId));
  problems.push(...rowBoundProblemsFor(controller, componentId));
  problems.push(...chromeIdProblemsFor(controller, componentId));
  problems.push(...pageIdProblemsFor(controller, componentId));
  problems.push(...nestingProblemsFor(controller, componentId));
  problems.push(...paperOnlyProblemsFor(controller, componentId));
  // An id kept off new nodes is said last, when nothing more telling (the tree owner's word) is.
  const reserved = draft && draft.id.trim() !== componentId ? controller.reservedIdError(draft.id.trim()) : undefined;
  for (const problem of [
    ...ruleProblemsFor(controller, componentId),
    ...hookProblemsFor(controller, componentId),
    ...(reserved ? [{ target: "id", message: reserved }] : [])
  ]) {
    if (!problems.some((known) => known.target === problem.target)) {
      problems.push(problem);
    }
  }
  controller.problemCache.byId.set(componentId, problems);
  return problems.map((problem) => ({ ...problem }));
}

/** What the checks have worked out at the controller's revision: started afresh at a new one, but for the parsed formulas. */
function problemCacheOf(controller: ControllerInternals): ControllerInternals["problemCache"] {
  if (controller.problemCache.revision !== controller.revision) {
    controller.problemCache = {
      revision: controller.revision,
      byId: new Map(),
      formulas: controller.problemCache.formulas
    };
  }
  return controller.problemCache;
}

/**
 * The rules of the form that read a value no component stores, with each open
 * draft's rules in place of the stored ones, worked out once per revision ({@link findUnownedReads}).
 */
export function unownedReads(controller: ControllerInternals): readonly UnownedRead[] {
  const cache = problemCacheOf(controller);
  cache.unowned ??= findUnownedReads(controller);
  return cache.unowned;
}

/**
 * {@link unownedReads} of the tree as it stands, for a caller in the middle of an edit no revision
 * counts yet. None for a tree that is not a form's: a journey's or a layout's nodes read the form's
 * answers, not each other's.
 */
export function findUnownedReads(controller: ControllerInternals): UnownedRead[] {
  const root = controller.editor.snapshot();
  if (root.type !== FORM_ROOT_COMPONENT_TYPE) {
    return [];
  }
  const cache = controller.problemCache;
  const formulas = new Map<string, Expression>();
  const signatures = controller.formulaSignaturesSource?.();
  const found = unownedReadsOf(withDraftedRules(controller, root), (source) => {
    const text = ruleText(source);
    const tree = (text === undefined ? undefined : cache.formulas.get(text)) ?? ruleExpression(source, signatures);
    if (text !== undefined && tree !== undefined) {
      formulas.set(text, tree);
    }
    return tree;
  });
  cache.formulas = formulas;
  return found;
}

/** `root` with the rules of each component that has an open draft as the draft holds them. */
function withDraftedRules(controller: ControllerInternals, root: ComponentNode): ComponentNode {
  if (controller.drafts.size === 0) {
    return root;
  }
  const visit = (node: ComponentNode): ComponentNode => {
    const draft = controller.drafts.get(node.id);
    const { rules, children, ...own } = node;
    const held = draft ? draft.rules : rules;
    return {
      ...own,
      ...(held ? { rules: held } : {}),
      ...(children
        ? { children: Object.fromEntries(Object.entries(children).map(([slot, group]) => [slot, group.map(visit)])) }
        : {})
    };
  };
  return visit(root);
}

/** An unowned read of the form's ({@link unownedReads}) in words, each component by its label, else its id. */
export function unownedReadMessage(controller: ControllerInternals, read: UnownedRead): string {
  const tree = controller.editor.componentTree();
  return unownedReadText(
    controller.editor.snapshot(),
    read,
    (id) => {
      const node = tree.find(id);
      return (node && componentName(node, { keys: ["label", "title"] })) ?? id;
    },
    controller.builderWords().options()
  );
}

/**
 * The note under a rule that reads a value no component stores: an error under a calculation or a
 * default, as the form does not open with it, and a warning under any other rule, whose read never
 * has an answer. A note, not a problem: the rule may have been left behind by a move, and
 * must not hold back a Save of anything else about the component. It carries no code: no
 * other finding says so. The assistant's formula check names a path that
 * is no field at all too, as a warning, with where it stands in the formula and the name it may mean.
 */
export function unownedReadNotes(
  controller: ControllerInternals,
  edited: ComponentNode,
  componentId: string
): BuilderNote[] {
  if (Object.keys(asRecord(edited.rules)).length === 0) {
    return [];
  }
  return unownedReads(controller)
    .filter((read) => read.componentId === componentId)
    .map((read) => ({
      target: `rules:${read.key}`,
      message: unownedReadMessage(controller, read),
      severity: refusesForm(read) ? ("error" as const) : ("warning" as const)
    }));
}

/** The note under an option filter, on a form's component: nothing evaluates the rule. Advisory, as it may stay. */
export function filterRuleNotes(controller: ControllerInternals, edited: ComponentNode): BuilderNote[] {
  if (!edited.rules?.filter || controller.editor.snapshot().type !== FORM_ROOT_COMPONENT_TYPE) {
    return [];
  }
  return [
    { target: "rules:filter", message: controller.builderWords().text("rules.note.filter"), severity: "warning" }
  ];
}

/** How many components of the committed tree carry `componentId` (counted once per revision). */
export function twinCount(controller: ControllerInternals, componentId: string): number {
  let twins = controller.problemCache.twins;
  if (twins === undefined) {
    twins = new Map([[controller.rootId(), 1]]);
    for (const node of controller.editor.componentTree().descendantsOf(controller.rootId())) {
      twins.set(node.id, (twins.get(node.id) ?? 0) + 1);
    }
    controller.problemCache.twins = twins;
  }
  return twins.get(componentId) ?? 0;
}

/**
 * {@link identityProblems} as `identity.id` / `identity.version` problems of the form root, so
 * the Save that {@link commitDraft} would refuse leads to them like every other held-back Save
 * instead of doing nothing.
 */
export function identityProblemsFor(controller: ControllerInternals, componentId: string): BuilderProblem[] {
  if (componentId !== controller.rootId()) {
    return [];
  }
  const found = controller.identityProblems();
  const problems: BuilderProblem[] = [];
  if (found.id) {
    problems.push({ target: "identity.id", message: found.id });
  }
  if (found.version) {
    problems.push({ target: "identity.version", message: found.version });
  }
  return problems;
}

/**
 * The settings and rules of `componentId`'s draft that would nest the form past
 * {@link NESTING_MAX} where the component now sits. Each was measured where it was typed, but a
 * move since may have put the component deeper; what the draft holds unchanged moved with the
 * committed tree, which never nests past the limit, so only a changed value can be at fault.
 */
export function nestingProblemsFor(controller: ControllerInternals, componentId: string): BuilderProblem[] {
  const draft = controller.drafts.get(componentId);
  if (!draft) {
    return [];
  }
  // The component's record (three levels per ancestor, the root's at 1), then `configuration`
  // or `rules`, then the setting or rule itself.
  const holder = 3 * controller.editor.componentTree().ancestorsOf(componentId).length + 2;
  const words = (what: string) =>
    `The value for "${what}" nests more than ${NESTING_MAX} levels deep, counted from the form's root (rules, settings and components together).`;
  const problems: BuilderProblem[] = [];
  for (const [key, value] of Object.entries(isRecord(draft.configuration) ? draft.configuration : {})) {
    if (nestsPast(value, NESTING_MAX - holder)) {
      problems.push({ target: key, message: words(key) });
    }
  }
  for (const [key, rule] of Object.entries((draft.rules ?? {}) as Record<string, unknown>)) {
    if (nestsPast(rule, NESTING_MAX - holder)) {
      problems.push({ target: `rules:${key}`, message: words(key) });
    }
  }
  return problems;
}

/**
 * The words for a header or footer part id the other region (or a sibling) already uses (ids are
 * unique across both regions, since a part's translations are keyed by it).
 */
export function repeatedChromeIdMessage(controller: ControllerInternals, id: string): string {
  return controller.builderWords().text("controller.repeatedPartId", { id });
}

/**
 * The root's chrome as its draft holds it, when it repeats a part id the committed chrome did
 * not (the agent's writes refuse the same, `repeatedChromeIds`): a problem under the
 * chrome, so the Form panel's Save leads to it and nothing is written. An id the two regions
 * already shared is not made worse by a draft that leaves it alone.
 */
export function chromeIdProblemsFor(controller: ControllerInternals, componentId: string): BuilderProblem[] {
  if (componentId !== controller.rootId()) {
    return [];
  }
  const draft = controller.drafts.get(componentId);
  const node = controller.editor.componentTree().find(componentId);
  if (!draft || !node) {
    return [];
  }
  const repeated = newlyRepeatedChromeId(node.configuration, draft.configuration);
  return repeated === undefined ? [] : [{ target: "chrome", message: repeatedChromeIdMessage(controller, repeated) }];
}

/**
 * A component set to print on paper only (`print.on: "paper"`) that holds an answer, or holds
 * a component that does: the form still shows it on screen (`paperOnlyApplies`), so the box
 * says so. Read from the draft when there is one, so choosing another value clears it at once.
 * The inspector never offers the choice here; this is for a definition written elsewhere, or
 * a component moved into a place that holds answers.
 */
export function paperOnlyProblemsFor(controller: ControllerInternals, componentId: string): BuilderProblem[] {
  const node = controller.editor.componentTree().find(componentId);
  if (!node || componentId === controller.rootId()) {
    return [];
  }
  const configuration = controller.drafts.get(componentId)?.configuration ?? node.configuration;
  if (readComponentPrintSettings(configuration).on !== "paper" || paperOnlyApplies(node, controller.kindsOffered())) {
    return [];
  }
  return [{ target: "print.on", message: controller.builderWords().text("inspector.problem.paperOnly") }];
}

/** A journey page id `componentId`'s draft gives that no translation could be keyed by ({@link newReservedPageId}). */
export function pageIdProblemsFor(controller: ControllerInternals, componentId: string): BuilderProblem[] {
  const draft = controller.drafts.get(componentId);
  const node = controller.editor.componentTree().find(componentId);
  const reserved = draft && node ? newReservedPageId(node.configuration, draft.configuration) : undefined;
  return reserved === undefined ? [] : [{ target: "pageId", message: reservedPageIdMessage(reserved) }];
}

/** Throws, before any step is made, when a write would give a node a page id no translation could be keyed by. */
export function refuseReservedPageId(before: unknown, after: unknown): void {
  const reserved = newReservedPageId(before, after);
  if (reserved !== undefined) {
    throw new Error(reservedPageIdMessage(reserved));
  }
}

/** Throws, before any step is made, when a write to the root would repeat a part id the committed chrome did not ({@link chromeIdProblemsFor}). */
export function refuseRepeatedChromeId(
  controller: ControllerInternals,
  componentId: string,
  before: unknown,
  after: unknown
): void {
  if (componentId !== controller.rootId()) {
    return;
  }
  const repeated = newlyRepeatedChromeId(before, after);
  if (repeated !== undefined) {
    throw new Error(repeatedChromeIdMessage(controller, repeated));
  }
}

/**
 * A data grid's row bounds as its draft holds them: a bound past the cap
 * is said under its own box, and a maximum below the minimum under the maximum's. The form
 * still works with either (the grid reads a bound past the cap as the cap and a maximum below
 * the minimum as the minimum, `dataGridSettingsOf`), so this only tells the author that what
 * they typed is not what will be used. Kept to bounds the draft changes, like the tree owner's
 * own problems: a grid stored with a bad bound is not held up by it until someone edits one.
 */
export function rowBoundProblemsFor(controller: ControllerInternals, componentId: string): BuilderProblem[] {
  const node = controller.editor.componentTree().find(componentId);
  if (!node || node.type !== DATA_GRID_COMPONENT_TYPE || !controller.drafts.has(componentId)) {
    return [];
  }
  const draft = controller.drafts.get(componentId)!.configuration as Record<string, unknown>;
  const stored = (isRecord(node.configuration) ? node.configuration : {}) as Record<string, unknown>;
  const changed = (key: string): boolean => JSON.stringify(draft[key] ?? null) !== JSON.stringify(stored[key] ?? null);
  const words = controller.builderWords();
  const problems: BuilderProblem[] = [];
  const past: string[] = [];
  for (const key of ["minRows", "maxRows", "initialRows"]) {
    const bound = rowBoundOf(draft[key]);
    if (bound !== undefined && bound > DATA_GRID_ROWS_CAP) {
      past.push(key);
      if (changed(key)) {
        problems.push({ target: key, message: words.text("inspector.problem.rowsCap", { max: DATA_GRID_ROWS_CAP }) });
      }
    }
  }
  const min = rowBoundOf(draft.minRows);
  const max = rowBoundOf(draft.maxRows);
  if (
    min !== undefined &&
    max !== undefined &&
    max < min &&
    !past.includes("maxRows") &&
    (changed("minRows") || changed("maxRows"))
  ) {
    problems.push({ target: "maxRows", message: words.text("inspector.problem.rowsMaxBelowMin") });
  }
  return problems;
}

/**
 * The rules of `componentId`'s draft whose formula does not parse, as `rules:<key>` problems:
 * the Logic tab writes every keystroke to the draft as typed, so the draft always
 * equals the box, and this is what holds its Save back. Kept to the rules the draft changes:
 * a rule stored unparseable by someone else is said under its box, never a Save problem here.
 * The parser is given the built-in functions only; a call the controller does not know is
 * left to the panel, which knows the functions the host wired, and to the compile step.
 */
export function ruleProblemsFor(controller: ControllerInternals, componentId: string): BuilderProblem[] {
  const draft = controller.drafts.get(componentId);
  const node = controller.editor.componentTree().find(componentId);
  if (!draft || !node) {
    return [];
  }
  const committed = (node.rules ?? {}) as Record<string, unknown>;
  const problems: BuilderProblem[] = [];
  const rules: Array<{ key: string; drafted: unknown; stored: unknown }> = [];
  // A tree owner's own rule properties (see ruleTargets): the draft's value against the stored one.
  for (const path of controller.modeHooks.ruleTargets ?? []) {
    rules.push({
      key: path,
      drafted: readPropertyPath(draft.configuration, path),
      stored: readPropertyPath(node.configuration, path)
    });
  }
  for (const [key, rule] of Object.entries((draft.rules ?? {}) as Record<string, unknown>)) {
    rules.push({ key, drafted: rule, stored: committed[key] });
  }
  for (const { key, drafted, stored } of rules) {
    if (canonicalJson(drafted ?? null) === canonicalJson(stored ?? null)) {
      continue;
    }
    const text = ruleText(drafted);
    if (text === undefined || text.trim() === "") {
      continue;
    }
    const parsed = kernelParseFormula(text, formulaFunctionSignatures());
    if (!parsed.ok && parsed.code !== "unknownFunction") {
      problems.push({
        target: `rules:${key}`,
        message: formulaErrorText(parsed.code, parsed.params, controller.builderWords().options())
      });
    }
  }
  return problems;
}

/**
 * The tree owner's own problems with `componentId`'s draft (see
 * {@link BuilderControllerOptions.problems}), kept to those whose property the draft changes.
 */
export function hookProblemsFor(controller: ControllerInternals, componentId: string): BuilderProblem[] {
  const hook = controller.modeHooks.problems;
  const draft = controller.drafts.get(componentId);
  const node = controller.editor.componentTree().find(componentId);
  const edited = draft ? controller.editedNode(componentId) : undefined;
  if (!hook || !draft || !node || !edited) {
    return [];
  }
  const changes = (target: string): boolean =>
    target === "id"
      ? draft.id.trim() !== node.id
      : JSON.stringify(readPropertyPath(draft.configuration, target) ?? null) !==
        JSON.stringify(readPropertyPath(node.configuration, target) ?? null);
  return hook(edited, controller.editor.snapshot(), componentId)
    .filter((problem) => changes(problem.target))
    .map((problem) => ({ target: problem.target, message: problem.message }));
}

/**
 * What the tree's owner notes about `componentId` as it is being edited (see
 * {@link BuilderControllerOptions.notes}), then what the chosen binding asks to be noted
 * (its `unwordedErrors`): advisory, so neither {@link problemsOf} nor
 * {@link commitDraft} counts it. Empty without either, or without the component.
 */
export function notesOf(controller: ControllerInternals, componentId: string | undefined): BuilderNote[] {
  const hook = controller.modeHooks.notes;
  if (componentId === undefined) {
    return [];
  }
  const edited = controller.editedNode(componentId);
  if (!edited) {
    return [];
  }
  const tree = controller.editor.snapshot();
  const own = hook
    ? hook(edited, tree, componentId)
        .filter((note) => note.message.trim() !== "")
        .map((note) => ({
          ...(note.target !== undefined ? { target: note.target } : {}),
          message: note.message,
          ...(note.severity !== undefined ? { severity: note.severity } : {})
        }))
    : [];
  return [
    ...own,
    ...unwordedErrorNotes(controller, edited, tree, componentId),
    ...tabLabelNotes(controller, edited),
    ...invertedLimitNotes(edited),
    ...unownedReadNotes(controller, edited, componentId),
    ...filterRuleNotes(controller, edited),
    ...openChoiceNotes(controller, edited),
    ...(controller.drawingSource !== undefined ? controller.drawingNotes(controller.composeInspectorModel(edited)) : [])
  ];
}

/**
 * A select, radio or checkbox group (by its base type) that has no option of its own and names no
 * data source (`data.sourceId`): the validation program then has no list to hold its answer to.
 * A site that fills its options when it draws the form must hand the server the same options
 * (the run context's `choiceOptions`), or the server takes any answer of its shape. Under the
 * options box, advisory: the form saves and runs as it is.
 */
export function openChoiceNotes(controller: ControllerInternals, edited: ComponentNode): BuilderNote[] {
  const kinds = controller.kindsOffered();
  const choice = kernelOptionChoiceOf(edited, (type) => kernelKindBase(type, kinds));
  if (choice === undefined || choice.open !== true) {
    return [];
  }
  return [
    {
      target: "options",
      message: controller.builderWords().text("options.open.noServerCheck"),
      severity: "warning",
      code: "choice.options.open"
    }
  ];
}

/**
 * A tabs container's tabs with no label at all: the form shows them by place, never by id, so
 * the author is told to word them. Advisory.
 */
export function tabLabelNotes(controller: ControllerInternals, edited: ComponentNode): BuilderNote[] {
  if (edited.type !== TABS_COMPONENT_TYPE) {
    return [];
  }
  const descriptors = readTabDescriptors(edited);
  const notes: BuilderNote[] = [];
  Object.keys(edited.children ?? {}).forEach((slotId, index) => {
    const caption = descriptors.find((tab) => tab.id === slotId)?.label;
    if (typeof caption !== "string" || caption.trim() === "") {
      notes.push({
        message: controller.builderWords().text("i18n.tab.noLabel", { n: index + 1 }),
        severity: "warning"
      });
    }
  });
  return notes;
}

/**
 * The note a binding whose `unwordedErrors` is `"noted"` asks for (GOV.UK: each error written
 * for its question): which errors the component's own checks raise that no message words —
 * its own `messages`, a pattern's own message, or a container's or the form's messages above
 * it, which apply to it too. Under the messages box; the engine's wording stands in on the
 * form meanwhile.
 */
export function unwordedErrorNotes(
  controller: ControllerInternals,
  edited: ComponentNode,
  tree: ComponentNode,
  componentId: string
): BuilderNote[] {
  if (controller.chosenBindingObject()?.unwordedErrors !== "noted" || edited.type === FORM_ROOT_COMPONENT_TYPE) {
    return [];
  }
  const { children: _children, ...alone } = edited;
  const raised = validationCodesRaisedBy(alone as ComponentNode);
  if (raised.length === 0) {
    return [];
  }
  const worded = (value: unknown): boolean =>
    typeof value === "string"
      ? value.trim() !== ""
      : value !== undefined && value !== null && typeof value === "object";
  const catalogs = [edited, ...ancestorsOf(tree, componentId)].map((node) => asRecord(node.configuration).messages);
  const authored = (code: string): boolean =>
    catalogs.some(
      (catalog) => catalog !== null && typeof catalog === "object" && worded((catalog as Record<string, unknown>)[code])
    ) ||
    (code === "pattern" && worded(asRecord(edited.configuration).patternMessage));
  const unworded = raised.filter((code) => !authored(code));
  if (unworded.length === 0) {
    return [];
  }
  const names = unworded.map((code) => ENGINE_VALIDATION_CODES.find((entry) => entry.code === code)?.label ?? code);
  return [
    {
      target: "messages",
      message: `This design system asks for every error to be written for its question. This field has no message of its own for: ${names.join("; ")}. The engine's neutral wording stands in until you write one.`
    }
  ];
}
