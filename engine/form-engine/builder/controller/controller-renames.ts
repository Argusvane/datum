/**
 * Following a rename into what reads the old name. A component's rename is one step of the history
 * with all it rewrites: its row fields and collection path, the rules that read it, the rules in a
 * row that read a key it moved, the print header and footer, its translations and the PDF texts'
 * translations; an edit that moves answers takes the same follow-ups. A language's rename reaches the PDF layouts' document
 * language. Kept apart from the controller, which holds the steps these make.
 */
import type { ComponentRules } from "../../core/schema/types.js";
import {
  mapRuleSourcePaths,
  pluckKeyMovesOf,
  renamePlaceholderPaths,
  renamePluckKeysInRuleSource,
  rowKeyMoveOf,
  type ValuePathMove,
  type ValuePathMoves
} from "../formula/rename.js";
import type { PdfConfiguration } from "../../core/schema/pdf-layout.js";
import { pdfRowCollectionOfNode } from "../references/collect-pdf.js";
import { rewritePdfTextTranslations } from "../references/rewrite-translation-texts.js";
import { movePrintSlotReferences } from "../references/rewrite-print.js";
import { moveComponentTranslations } from "../references/rewrite-translations.js";
import { renamePdfLayoutLanguage } from "../references/rewrite-pdf.js";
import { moveRowKeysInRules, renameRules, ruleHolders } from "../references/rewrite-rules.js";
import { assertValidComponentId } from "../../core/tree/component-id.js";
import { ComponentTree } from "../../core/tree/component-tree.js";
import {
  buildDataPaths,
  buildRowCollections,
  buildRowKeys,
  collectionPathOf,
  holdsData
} from "../../core/tree/data-scope.js";
import { isScopedExpressionPath } from "../../core/expressions/condition-shape.js";
import { isSafeSegment } from "../../core/localization/translations.js";
import { CompositeCommand, SetPropertyCommand, SetRulesCommand } from "../tree-editor/tree-editor.js";
import type { BuilderCommand } from "../history/command-history.js";
import { RenameStep } from "../history/rename-step.js";
import { DraftRenameCommand, renameNodeCommand } from "./controller-commands.js";
import { scratchTreeOf, dataPlacesOf, renameDataProblem } from "./controller-data-paths.js";
import { draftRulesCommand } from "./controller-drafts.js";
import type { ControllerInternals } from "./controller-internals.js";
import { translationsCommand } from "./controller-languages.js";
import { isRecord } from "../../core/util/values.js";
import { leadingId } from "../logic/unowned-reads.js";
import type { BuilderRenameNote } from "./controller-types.js";
import type { RenamedTextId } from "./translation-rules.js";

export { renameRules, repointRules as repointRulePaths } from "../references/rewrite-rules.js";

/**
 * The PDF layouts' block with every layout's own document language (`accessibility.lang`) that was
 * `from` now `to` (the reference index's `pdf-layout-lang`, {@link renamePdfLayoutLanguage}): it is
 * a code the form declares written as plain text, outside any translation, so a language renamed
 * in the form must reach it. The block itself when no layout names `from`, or when it is no plain
 * object.
 */
export function renameLayoutLanguage(block: unknown, from: string, to: string): unknown {
  return isRecord(block) ? renamePdfLayoutLanguage(block, from, to) : block;
}

/**
 * How many of the latest renames and moves of data a late follow-up may name. A follow-up lands
 * a moment after its step (a chunk's load), so a few dozen steps back is far more than enough.
 */
export const RECENT_STEPS_KEPT = 32;

/**
 * {@link renameId}, with `edit` (an edit of the component made against `currentId`, a Save's)
 * as the first part of the rename's entry, and `configuration` the component's configuration
 * once it has run. Whether the rename was made: when it is not, `edit` has not run and is the
 * caller's to make.
 */
