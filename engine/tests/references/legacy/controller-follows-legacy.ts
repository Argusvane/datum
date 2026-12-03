// A frozen copy of the code the reference index replaced, kept as the differential tests' oracle.
import type { ControllerInternals } from "../../../form-engine/builder/controller/controller-internals.js";
import { isPlainObject } from "../../../form-engine/builder/controller/controller-property-paths.js";
import { collectNodes } from "../../../form-engine/builder/controller/controller-tree-shape.js";
import { followCollectionPath } from "../../../form-engine/builder/controller/controller-data-paths.js";
import type { BuilderCommand } from "../../../form-engine/builder/history/command-history.js";
import { JOURNEY_PAGE_TYPE } from "../../../form-engine/builder/journey-designer/journey-mode-model.js";
import { PRESENTATION_VALUE_TYPE } from "../../../form-engine/core/schema/journey.js";
import type { ComponentNode, ComponentRules } from "../../../form-engine/core/schema/types.js";
import { isValidComponentId } from "../../../form-engine/core/tree/component-id.js";
import { ComponentTree } from "../../../form-engine/core/tree/component-tree.js";
import { DATA_KEY_PROPERTY, isDataScopeContainer } from "../../../form-engine/core/tree/data-scope.js";
import { repointLeadingIds } from "./rename-legacy.js";

// --- controller-renames.ts -------------------------------------------------------------------

/** `rules` with each rule's reads of a renamed node led by its new id ({@link repointLeadingIds}). */
export function repointRulePaths(rules: ComponentRules, renames: ReadonlyMap<string, string>): ComponentRules {
  return Object.fromEntries(
    Object.entries(rules).map(([key, rule]) => [key, repointLeadingIds(rule, renames)])
  ) as ComponentRules;
}

/**
 * The PDF layouts' block with every layout's own document language (`accessibility.lang`) that was
 * `from` now `to`: it is a code the form declares written as plain text, outside any translation,
 * so a language renamed in the form must reach it. The block itself when no layout names `from`.
 */
export function renameLayoutLanguage(block: unknown, from: string, to: string): unknown {
  if (!isPlainObject(block) || !Array.isArray(block.layouts)) {
    return block;
  }
  let touched = false;
  const layouts = block.layouts.map((layout: unknown) => {
    if (!isPlainObject(layout) || !isPlainObject(layout.accessibility) || layout.accessibility.lang !== from) {
      return layout;
    }
    touched = true;
    return { ...layout, accessibility: { ...layout.accessibility, lang: to } };
  });
  return touched ? { ...block, layouts } : block;
}

// --- controller-commands.ts -----------------------------------------------------------------

/**
 * A component re-seated from `from` to `to` in place, as a command of the history: its
 * collection path follows when it was the old id ({@link followCollectionPath}), and a repeating
 * section that lists it among its row fields lists the new id. Undo puts each back as it was.
 */
export function renameNodeCommand(tree: ComponentTree, from: string, to: string): BuilderCommand {
  let pathFollowed = false;
  let holders: string[] = [];
  const holdersOf = (id: string): ComponentNode[] => {
    const root = tree.find(tree.rootId());
    return [...(root ? [root] : []), ...tree.descendantsOf(tree.rootId())].filter((node) =>
      node.collection?.itemFields?.includes(id)
    );
  };
  return {
    id: "RENAME_NODE",
    execute: () => {
      const node = tree.find(from);
      if (!node) {
        throw new Error(`Component not found: ${from}`);
      }
      node.id = to;
      pathFollowed = node.collection?.collectionPath === from;
      followCollectionPath(node, from, to);
      holders = [];
      for (const holder of holdersOf(from)) {
        holder.collection!.itemFields = holder.collection!.itemFields!.map((id) => (id === from ? to : id));
        holders.push(holder.id);
      }
    },
    undo: () => {
      for (const id of holders) {
        const holder = tree.find(id);
        if (holder?.collection?.itemFields) {
          holder.collection.itemFields = holder.collection.itemFields.map((field) => (field === to ? from : field));
        }
      }
      const node = tree.find(to);
      if (!node) {
        throw new Error(`Component not found: ${to}`);
      }
      node.id = from;
      if (pathFollowed && node.collection) {
        node.collection.collectionPath = from;
      }
    }
  };
}

