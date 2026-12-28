/**
 * The history commands the controller makes of its own: a rename's node re-seated in place, and
 * the open drafts' rules following a step. Each is a part of an undo entry, kept apart from the
 * class so the parts of the history read together.
 */
import type { ComponentNode, ComponentRules } from "../../core/schema/types.js";
import { ComponentTree } from "../../core/tree/component-tree.js";
import { GRID_COMPONENT_TYPE, foldGridChildrenIntoColumns, gridColumnSlotIds } from "../../core/schema/grid.js";
import type { BuilderCommand } from "../history/command-history.js";
import { ReplaceChildrenCommand } from "../tree-editor/tree-editor.js";
import { followCollectionPath } from "./controller-data-paths.js";
import type { ComponentDraft } from "./controller-drafts.js";
import type { ControllerInternals } from "./controller-internals.js";
import { isRecord } from "../../core/util/values.js";
import { canonicalJson } from "./controller-property-paths.js";
import { renameRules, rowFieldHolders, rowFieldsWithout } from "../references/rewrite-rules.js";

/**
 * Open drafts' rules as a step rewrote them (a removal's references cleared from them, a moved
 * row key followed into them), as a part of that step: Undo puts each draft's rules back as
 * they were and Redo rewrites them again, so a draft never keeps reading an id the form no
 * longer has. A draft whose rules the author has changed since, or one gone (saved,
 * discarded), is left as it is. A rename follows its id instead ({@link DraftRenameCommand}).
 */
export class DraftRulesCommand implements BuilderCommand {
  public readonly id = "DRAFT_RULES";

  constructor(
    private readonly drafts: ReadonlyMap<string, ComponentDraft>,
    private readonly changes: ReadonlyArray<{
      id: string;
      before: ComponentRules | undefined;
      after: ComponentRules | undefined;
    }>
  ) {}

  public execute(): void {
    this.set("before", "after");
  }

  public undo(): void {
    this.set("after", "before");
  }

  private set(from: "before" | "after", to: "before" | "after"): void {
    for (const change of this.changes) {
      const draft = this.drafts.get(change.id);
      if (draft && canonicalJson(draft.rules ?? null) === canonicalJson(change[from] ?? null)) {
        draft.rules = structuredClone(change[to]);
      }
    }
  }
}

/**
 * A rename's id followed into the open drafts' rules, as a part of the rename's step: every read
 * of `from` reads `to`, and Undo follows `to` back to `from`, Redo forward again. Each time it is
 * the drafts open then that follow, a draft opened since the rename too, so none is left reading
 * an id the form no longer has; only the reads of the id change, and the rest of what the author
 * typed stays as it is.
 */
export class DraftRenameCommand implements BuilderCommand {
  public readonly id = "DRAFT_RULES";

  constructor(
    private readonly drafts: ReadonlyMap<string, ComponentDraft>,
    private readonly from: string,
    private readonly to: string
  ) {}

  public execute(): void {
    this.follow(this.from, this.to);
  }

  public undo(): void {
    this.follow(this.to, this.from);
  }

  private follow(from: string, to: string): void {
    for (const draft of this.drafts.values()) {
      if (isRecord(draft.rules)) {
        draft.rules = renameRules(draft.rules, from, to).rules;
      }
    }
  }
}

/**
 * A component re-seated from `from` to `to` in place, as a command of the history: its
 * collection path follows when it was the old id ({@link followCollectionPath}: the section's own
 * entries' place, no reference), and a repeating section that lists it among its row fields
 * lists the new id (the reference index's row fields, {@link rowFieldHolders}, read as each run
 * finds the tree). Undo puts each back as it was.
 */
export function renameNodeCommand(tree: ComponentTree, from: string, to: string): BuilderCommand {
  let pathFollowed = false;
  let holders: string[] = [];
  const holdersOf = (id: string): ComponentNode[] => {
    const root = tree.find(tree.rootId());
    return root ? rowFieldHolders(root, id) : [];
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

/**
 * The row fields of the repeating sections that list a component a removal takes (`ids`, the
 * subtree), taken out of their lists as a part of the removal's step: the runtime keys every entry
 * by the list, so a field the form no longer has would stay a key of each row. Read from the tree
 * as the command is made (the reference index's row fields, {@link rowFieldsWithout}); Undo puts
 * each list back as it was. `undefined` when no section lists one.
 */
export function rowFieldsCommand(tree: ComponentTree, ids: ReadonlySet<string>): BuilderCommand | undefined {
  const changes = rowFieldsWithout(tree.getRoot(), ids).map(({ holder, kept }) => ({
    id: holder.id,
    before: [...holder.collection!.itemFields!],
    after: kept
  }));
  if (changes.length === 0) {
    return undefined;
  }
  const set = (which: "before" | "after"): void => {
    for (const change of changes) {
      const holder = tree.find(change.id);
      if (holder?.collection) {
        holder.collection.itemFields = [...change[which]];
      }
    }
  };
  return { id: "ROW_FIELDS", execute: () => set("after"), undo: () => set("before") };
}

/**
 * Each open draft's rules as `rewrite` leaves them, as one command for the step being made
 * ({@link DraftRulesCommand}); `undefined` when it leaves every draft's rules as they are.
 */
export function draftRulesCommand(
  controller: ControllerInternals,
  rewrite: (componentId: string, rules: ComponentRules) => ComponentRules | undefined
): DraftRulesCommand | undefined {
  const changes: { id: string; before: ComponentRules | undefined; after: ComponentRules | undefined }[] = [];
  for (const [id, draft] of controller.drafts) {
    if (!isRecord(draft.rules)) {
      continue;
    }
    const after = rewrite(id, draft.rules);
    if (canonicalJson(after ?? null) !== canonicalJson(draft.rules)) {
      changes.push({ id, before: structuredClone(draft.rules), after: structuredClone(after) });
    }
  }
  return changes.length > 0 ? new DraftRulesCommand(controller.drafts, changes) : undefined;
}

/**
 * The re-filing a grid needs once `nextConfiguration` is its configuration: children in a
 * column it will no longer declare move into its last column (see
 * `foldGridChildrenIntoColumns`), so reducing the count never loses a field. `undefined`
 * for any other component, or when every child already sits in a declared column.
 */
export function gridColumnFoldFor(
  controller: ControllerInternals,
  componentId: string,
  nextConfiguration: unknown
): ReplaceChildrenCommand | undefined {
  const tree = controller.editor.componentTree();
  const node = tree.find(componentId);
  if (node?.type !== GRID_COMPONENT_TYPE) {
    return undefined;
  }
  const folded = foldGridChildrenIntoColumns(node.children, gridColumnSlotIds(nextConfiguration));
  return folded ? new ReplaceChildrenCommand(tree, componentId, folded) : undefined;
}