export function renameWith(
  controller: ControllerInternals,
  currentId: string,
  nextIdRaw: string,
  edit: BuilderCommand | undefined,
  configuration: unknown
): boolean {
  const tree = controller.editor.componentTree();
  const node = tree.find(currentId);
  if (!node) {
    return false;
  }
  const nextId = nextIdRaw.trim();
  if (nextId === currentId) {
    controller.idError = undefined;
    return false;
  }
  if (nextId.length === 0) {
    controller.idError = "ID is required.";
    controller.emitChange("edit");
    return false;
  }
  const taken = tree.find(nextId)
    ? `ID "${nextId}" already exists.`
    : (controller.claimedIdError(nextId) ?? controller.reservedIdError(nextId));
  if (taken) {
    controller.idError = taken;
    controller.emitChange("edit");
    return false;
  }
  try {
    assertValidComponentId(nextId);
    // The form's root is the definition, not a component: its id is never re-seated.
    if (currentId === tree.rootId()) {
      controller.idError = controller.builderWords().text("controller.renameFailed");
      controller.emitChange("edit");
      return false;
    }
    const clash = renameDataProblem(controller, currentId, nextId, edit ? configuration : undefined);
    if (clash) {
      controller.idError = clash;
      controller.emitChange("edit");
      return false;
    }
    const original = tree.find(currentId)!;
    // Where every component sits before the step: the rules inside a row read by key, so they
    // follow the keys the step moved (this component's own, when it has no data key, and those
    // under it), measured, never the id.
    const pathsBefore = buildDataPaths(tree.getRoot());
    // Where its data sits, for a reference that reads answers by path. A grouping node holds none.
    const dataPathBefore = holdsData(original) ? pathsBefore.get(currentId) : undefined;
    // Saved with other edits (a new data key with the new id), the data may move further than
    // the id alone moves it: where each answer sits now, and where the rename alone would put it.
    let placesBefore: Map<string, string> | undefined;
    let renamedOnly: Map<string, string> | undefined;
    if (edit) {
      placesBefore = dataPlacesOf(tree);
      const scratch = scratchTreeOf(controller.editor.snapshot());
      renameNodeCommand(scratch, currentId, nextId).execute();
      renamedOnly = dataPlacesOf(scratch);
    }
    // The rename and every follow-up below are one entry of the history:
    // Undo takes the id back with the rules, translations and row fields that
    // followed it, and whatever a listener rewrites as it hears of the rename joins too.
    const step = new RenameStep(
      { from: currentId, to: nextId },
      [...(edit ? [edit] : []), renameNodeCommand(tree, currentId, nextId)],
      (by) => historyStepped(controller, step, by)
    );
    controller.editor.execute(step);
    controller.openRename = step;
    remember(controller, step);
    // A draft left under the new id belonged to a component gone since: it is not this one's.
    controller.drafts.delete(nextId);
    const draft = controller.drafts.get(currentId);
    if (draft) {
      controller.drafts.delete(currentId);
      draft.id = nextId;
      controller.drafts.set(nextId, draft);
    }
    // The selection follows only when it was this component's: another one's rename (an agent's, a
    // host's) leaves what the author is editing, and its unsaved draft, where they are.
    if (controller.selectedId === currentId) {
      controller.selectedId = nextId;
    }
    controller.idError = undefined;
    step.join(() => {
      // Its translations move to the new id (renames move); the change reports the
      // move for a host keeping entries under the same address.
      // A Check answers step's row wording is keyed by the component's id too, and moves with it.
      const renamedIds: RenamedTextId[] = [{ kind: "components", from: currentId, to: nextId }];
      if (controller.translationsValue && isSafeSegment(nextId)) {
        const moved = translationsCommand(
          controller,
          controller.translationsValue,
          moveComponentTranslations(controller.translationsValue, currentId, nextId, renamedIds)
        );
        if (moved) {
          controller.editor.execute(moved);
        }
      }
      controller.renamedIdsToAnnounce = renamedIds;
      // The tree's own rules follow, unless the tree's owner does that itself. Then announced
      // like removed locales, for whoever keeps references of its own (journeys, PDF layouts).
      // What the Save's other edits moved past what the new id alone moves: each such answer's
      // place before and after the Save. The change carries them for whoever reads answers by
      // value path (a reader that follows the rename by id skips a component with a data key).
      const moves: ValuePathMove[] = [];
      if (placesBefore && renamedOnly) {
        for (const [id, now] of dataPlacesOf(tree)) {
          const was = placesBefore.get(id === nextId ? currentId : id);
          if (was !== undefined && was !== now && renamedOnly.get(id) !== now) {
            moves.push({ from: was, to: now });
          }
        }
      }
      if (moves.length > 0) {
        controller.dataMovedToAnnounce = moves;
        step.moved = moves[0];
        step.dataMoved = moves;
      }
      // The rules inside a row follow every key the step moved, the id's part included; a tree
      // whose owner follows the id itself still has the moves the id does not explain followed.
      const keyMoves: ValuePathMove[] = [];
      if (controller.modeHooks.renameFollowsRules === false) {
        keyMoves.push(...moves);
      } else {
        for (const [id, now] of buildDataPaths(tree.getRoot())) {
          const was = pathsBefore.get(id === nextId ? currentId : id);
          if (was !== undefined && was !== now) {
            keyMoves.push({ from: was, to: now });
          }
        }
      }
      const rowRules = followRowKeys(controller, tree, keyMoves);
      // The print header and footer read answers by value path: they follow every path the step moved.
      const pathsAfter = buildDataPaths(tree.getRoot());
      followPrintSlots(
        controller,
        tree,
        [...pathsBefore].flatMap(([id, was]) => {
          const now = pathsAfter.get(id === currentId ? nextId : id);
          return now !== undefined && now !== was ? [{ from: was, to: now }] : [];
        })
      );
      const followedById =
        controller.modeHooks.renameFollowsRules === false
          ? { rules: [], unparsed: [] }
          : followRenameInRules(controller, tree, currentId, nextId);
      const followed = { rules: [...new Set([...followedById.rules, ...rowRules])], unparsed: followedById.unparsed };
      controller.renameNotesValue = followed.unparsed;
      const dataPathAfter = dataPathBefore === undefined ? undefined : buildDataPaths(tree.getRoot()).get(nextId);
      controller.renamedToAnnounce = {
        from: currentId,
        to: nextId,
        ...(dataPathBefore !== undefined &&
        dataPathAfter !== undefined &&
        (dataPathBefore !== currentId || dataPathAfter !== nextId) &&
        dataPathBefore !== dataPathAfter
          ? { dataPath: { from: dataPathBefore, to: dataPathAfter } }
          : {}),
        ...(followed.rules.length > 0 ? { rules: followed.rules } : {}),
        ...(followed.unparsed.length > 0 ? { unparsed: followed.unparsed } : {})
      };
      // The PDF texts' translations follow as their defaults do: the rename, then what the Save moved past it.
      const announced = controller.renamedToAnnounce.dataPath;
      followPdfTextTranslations(controller, currentId, nextId, announced ? [announced] : undefined);
      if (moves.length > 0) {
        followPdfTextTranslations(controller, "", "", moves);
      }
      // Heard inside the step: a mode that rewrites a document of the form's own (a PDF
      // layout's condition, the scenarios) as it hears of the rename writes into this entry.
      controller.emitChange("edit");
    });
    return true;
  } catch (error) {
    controller.idError =
      error instanceof Error ? error.message : controller.builderWords().text("controller.idInvalid");
    controller.emitChange("edit");
    return false;
  }
}

