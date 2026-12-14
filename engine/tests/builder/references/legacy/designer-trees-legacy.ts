// A frozen copy of the code the reference index replaced, kept as the differential tests' oracle.
import type { BuilderController } from "../../../../form-engine/builder/controller/builder-controller.js";
import { PRESENTATION_REFERENCE_TYPE, PRESENTATION_VALUE_TYPE } from "../../../../form-engine/core/schema/journey.js";
import {
  PDF_FIELD_COMPONENT_TYPE,
  PDF_REPEAT_COMPONENT_TYPE,
  PDF_SIGNATURE_COMPONENT_TYPE,
  PDF_TABLE_COMPONENT_TYPE,
  PDF_TEXT_COMPONENT_TYPE
} from "../../../../form-engine/core/schema/pdf-layout.js";
import type { ComponentNode } from "../../../../form-engine/core/schema/types.js";
import { isRecord } from "../../../../form-engine/core/util/values.js";
import { OWN_RULE_KEYS, renameConditionPaths, renameReviewLabels } from "./journey-rename-legacy.js";
import {
  renameAnswerPath,
  renameFormulaPath,
  renameInRuleSource,
  renamePlaceholderPaths,
  unparsedFormulaNaming,
  type ValuePathMoves
} from "./rename-legacy.js";

// --- rewrite-pdf.ts: the helpers the trees' followers call ---------------------------------

function renameInExpressionTree(value: unknown, from: string, to: string): unknown {
  if (from === "" || from === to) {
    return value;
  }
  if (Array.isArray(value)) {
    const next = value.map((item) => renameInExpressionTree(item, from, to));
    return next.some((item, at) => item !== value[at]) ? next : value;
  }
  if (!isRecord(value)) {
    return value;
  }
  if (value.kind === "path" && typeof value.path === "string") {
    const path = renameFormulaPath(value.path, from, to);
    return path === value.path ? value : { ...value, path };
  }
  let changed = false as boolean;
  const entries = Object.entries(value).map(([key, item]) => {
    const renamed = renameInExpressionTree(item, from, to);
    changed ||= renamed !== item;
    return [key, renamed] as const;
  });
  return changed ? Object.fromEntries(entries) : value;
}

function renameBinding(value: string, from: string, to: string, dataPath?: ValuePathMoves, key?: string): string {
  return key === "componentId" || key === "source.componentId"
    ? renameFormulaPath(value, from, to)
    : renameAnswerPath(value, from, to, dataPath);
}

// --- layout-conditions.ts --------------------------------------------------------------------

/** The configuration key a generated layout's node binds to the form by, per node type. */
const GENERATED_BINDING_KEYS: Readonly<Record<string, string>> = {
  [PDF_FIELD_COMPONENT_TYPE]: "componentId",
  [PDF_REPEAT_COMPONENT_TYPE]: "collectionPath",
  [PDF_TABLE_COMPONENT_TYPE]: "collectionPath"
};

/** The configuration key whose text takes `{{path}}` placeholders, per generated-layout node type. */
const GENERATED_PLACEHOLDER_KEYS: Readonly<Record<string, string>> = {
  [PDF_TEXT_COMPONENT_TYPE]: "text",
  [PDF_SIGNATURE_COMPONENT_TYPE]: "label"
};

/** The configuration key holding an expression tree that reads the form, per generated-layout node type. */
const GENERATED_EXPRESSION_KEYS: Readonly<Record<string, string>> = {
  [PDF_TEXT_COMPONENT_TYPE]: "expression"
};

/** One value a rename's follow-up writes into an open tree: a node's property, by its path. */
export interface TreeRenameWrite {
  componentId: string;
  propertyPath: string;
  value: unknown;
}

/**
 * What a rename's follow-up writes into one open tree: the committed values, written together,
 * then the unsaved values of the drafts that hold their own (`setProperties` writes a committed
 * value into an open draft as well, so a draft with a value of its own gets it back, renamed).
 */
export interface TreeRenameWrites {
  committed: TreeRenameWrite[];
  drafted: TreeRenameWrite[];
}

/**
 * How a rename's follow-up writes into an open tree. By default the committed values are one
 * step of the tree's history. `unrecorded` writes them with no entry at all: the PDF mode's
 * follow-up of a form rename, which is a part of the rename's own step of the form's history,
 * so the form's Undo and Redo carry the tree, and the tree's own Undo never meets it.
 */
export interface TreeRenameOptions {
  unrecorded?: boolean;
}