// --- controller-inserts.ts ------------------------------------------------------------------

/** {@link duplicate}'s copy of `original`: new ids, keys out of the original's place, rules re-pointed; with the old id → new id pairs. `undefined` when no id can be found. */
export function copyOf(
  controller: ControllerInternals,
  original: ComponentNode
): { node: ComponentNode; renames: ReadonlyMap<string, string> } | undefined {
  const taken = new Set([
    ...controller.allNodeIds(),
    ...(controller.reservedIdsHook?.() ?? []),
    ...(controller.claimedIdsHook?.() ?? [])
  ]);
  const renames = new Map<string, string>();
  for (const node of collectNodes(original)) {
    const match = /^(.*?)_(\d+)$/.exec(node.id);
    const base = match?.[1] || node.id;
    let n = match ? Number(match[2]) + 1 : 2;
    while (taken.has(`${base}_${n}`)) {
      n += 1;
    }
    const id = `${base}_${n}`;
    if (!isValidComponentId(id)) {
      return undefined;
    }
    taken.add(id);
    renames.set(node.id, id);
  }
  const copy = structuredClone(original);
  const visit = (node: ComponentNode, sameScope: boolean): void => {
    node.id = renames.get(node.id) ?? node.id;
    const configuration = isPlainObject(node.configuration)
      ? (node.configuration as Record<string, unknown>)
      : undefined;
    if (sameScope && configuration && DATA_KEY_PROPERTY in configuration) {
      delete configuration[DATA_KEY_PROPERTY];
    }
    if (node.collection) {
      delete node.collection.collectionPath;
      // The row's fields are named by id: the copied section's rows hold the copies.
      if (node.collection.itemFields) {
        node.collection.itemFields = node.collection.itemFields.map((id) => renames.get(id) ?? id);
      }
    }
    if (node.rules) {
      node.rules = repointRulePaths(node.rules, renames);
    }
    // Below a data-scoping container or a repeating section, places hang off its new one.
    const childScope = sameScope && !isDataScopeContainer(node) && node.collection === undefined;
    for (const group of Object.values(node.children ?? {})) {
      for (const child of group) {
        visit(child, childScope);
      }
    }
  };
  visit(copy, true);
  controller.copiedHook?.(copy, renames);
  return { node: copy, renames };
}

// --- journey-designer.ts ----------------------------------------------------------------------

/**
 * A copy of a designer's nodes (`BuilderController.duplicate`), its ids already new, made to
 * stand beside its original. A copied page written under a `pageId` takes one of its own, the
 * next `<pageId>-<n>` no page, deleted page, form component or node of the journey's own has
 * (`taken`, which it adds to):
 * two pages under one id make the journey unwritable, and a rename of the original would read
 * as no rename while the copy still holds the old id. A copied worked-out value reads the
 * copied fields, as the copy's rules already do.
 */
export function followCopy(copy: ComponentNode, renames: ReadonlyMap<string, string>, taken: Set<string>): void {
  const stack: ComponentNode[] = [copy];
  while (stack.length > 0) {
    const node = stack.pop() as ComponentNode;
    const configuration = node.configuration as Record<string, unknown> | undefined;
    const pageId = configuration?.pageId;
    if (configuration && node.type === JOURNEY_PAGE_TYPE && typeof pageId === "string" && pageId.trim() !== "") {
      const match = /^(.*?)-(\d+)$/.exec(pageId);
      const base = match?.[1] || pageId;
      let n = match ? Number(match[2]) + 1 : 2;
      while (taken.has(`${base}-${n}`)) {
        n += 1;
      }
      configuration.pageId = `${base}-${n}`;
      taken.add(`${base}-${n}`);
    }
    if (node.type === PRESENTATION_VALUE_TYPE && configuration?.value !== undefined) {
      configuration.value = repointLeadingIds(configuration.value, renames);
    }
    for (const group of Object.values(node.children ?? {})) {
      stack.push(...group);
    }
  }
}