/**
 * Runs `command` (an edit that may move where answers are stored) as a step of the history.
 * When it moved a data-holding component's value path, or put any component in another row, the
 * step stays open to the follow-ups like a rename's ({@link followRename}): the rules that read a
 * field of a grid row, before the edit or after it, follow at once, the moves of data, if any, are
 * announced ({@link BuilderChangeEvent.dataMoved}), and the step is returned so the caller announces
 * its change inside it. `undefined` otherwise.
 */
export function executeMovingData(controller: ControllerInternals, command: BuilderCommand): RenameStep | undefined {
  const tree = controller.editor.componentTree();
  const before = dataPlacesOf(tree);
  const rowsBefore = rowFieldsIn(tree);
  const step: RenameStep = new RenameStep(
    { from: "", to: "" },
    [command],
    (by) => historyStepped(controller, step, by),
    "MOVE_DATA"
  );
  controller.editor.execute(step);
  const after = dataPlacesOf(tree);
  const moves: ValuePathMove[] = [];
  for (const [id, path] of before) {
    const now = after.get(id);
    if (now !== undefined && now !== path) {
      moves.push({ from: path, to: now });
    }
  }
  const [first] = moves;
  if (!first && sameEntries(rowsBefore.rowOf, buildRowCollections(tree.getRoot()))) {
    return undefined;
  }
  controller.openRename = step;
  if (first) {
    step.rename = first;
    step.dataMoved = moves;
    remember(controller, step);
  }
  step.join(() => {
    followRowReads(controller, tree, moves, rowsBefore);
    if (!first) {
      return;
    }
    followPrintSlots(controller, tree, moves);
    followPdfTextTranslations(controller, "", "", moves);
    controller.dataMovedToAnnounce = moves;
  });
  return step;
}