/** Writes `writes` into `controller`'s tree as {@link TreeRenameOptions} says. Whether anything was written. */
export function writeTreeRename(
  controller: BuilderController,
  writes: TreeRenameWrites,
  options: TreeRenameOptions = {}
): boolean {
  if (writes.committed.length > 0) {
    controller.setProperties(writes.committed, options.unrecorded ? { unrecorded: true } : {});
  }
  for (const draft of writes.drafted) {
    controller.setDraftProperty(draft.componentId, draft.propertyPath, draft.value);
  }
  return writes.committed.length > 0 || writes.drafted.length > 0;
}

/**
 * A form rename followed into one layout's open tree, where its condition rides on the root's
 * `when` and its fields name what they print: the committed condition, bindings, the
 * placeholders of its text blocks and signature captions and its text blocks' expressions are
 * rewritten in place, together (one step of the layout's history, or none with
 * `unrecorded`, {@link TreeRenameOptions}), and an unsaved condition the Rules tab holds is
 * renamed too rather than overwritten. The layout's other drafted edits stay as they were.
 * Whether anything was rewritten.
 */
export function followRenameInLayoutTree(
  controller: BuilderController,
  from: string,
  to: string,
  dataPath?: ValuePathMoves,
  options: TreeRenameOptions = {}
): boolean {
  const writes: TreeRenameWrites = { committed: [], drafted: [] };
  const visit = (node: ComponentNode): void => {
    const key = GENERATED_BINDING_KEYS[node.type];
    if (key !== undefined) {
      followBindingProperty(controller, node, key, key, from, to, dataPath, writes);
    }
    const textKey = GENERATED_PLACEHOLDER_KEYS[node.type];
    if (textKey !== undefined) {
      followStringProperty(
        controller,
        node,
        textKey,
        (text) => renamePlaceholderPaths(text, from, to, dataPath),
        writes
      );
    }
    const expressionKey = GENERATED_EXPRESSION_KEYS[node.type];
    if (expressionKey !== undefined) {
      // The committed tree in place, and an unsaved one the inspector holds renamed with it.
      const committed = isRecord(node.configuration) ? node.configuration[expressionKey] : undefined;
      const drafted = controller.hasPendingChanges(node.id)
        ? controller.draftProperty(node.id, expressionKey)
        : committed;
      const nextCommitted = renameInExpressionTree(committed, from, to);
      const nextDrafted = renameInExpressionTree(drafted, from, to);
      if (nextCommitted !== committed) {
        writes.committed.push({ componentId: node.id, propertyPath: expressionKey, value: nextCommitted });
      }
      if (JSON.stringify(drafted ?? null) !== JSON.stringify(committed ?? null) && nextDrafted !== drafted) {
        writes.drafted.push({ componentId: node.id, propertyPath: expressionKey, value: nextDrafted });
      }
    }
    for (const list of Object.values(node.children ?? {})) {
      list.forEach(visit);
    }
  };
  visit(controller.snapshot());
  const rootId = controller.rootId();
  const configuration = controller.snapshot().configuration;
  const committed = isRecord(configuration) ? configuration.when : undefined;
  const drafted = controller.hasPendingChanges(rootId) ? controller.draftProperty(rootId, "when") : committed;
  const ownDraft = JSON.stringify(drafted ?? null) !== JSON.stringify(committed ?? null);
  const nextCommitted = committed === undefined ? committed : renameInRuleSource(committed, from, to);
  const nextDrafted = drafted === undefined ? drafted : renameInRuleSource(drafted, from, to);
  if (nextCommitted !== committed) {
    writes.committed.push({ componentId: rootId, propertyPath: "when", value: nextCommitted });
  }
  if (ownDraft && (nextCommitted !== committed || nextDrafted !== drafted)) {
    writes.drafted.push({ componentId: rootId, propertyPath: "when", value: nextDrafted });
  }
  return writeTreeRename(controller, writes, options) || nextDrafted !== drafted;
}

/**
 * One bound property of `node` followed through a form rename: the committed value in place and
 * an unsaved one in the node's draft renamed with it, both added to `writes` (the caller writes
 * them, {@link writeTreeRename}); written at once, as one step of the layout's history, without
 * it. `key` is the configuration key the node stores it under, `property` the path the
 * controller edits it by (they differ for a template source: `source.componentId`). Whether
 * anything changed.
 */
export function followBindingProperty(
  controller: BuilderController,
  node: ComponentNode,
  key: string,
  property: string,
  from: string,
  to: string,
  dataPath?: ValuePathMoves,
  writes?: TreeRenameWrites
): boolean {
  return followStringProperty(
    controller,
    node,
    property,
    (value) => renameBinding(value, from, to, dataPath, key),
    writes,
    key
  );
}