/**
 * The print header and footer slots (`configuration.print.header.start` and the rest) read
 * answers by value path, so their placeholders follow the paths one edit moved, as one map,
 * and so do their translations: a translation as fresh as its default before stays fresh. Run
 * inside the step that moved them, so its Undo takes them back.
 */
export function followPrintSlots(
  controller: ControllerInternals,
  tree: ComponentTree,
  moves: readonly ValuePathMove[]
): void {
  const followed = movePrintSlotReferences(tree.getRoot(), controller.translationsValue, moves);
  if (followed.print) {
    controller.editor.execute(new SetPropertyCommand(tree, tree.rootId(), "print", followed.print));
  }
  const translated = translationsCommand(controller, controller.translationsValue, followed.translations);
  if (translated) {
    controller.editor.execute(translated);
  }
}

/**
 * The translations of the PDF layouts' texts that take placeholders follow `from` → `to` (no id
 * when `from` is empty) and the moves of data (`dataPath`) as the layouts' own texts do
 * (`renamePlaceholderPaths`), the mode rewriting those as it hears the change: the index's
 * `translation-pdf-text`, read against the layouts the PDF mode lends. Run inside the step, so
 * its Undo takes them back.
 */
export function followPdfTextTranslations(
  controller: ControllerInternals,
  from: string,
  to: string,
  dataPath: ValuePathMoves | undefined
): void {
  const pdf = controller
    .outsideDocuments?.()
    .find((document) => document.id === "pdf")
    ?.read() as PdfConfiguration | undefined;
  // A node's text inside a repeat or a table reads its rows' keys with `{{$row.<key>}}`, which follow the keys that moved.
  const next = rewritePdfTextTranslations(controller.translationsValue, pdf, (text, where) =>
    renamePlaceholderPaths(
      text,
      from,
      to,
      dataPath,
      where.list === "nodes" ? pdfRowCollectionOfNode(pdf, where.layoutId, where.key) : undefined
    )
  );
  const command = translationsCommand(controller, controller.translationsValue, next);
  if (command) {
    controller.editor.execute(command);
  }
}

/** Whether two maps hold the same entries. */
export function sameEntries(one: ReadonlyMap<string, string>, other: ReadonlyMap<string, string>): boolean {
  return one.size === other.size && [...one].every(([id, value]) => other.get(id) === value);
}

/** Which row each component's rules read as `row.` (its section's collection path), and which fields each row holds, by their keys. */
interface RowFields {
  rowOf: ReadonlyMap<string, string>;
  keyOf: ReadonlyMap<string, string>;
  fieldsIn: ReadonlyMap<string, ReadonlyArray<{ id: string; key: string }>>;
}

/** The rows of the form as the tree stands: only what stores an answer is a field of its row. */
function rowFieldsIn(tree: ComponentTree): RowFields {
  const root = tree.getRoot();
  const rowOf = buildRowCollections(root);
  const keyOf = new Map<string, string>();
  const fieldsIn = new Map<string, { id: string; key: string }[]>();
  for (const [id, key] of buildRowKeys(root)) {
    const row = rowOf.get(id);
    if (row !== undefined && holdsData(tree.find(id)!)) {
      keyOf.set(id, key);
      fieldsIn.set(row, [...(fieldsIn.get(row) ?? []), { id, key }]);
    }
  }
  return { rowOf, keyOf, fieldsIn };
}

/**
 * The rules follow the fields one edit moved in, out of and between the rows of the form, in the
 * tree and in the open drafts, each path read once so a swap of keys stays a swap. A rule and a
 * field that were in one row (`row.<key>`) and still are read it by its key there now; where the
 * field is in no row any more the rule reads it by its id, as every rule does outside a row. A
 * rule that comes to share a row with a field it reads by id reads it by its key, unless it is a
 * section's own, which reads no row the section sits in. A field in rows
 * the rule is not in has no one answer to read, so that read stays as written. A column read by
 * key follows a key that moved within its section ({@link renamePluckKeysInRuleSource}). `before` are the rows as they were
 * before the edit. Run inside the step that moved them.
 */
function followRowReads(
  controller: ControllerInternals,
  tree: ComponentTree,
  moves: readonly ValuePathMove[],
  before: RowFields
): void {
  const after = rowFieldsIn(tree);
  // An edit that left every component in its row, under its key, moved nothing a rule names.
  if (sameEntries(before.rowOf, after.rowOf) && sameEntries(before.keyOf, after.keyOf)) {
    return;
  }
  const columns = pluckKeyMovesOf(tree.getRoot(), moves);
  rewriteRules(controller, tree, (id, rules) => {
    const holder = tree.find(id);
    const ownsRows = holder !== undefined && collectionPathOf(holder) !== undefined;
    const map = movedReadOf(before.rowOf.get(id), after.rowOf.get(id), ownsRows, before, after);
    return Object.fromEntries(
      Object.entries(rules).map(([key, rule]) => {
        // A grid's row bounds belong to the whole grid: no `row.` is read there.
        const bound = key === "minRows" || key === "maxRows";
        return [key, renamePluckKeysInRuleSource(bound ? rule : mapRuleSourcePaths(rule, map), columns)];
      })
    );
  });
}

/**
 * How a rule of a component that was in the row `was` and is now in the row `now` (`undefined` for no
 * row) names what it read, for {@link followRowReads}. `ownsRows` for a section's own rule.
 */
function movedReadOf(
  was: string | undefined,
  now: string | undefined,
  ownsRows: boolean,
  before: RowFields,
  after: RowFields
): (path: string) => string {
  return (path) => {
    if (path.startsWith("row.")) {
      const read = path.slice("row.".length);
      let field: { id: string; key: string } | undefined;
      for (const entry of was === undefined ? [] : (before.fieldsIn.get(was) ?? [])) {
        const reaches = read === entry.key || read.startsWith(`${entry.key}.`) || read.startsWith(`${entry.key}[`);
        // The most specific key: a field in a container of the row over the container itself.
        if (reaches && (field === undefined || entry.key.length > field.key.length)) {
          field = entry;
        }
      }
      if (field === undefined) {
        return path;
      }
      const row = after.rowOf.get(field.id);
      const rest = read.slice(field.key.length);
      if (row === undefined) {
        return field.id + rest;
      }
      return row === now ? `row.${after.keyOf.get(field.id) ?? field.key}${rest}` : path;
    }
    if (now === undefined || ownsRows || isScopedExpressionPath(path)) {
      return path;
    }
    const id = leadingId(path);
    const key = after.rowOf.get(id) === now ? after.keyOf.get(id) : undefined;
    const shared = was !== undefined && before.rowOf.get(id) === was;
    return key === undefined || shared ? path : `row.${key}${path.slice(id.length)}`;
  };
}

/**
 * The rules inside a grid row read its fields by key (`row.<key>`), so they follow the keys
 * that moved in that row's collection, in the tree and in the open drafts: all of one edit's
 * keys as one map, so a swap stays a swap. So does a rule anywhere that reads a column of the
 * section by key (`pluck(items, "<key>")`, `items.0.<key>`). For an edit that leaves every component in
 * the row it was in (a rename). Run inside the step that moved them. The ids of the components
 * whose rules in the tree it rewrote.
 */