/**
 * One text property of `node` (`text`, `source.text`) followed through a form rename by `rename`,
 * as {@link followBindingProperty} follows a binding: the committed value in place and an unsaved
 * one in the node's draft, both added to `writes`, or written at once without it. `key` is the
 * configuration key the value is stored under when it differs from `property`. Whether anything
 * changed.
 */
export function followStringProperty(
  controller: BuilderController,
  node: ComponentNode,
  property: string,
  rename: (value: string) => string,
  writes?: TreeRenameWrites,
  key: string = property
): boolean {
  const config = isRecord(node.configuration) ? node.configuration : {};
  const stored = property.includes(".")
    ? property.split(".").reduce<unknown>((value, part) => (isRecord(value) ? value[part] : undefined), config)
    : config[key];
  const committed = typeof stored === "string" ? stored : undefined;
  const draftValue = controller.hasPendingChanges(node.id) ? controller.draftProperty(node.id, property) : committed;
  const drafted = typeof draftValue === "string" ? draftValue : undefined;
  const own = writes ?? { committed: [], drafted: [] };
  let changed = false;
  if (committed !== undefined && rename(committed) !== committed) {
    own.committed.push({ componentId: node.id, propertyPath: property, value: rename(committed) });
    changed = true;
  }
  if (drafted !== undefined && drafted !== committed && rename(drafted) !== drafted) {
    own.drafted.push({ componentId: node.id, propertyPath: property, value: rename(drafted) });
    changed = true;
  }
  if (!writes) {
    writeTreeRename(controller, own);
  }
  return changed;
}

// --- pdf-template-designer.ts -----------------------------------------------------------------

/** A field or area formula a form rename could not follow in an open template designer (it does not parse). */
export interface TemplateRenameUnparsed {
  /** The widget's or area's node id. */
  nodeId: string;
  formula: string;
}

/**
 * A form rename followed into an open template designer's tree: every widget and area whose
 * source is an `expression` has it rewritten through `renameInRuleSource`, a component or path
 * source by its id or its data's move, a `template` fill's placeholders as value paths
 * (`renamePlaceholderPaths`), all of them together (one step of the tree's history,
 * or none with `unrecorded`, as the root's condition, `TreeRenameOptions`), and an unsaved
 * source in a node's draft is renamed too. A formula that spells the old id but does not parse
 * is left as written and listed.
 */
export function followRenameInTemplateTree(
  controller: BuilderController,
  from: string,
  to: string,
  dataPath?: ValuePathMoves,
  options: TreeRenameOptions = {}
): { changed: boolean; unparsed: TemplateRenameUnparsed[] } {
  const unparsed: TemplateRenameUnparsed[] = [];
  const writes: TreeRenameWrites = { committed: [], drafted: [] };
  let changed = false;
  const nodes: ComponentNode[] = [];
  const walk = (node: ComponentNode): void => {
    nodes.push(node);
    for (const list of Object.values(node.children ?? {})) {
      list.forEach(walk);
    }
  };
  walk(controller.snapshot());
  for (const node of nodes) {
    const config = isRecord(node.configuration) ? node.configuration : {};
    const committedSource =
      isRecord(config.source) && config.source.kind === "expression" ? config.source.expression : undefined;
    const drafted = controller.hasPendingChanges(node.id)
      ? controller.draftProperty(node.id, "source.expression")
      : committedSource;
    for (const text of new Set([committedSource, drafted])) {
      const naming = text === undefined ? undefined : unparsedFormulaNaming(text, from);
      if (naming !== undefined && !unparsed.some((entry) => entry.nodeId === node.id && entry.formula === naming)) {
        unparsed.push({ nodeId: node.id, formula: naming });
      }
    }
    // A component or path source follows too (the id or the leading name of the path).
    const sourceKind = isRecord(config.source) ? config.source.kind : undefined;
    if (
      sourceKind === "component" &&
      followBindingProperty(controller, node, "source.componentId", "source.componentId", from, to, dataPath, writes)
    ) {
      changed = true;
    } else if (
      sourceKind === "path" &&
      followBindingProperty(controller, node, "source.path", "source.path", from, to, dataPath, writes)
    ) {
      changed = true;
    } else if (
      sourceKind === "template" &&
      followStringProperty(
        controller,
        node,
        "source.text",
        (text) => renamePlaceholderPaths(text, from, to, dataPath),
        writes
      )
    ) {
      // A template fill's placeholders read the form by value path, as a path source does.
      changed = true;
    }
    const nextCommitted = committedSource === undefined ? undefined : renameInRuleSource(committedSource, from, to);
    const nextDrafted = drafted === undefined ? undefined : renameInRuleSource(drafted, from, to);
    if (committedSource !== undefined && nextCommitted !== committedSource) {
      writes.committed.push({ componentId: node.id, propertyPath: "source.expression", value: nextCommitted });
      changed = true;
    }
    if (drafted !== committedSource && drafted !== undefined && nextDrafted !== drafted) {
      writes.drafted.push({ componentId: node.id, propertyPath: "source.expression", value: nextDrafted });
      changed = true;
    }
  }
  writeTreeRename(controller, writes, options);
  return { changed, unparsed };
}