export function followRowKeys(
  controller: ControllerInternals,
  tree: ComponentTree,
  moves: readonly ValuePathMove[]
): string[] {
  const keysByCollection = new Map<string, { from: string; to: string }[]>();
  for (const move of moves) {
    const row = rowKeyMoveOf(move);
    if (row) {
      keysByCollection.set(row.collection, [
        ...(keysByCollection.get(row.collection) ?? []),
        { from: row.from, to: row.to }
      ]);
    }
  }
  if (keysByCollection.size === 0) {
    return [];
  }
  // A component's row is the innermost collection it sits in; a grid nested in a row reads that row.
  const rows = buildRowCollections(tree.getRoot());
  const plucked = pluckKeyMovesOf(tree.getRoot(), moves);
  return rewriteRules(controller, tree, (id, current) => {
    const collection = rows.get(id);
    const keys = collection === undefined ? undefined : keysByCollection.get(collection);
    return !keys && plucked.length === 0 ? current : moveRowKeysInRules(current, keys, plucked);
  });
}

/**
 * Every component's rules as `follow` gives them, written to the tree as one command and to the
 * open drafts, as parts of the step it runs in, so its Undo takes both back. The ids of the
 * components whose rules in the tree changed.
 */
function rewriteRules(
  controller: ControllerInternals,
  tree: ComponentTree,
  follow: (id: string, rules: ComponentRules) => ComponentRules
): string[] {
  const commands: BuilderCommand[] = [];
  const rewritten: string[] = [];
  for (const { node, rules: current } of ruleHolders(tree.getRoot())) {
    const next = follow(node.id, current);
    if (Object.entries(next).some(([key, rule]) => rule !== (current as Record<string, unknown>)[key])) {
      commands.push(new SetRulesCommand(tree, node.id, next));
      rewritten.push(node.id);
    }
  }
  const drafted = draftRulesCommand(controller, follow);
  if (drafted) {
    controller.editor.execute(drafted);
  }
  const [one] = commands;
  if (one) {
    controller.editor.execute(commands.length === 1 ? one : new CompositeCommand("MOVE_ROW_KEY_RULES", commands));
  }
  return rewritten;
}

/**
 * Runs `run` — a follow-up of the rename `rename` made a moment after it (the scenarios,
 * rewritten once the Tests chunk is in) — so that what it writes joins the rename's own entry
 * of the history, and an Undo takes it back with the id. That holds while the rename is still
 * the last thing done, and again on the change a Redo of it makes. While the rename is undone,
 * `run` is not run at all: it would write what the Undo took away and cost the Redo; the Redo
 * announces the rename again ({@link BuilderChangeEvent.historyStep}) for it to follow then.
 * Behind later renames or moves of data alone, it still joins the rename's entry, so quick
 * renames whose scenarios land late each keep theirs. After any other edit, or for a rename
 * the builder does not know, `run` writes a step of its own. Whether it joined.
 */
export function followRename(
  controller: ControllerInternals,
  rename: { from: string; to: string },
  run: () => void
): boolean {
  // `rename` is the rename's ids, or the first value path an edit moved (`dataMoved[0]`), a
  // rename's Save included.
  const names = (step: RenameStep): boolean =>
    [step.rename, step.moved].some(
      (handle) => handle !== undefined && handle.from === rename.from && handle.to === rename.to
    );
  const open = controller.openRename;
  if (open !== undefined && names(open)) {
    open.join(run);
    return true;
  }
  // The newest step of that name: a rename made again after its Undo is a step of its own.
  let known: RenameStep | undefined;
  for (let at = controller.recentSteps.length - 1; at >= 0 && known === undefined; at -= 1) {
    const step = controller.recentSteps[at]!;
    known = names(step) ? step : undefined;
  }
  if (known?.isUndone()) {
    return false;
  }
  // Below the top behind later renames and moves of data only, the step still takes it: those
  // write no scenarios but through follow-ups of their own, which land in the order the steps
  // were made, after this one. So each Undo takes one rename's scenarios back with its id. Any
  // other step since (an edit of the scenarios among them) makes it a step of its own.
  const since = known === undefined ? undefined : controller.editor.entriesAfter(known);
  if (
    known !== undefined &&
    since !== undefined &&
    since.length > 0 &&
    since.every((entry) => entry instanceof RenameStep)
  ) {
    controller.lateJoin = known;
    try {
      controller.editor.offerTo(known, () => known.join(run));
    } finally {
      controller.lateJoin = undefined;
    }
    return true;
  }
  run();
  return false;
}

/** Keeps `step` among the latest renames and moves of data, for {@link followRename} to know. */
export function remember(controller: ControllerInternals, step: RenameStep): void {
  controller.recentSteps.push(step);
  if (controller.recentSteps.length > RECENT_STEPS_KEPT) {
    controller.recentSteps.shift();
  }
}

/**
 * An Undo or a Redo (`by`) took a rename or a move of data back or made it again. A step that
 * moved data announces its moves, reversed on an Undo and as at first on a Redo, and a Redo
 * leaves the step open to follow-ups once it is through.
 */
export function historyStepped(controller: ControllerInternals, step: RenameStep, by: "undo" | "redo"): void {
  if (step.id === "RENAME_COMPONENT") {
    renameStepped(controller, step, by);
  }
  // An edit that turned out to move no data is a plain step: nothing follows it.
  const moved = step.dataMoved !== undefined && step.dataMoved.length > 0;
  if (moved) {
    // An Undo moves the answers back, so its moves run the other way; a Redo's are the first run's.
    controller.dataMovedToAnnounce = step.dataMoved!.map((move) =>
      by === "undo" ? { from: move.to, to: move.from } : { from: move.from, to: move.to }
    );
  }
  if (by === "redo" && (step.id === "RENAME_COMPONENT" || moved)) {
    controller.redoneStep = step;
  }
}

/**
 * An Undo or a Redo moved a rename's ids (`by`): the change says which way
 * ({@link BuilderChangeEvent.renameStepped}), the translations' hosts hear the ids move as at
 * the rename, and a selection on the id it left goes with it.
 */
export function renameStepped(controller: ControllerInternals, step: RenameStep, by: "undo" | "redo"): void {
  const { from, to } = by === "undo" ? { from: step.rename.to, to: step.rename.from } : step.rename;
  controller.renameSteppedToAnnounce = { from, to, by };
  controller.renamedIdsToAnnounce = [...(controller.renamedIdsToAnnounce ?? []), { kind: "components", from, to }];
  if (controller.selectedId === from) {
    controller.selectedId = to;
    controller.emit("selection", { selectedComponentId: to });
  }
}

/**
 * Every rule of every component that reads `from` rewritten to read `to` (a string formula
 * over the parser's spans, the object form through its formula) in
 * the tree and in the open drafts alike, whatever the rule's key (`visibleWhen`, `value`,
 * `defaultValue`, `filter`, `navigationGating` and the rest). A read of a grid row's key
 * (`row.sku`) is not the id's and is left to {@link followRowKeys}. Written to the tree as one
 * command, which {@link renameId} runs inside the rename's own history entry. A rule that is
 * left byte for byte is not written at all. A formula the parser rejects is left as it stands and reported in
 * `unparsed`, once per component and rule.
 */
export function followRenameInRules(
  controller: ControllerInternals,
  tree: ComponentTree,
  from: string,
  to: string
): { rules: string[]; unparsed: BuilderRenameNote[] } {
  const rules: string[] = [];
  const unparsed: BuilderRenameNote[] = [];
  const report = (componentId: string, notes: ReadonlyArray<{ rule: string; formula: string }>): void => {
    for (const note of notes) {
      if (
        !unparsed.some(
          (entry) => entry.componentId === componentId && entry.rule === note.rule && entry.formula === note.formula
        )
      ) {
        unparsed.push({ componentId, rule: note.rule, from, to, formula: note.formula });
      }
    }
  };
  const commands: BuilderCommand[] = [];
  for (const { node, rules: current } of ruleHolders(tree.getRoot())) {
    const followed = renameRules(current, from, to);
    report(node.id, followed.unparsed);
    if (followed.rules !== current) {
      commands.push(new SetRulesCommand(tree, node.id, followed.rules));
      rules.push(node.id);
    }
  }
  const [first] = commands;
  if (first) {
    controller.editor.execute(commands.length === 1 ? first : new CompositeCommand("RENAME_RULES", commands));
  }
  // The drafts' rules follow as a part of the rename's entry, so its Undo takes them back.
  for (const [draftId, draft] of controller.drafts) {
    if (isRecord(draft.rules)) {
      report(draftId, renameRules(draft.rules, from, to).unparsed);
    }
  }
  controller.editor.execute(new DraftRenameCommand(controller.drafts, from, to));
  return { rules, unparsed };
}