// --- journey-references.ts ---------------------------------------------------------------------

const DESIGNER_FRAME_TYPES: readonly string[] = ["journey", "journey-page", "journey-route"];

/** Whether a node of a designer tree is one of the journey's own: neither the designer's frame nor a question. */
function isOwnTreeNode(node: ComponentNode): boolean {
  return !DESIGNER_FRAME_TYPES.includes(node.type) && node.type !== PRESENTATION_REFERENCE_TYPE;
}

/** Every node of a designer tree, the root first, in document order, with a stack of its own (a layout of the journey's own nests). */
function treeNodes(root: ComponentNode): ComponentNode[] {
  const out: ComponentNode[] = [];
  const stack: ComponentNode[] = [root];
  while (stack.length > 0) {
    const node = stack.pop() as ComponentNode;
    out.push(node);
    const children = Object.values(node.children ?? {}).flat();
    for (let index = children.length - 1; index >= 0; index -= 1) {
      stack.push(children[index]!);
    }
  }
  return out;
}

/** One property a designer tree must change to follow a rename in place. */
export interface JourneyTreeRename {
  nodeId: string;
  /**
   * The configuration property to set — a question's `componentId`, a page's or route's
   * `when`, a Check answers step's `review.labels` (a dotted path, nested as `setProperties`
   * reads it), an alias's `fills`, a worked-out value's `to` or `value` — or, with `rules`, the
   * key of the rule to set.
   */
  property: string;
  value: unknown;
  /** The edit is to the node's rule `property` (a node of the journey's own), not to its configuration. */
  rules?: true;
}

/** The edits that rename the paths a node of the journey's own reads in its rules (`visibleWhen` and the rest) from `from` to `to`. */
function ownRuleRenames(node: ComponentNode, from: string, to: string): JourneyTreeRename[] {
  const rules: Record<string, unknown> | undefined = isRecord(node.rules)
    ? (node.rules as Record<string, unknown>)
    : undefined;
  const out: JourneyTreeRename[] = [];
  for (const key of OWN_RULE_KEYS) {
    const rule = rules?.[key];
    if (rule === undefined || rule === null) {
      continue;
    }
    const renamed = renameConditionPaths(rule, from, to);
    if (renamed !== rule) {
      out.push({ nodeId: node.id, property: key, value: renamed, rules: true });
    }
  }
  return out;
}

/**
 * The edits that follow a form component's rename in a designer's tree already built
 * (`journey-tree.ts`): each question whose `componentId` is `from` — at the top of a page or
 * inside a layout of the journey's own — each page's or route's `when` that reads it, and,
 * on the nodes the journey owns, an alias's `fills`, a worked-out value's `to` and
 * the form paths of their rules (`visibleWhen`, `enabledWhen`, `readonlyWhen`, `requiredWhen`):
 * exactly what {@link renameJourneyReferences} rewrites in the stored journey, so the tree
 * written afterwards is that journey. A worked-out value's expression reads the page's own
 * fields, and is left alone. The mode writes them with one `setProperties` under its syncing
 * flag — one undo step, so an Undo never leaves the journey half renamed — and the journey's
 * undo history, drafts and selection survive. Read from the tree's node types,
 * spelled out here, so this module needs nothing from the designer's chunk.
 */
export function journeyTreeRenames(root: ComponentNode, from: string, to: string): JourneyTreeRename[] {
  return treeNodes(root).flatMap((node) => formRenamesOf(node, from, to));
}

/** One node's edits for a form component renamed (see {@link journeyTreeRenames}). */
function formRenamesOf(node: ComponentNode, from: string, to: string): JourneyTreeRename[] {
  const out: JourneyTreeRename[] = [];
  if (from === "" || from === to) {
    return out;
  }
  const configuration = isRecord(node.configuration) ? node.configuration : {};
  if (node.type === PRESENTATION_REFERENCE_TYPE) {
    if (configuration.componentId === from) {
      out.push({ nodeId: node.id, property: "componentId", value: to });
    }
    return out;
  }
  if (DESIGNER_FRAME_TYPES.includes(node.type)) {
    // A Check answers step words its rows by form field.
    const review = configuration.review;
    const labels = isRecord(review) ? review.labels : undefined;
    if (node.type === "journey-page" && isRecord(labels)) {
      const renamed = renameReviewLabels(labels, from, to);
      if (renamed !== labels) {
        out.push({ nodeId: node.id, property: "review.labels", value: renamed });
      }
    }
    // A route's condition; a page has none of its own.
    if (configuration.when !== undefined) {
      const when = renameConditionPaths(configuration.when, from, to);
      if (when !== configuration.when) {
        out.push({ nodeId: node.id, property: "when", value: when });
      }
    }
    return out;
  }
  if (configuration.fills === from) {
    out.push({ nodeId: node.id, property: "fills", value: to });
  }
  if (node.type === PRESENTATION_VALUE_TYPE && configuration.to === from) {
    out.push({ nodeId: node.id, property: "to", value: to });
  }
  out.push(...ownRuleRenames(node, from, to));
  return out;
}

/**
 * The edits that follow a node of the journey's own renamed from `from` to `to` inside its
 * designer's tree: the journey's own rules and worked-out values read its own fields
 * by their bare ids, so every path leading with `from` in an own node's rules and in a
 * worked-out value's expression (`configuration.value`) leads with `to` after it. The pages'
 * and routes' conditions read form values only, and are left alone. The mode writes them with
 * one `setProperties`, as it writes a form rename's.
 */
export function journeyOwnRenames(root: ComponentNode, from: string, to: string): JourneyTreeRename[] {
  return treeNodes(root).flatMap((node) => ownRenamesOf(node, from, to));
}

/** One node's edits for a node of the journey's own renamed (see {@link journeyOwnRenames}). */
function ownRenamesOf(node: ComponentNode, from: string, to: string): JourneyTreeRename[] {
  const out: JourneyTreeRename[] = [];
  if (from === "" || from === to || !isOwnTreeNode(node)) {
    return out;
  }
  const configuration = isRecord(node.configuration) ? node.configuration : {};
  if (
    node.type === PRESENTATION_VALUE_TYPE &&
    (isRecord(configuration.value) || typeof configuration.value === "string")
  ) {
    const value = renameConditionPaths(configuration.value, from, to);
    if (value !== configuration.value) {
      out.push({ nodeId: node.id, property: "value", value });
    }
  }
  out.push(...ownRuleRenames(node, from, to));
  return out;
}

/** An edit as the journey's controller writes it (`BuilderController.setProperties`). */
export interface JourneyTreeEdit {
  componentId: string;
  propertyPath: string;
  value: unknown;
  target?: "rules" | "children";
}

/**
 * A rename's follow-up in a designer's tree as its controller writes it, in one `setProperties`
 * step: a form component's (`"form"`, {@link journeyTreeRenames}) or a node of the journey's
 * own (`"own"`, {@link journeyOwnRenames}). Each edit goes by its node's id while every id in the
 * tree is one node's. A hand-written own node sharing its id with another, or with the
 * journey's root, would take the edits of the first holding it instead: then one
 * edit puts the root's slots back with every rename made in its own place, as the catalog's
 * rename makes them.
 */
export function journeyRenameEdits(
  root: ComponentNode,
  kind: "form" | "own",
  from: string,
  to: string
): JourneyTreeEdit[] {
  const renamesOf = (node: ComponentNode): JourneyTreeRename[] =>
    (kind === "form" ? formRenamesOf : ownRenamesOf)(node, from, to);
  const nodes = treeNodes(root);
  if (new Set(nodes.map((node) => node.id)).size === nodes.length) {
    return nodes.flatMap(renamesOf).map((edit) => ({
      componentId: edit.nodeId,
      propertyPath: edit.property,
      value: edit.value,
      ...(edit.rules ? { target: "rules" as const } : {})
    }));
  }
  const copy = structuredClone(root);
  let changed = false;
  for (const node of treeNodes(copy)) {
    for (const edit of renamesOf(node)) {
      changed = true;
      let target = edit.rules
        ? ((node.rules ??= {}) as Record<string, unknown>)
        : (node.configuration = isRecord(node.configuration) ? node.configuration : {});
      // A dotted property (`review.labels`) is a path, as `setProperties` reads it.
      const parts = edit.property.split(".");
      const last = parts.pop()!;
      for (const part of parts) {
        target = target[part] = isRecord(target[part]) ? target[part] : {};
      }
      target[last] = edit.value;
    }
  }
  return changed ? [{ componentId: root.id, propertyPath: "", value: copy.children, target: "children" }] : [];
}
