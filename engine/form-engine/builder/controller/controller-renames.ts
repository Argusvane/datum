/**
 * Following a rename into what reads the old name. A component's rename is one step of the history
 * with all it rewrites: its row fields and collection path, the rules that read it, the rules in a
 * row that read a key it moved, the print header and footer, and its translations; an edit that
 * moves answers takes the same follow-ups. A language's rename reaches the PDF layouts' document
 * language. Kept apart from the controller, which holds the steps these make.
 */
import type { ComponentRules } from "../../core/schema/types.js";
import { renameIdInRuleSource, repointLeadingIds, unparsedFormulaNaming, moveValuePath, pluckKeyMovesOf, renamePluckKeysInRuleSource, renameRowKeysInRuleSource, rowKeyMoveOf, type ValuePathMove } from "../formula/rename.js";
import { isPlainObject } from "./controller-property-paths.js";
import { assertValidComponentId } from "../../core/tree/component-id.js";
import { ComponentTree } from "../../core/tree/component-tree.js";
import { buildDataPaths, buildRowCollections, holdsData } from "../../core/tree/data-scope.js";
import { isSafeSegment, isStale, moveTranslations, readTranslation, writeTranslationEntry, sourceHash, type TextAddress } from "../../core/localization/translations.js";
import { moveReviewLabelTexts, type RenamedTextId } from "./translation-rules.js";
import { CompositeCommand, SetPropertyCommand, SetRulesCommand } from "../tree-editor/tree-editor.js";
import type { BuilderCommand } from "../history/command-history.js";
import { RenameStep } from "../history/rename-step.js";
import { rewritePlaceholders } from "../../core/text/placeholders.js";
import { printSlotReadsAnswer } from "../../render/print/slot-text.js";
import { DraftRenameCommand, renameNodeCommand } from "./controller-commands.js";
import { scratchTreeOf, dataPlacesOf, renameDataProblem } from "./controller-data-paths.js";
import type { ControllerInternals } from "./controller-internals.js";
import { collectNodes } from "./controller-tree-shape.js";
import type { BuilderRenameNote } from "./controller-types.js";
import { draftRulesCommand } from "./controller-drafts.js";
import { translationsCommand } from "./controller-languages.js";

/** `rules` with each rule's reads of a renamed node led by its new id ({@link repointLeadingIds}). */
export function repointRulePaths(rules: ComponentRules, renames: ReadonlyMap<string, string>): ComponentRules {
  return Object.fromEntries(Object.entries(rules).map(([key, rule]) => [key, repointLeadingIds(rule, renames)])) as ComponentRules;
}

/**
 * `rules` with every rule that reads `from` rewritten to read `to` (`renameIdInRuleSource`: a
 * formula string over the parser's spans, the object form through its formula), the same object
 * when none does; and, per rule, a formula that spells `from` but does
 * not parse, left as written. Every key of the object is a rule, so every key is read. A read of
 * a row's key (`row.sku`) is not the id's: it follows the keys the rename moved instead.
 */
export function renameRules(rules: ComponentRules, from: string, to: string): { rules: ComponentRules; unparsed: Array<{ rule: string; formula: string }> } {
  const unparsed: Array<{ rule: string; formula: string }> = [];
  let next: Record<string, unknown> | undefined;
  for (const [key, rule] of Object.entries(rules)) {
    const formula = unparsedFormulaNaming(rule, from);
    if (formula !== undefined) {
      unparsed.push({ rule: key, formula });
    }
    const renamed = renameIdInRuleSource(rule, from, to);
    if (renamed !== rule) {
      next ??= { ...rules };
      next[key] = renamed;
    }
  }
  return { rules: next === undefined ? rules : (next as ComponentRules), unparsed };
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
export function renameWith(controller: ControllerInternals, currentId: string, nextIdRaw: string, edit: BuilderCommand | undefined, configuration: unknown): boolean {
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
  const taken = tree.find(nextId) ? `ID "${nextId}" already exists.` : controller.claimedIdError(nextId);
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
    const step = new RenameStep({ from: currentId, to: nextId }, [...(edit ? [edit] : []), renameNodeCommand(tree, currentId, nextId)], (by) => historyStepped(controller, step, by));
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
        const moved = translationsCommand(controller,
          controller.translationsValue,
          moveReviewLabelTexts(
            moveTranslations(controller.translationsValue, { kind: "components", owner: currentId }, { kind: "components", owner: nextId }),
            currentId,
            nextId,
            renamedIds
          )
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
      if (controller.renameFollowsRulesOption === false) {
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
      followPrintSlots(controller,
        tree,
        [...pathsBefore].flatMap(([id, was]) => {
          const now = pathsAfter.get(id === currentId ? nextId : id);
          return now !== undefined && now !== was ? [{ from: was, to: now }] : [];
        })
      );
      const followedById = controller.renameFollowsRulesOption === false ? { rules: [], unparsed: [] } : followRenameInRules(controller, tree, currentId, nextId);
      const followed = { rules: [...new Set([...followedById.rules, ...rowRules])], unparsed: followedById.unparsed };
      controller.renameNotesValue = followed.unparsed;
      const dataPathAfter = dataPathBefore === undefined ? undefined : buildDataPaths(tree.getRoot()).get(nextId);
      controller.renamedToAnnounce = {
        from: currentId,
        to: nextId,
        ...(dataPathBefore !== undefined && dataPathAfter !== undefined && (dataPathBefore !== currentId || dataPathAfter !== nextId) && dataPathBefore !== dataPathAfter
          ? { dataPath: { from: dataPathBefore, to: dataPathAfter } }
          : {}),
        ...(followed.rules.length > 0 ? { rules: followed.rules } : {}),
        ...(followed.unparsed.length > 0 ? { unparsed: followed.unparsed } : {})
      };
      // Heard inside the step: a mode that rewrites a document of the form's own (a PDF
      // layout's condition, the scenarios) as it hears of the rename writes into this entry.
      controller.emitChange("edit");
    });
    return true;
  } catch (error) {
    controller.idError = error instanceof Error ? error.message : controller.builderWords().text("controller.idInvalid");
    controller.emitChange("edit");
    return false;
  }
}

/**
 * Runs `command` (an edit that may move where answers are stored) as a step of the history.
 * When it moved a data-holding component's value path, the step stays open to the follow-ups
 * like a rename's ({@link followRename}): the rules inside a grid row that read a moved row
 * key follow at once, the moves are announced ({@link BuilderChangeEvent.dataMoved}), and the
 * step is returned so the caller announces its change inside it. `undefined` otherwise.
 */
export function executeMovingData(controller: ControllerInternals, command: BuilderCommand): RenameStep | undefined {
  const tree = controller.editor.componentTree();
  const before = dataPlacesOf(tree);
  const step: RenameStep = new RenameStep({ from: "", to: "" }, [command], (by) => historyStepped(controller, step, by), "MOVE_DATA");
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
  if (!first) {
    return undefined;
  }
  step.rename = first;
  step.dataMoved = moves;
  controller.openRename = step;
  remember(controller, step);
  step.join(() => {
    followRowKeys(controller, tree, moves);
    followPrintSlots(controller, tree, moves);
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
export function followPrintSlots(controller: ControllerInternals, tree: ComponentTree, moves: readonly ValuePathMove[]): void {
  const rootId = tree.rootId();
  const configuration = tree.find(rootId)?.configuration;
  const print = isPlainObject(configuration) && isPlainObject(configuration.print) ? configuration.print : undefined;
  if (moves.length === 0 || !print) {
    return;
  }
  const follow = (text: string): string => rewritePlaceholders(text, (path) => (printSlotReadsAnswer(path) ? moveValuePath(path, moves) : path));
  let nextPrint: Record<string, unknown> | undefined;
  let translations = controller.translationsValue;
  for (const band of ["header", "footer"] as const) {
    const region = print[band];
    for (const slot of ["start", "end"] as const) {
      const text = isPlainObject(region) ? region[slot] : undefined;
      if (typeof text !== "string") {
        continue;
      }
      const followed = follow(text);
      if (followed !== text) {
        nextPrint ??= structuredClone(print);
        (nextPrint[band] as Record<string, unknown>)[slot] = followed;
      }
      const address: TextAddress = { kind: "form", path: ["print", band, slot] };
      for (const locale of Object.keys(translations ?? {})) {
        const entry = readTranslation(translations, locale, address);
        const worded = entry ? follow(entry.text) : undefined;
        if (entry && worded !== undefined && (worded !== entry.text || followed !== text)) {
          translations = writeTranslationEntry(translations, locale, address, { text: worded, source: isStale(entry, text) ? entry.source : sourceHash(followed) });
        }
      }
    }
  }
  if (nextPrint) {
    controller.editor.execute(new SetPropertyCommand(tree, rootId, "print", nextPrint));
  }
  const translated = translationsCommand(controller, controller.translationsValue, translations);
  if (translated) {
    controller.editor.execute(translated);
  }
}

/**
 * The rules inside a grid row read its fields by key (`row.<key>`), so they follow the keys
 * that moved in that row's collection, in the tree and in the open drafts: all of one edit's
 * keys as one map, so a swap stays a swap. So does a rule anywhere that reads a column of the
 * section by key (`pluck(items, "<key>")`). Run inside the step that moved them. The ids of the
 * components whose rules in the tree it rewrote.
 */
export function followRowKeys(controller: ControllerInternals, tree: ComponentTree, moves: readonly ValuePathMove[]): string[] {
  const keysByCollection = new Map<string, { from: string; to: string }[]>();
  for (const move of moves) {
    const row = rowKeyMoveOf(move);
    if (row) {
      keysByCollection.set(row.collection, [...(keysByCollection.get(row.collection) ?? []), { from: row.from, to: row.to }]);
    }
  }
  const commands: BuilderCommand[] = [];
  const rewritten: string[] = [];
  if (keysByCollection.size > 0) {
    // A component's row is the innermost collection it sits in; a grid nested in a row reads that row.
    const rows = buildRowCollections(tree.getRoot());
    const plucked = pluckKeyMovesOf(tree.getRoot(), moves);
    const follow = (id: string, current: ComponentRules): ComponentRules => {
      const collection = rows.get(id);
      const keys = collection === undefined ? undefined : keysByCollection.get(collection);
      if (!keys && plucked.length === 0) {
        return current;
      }
      return Object.fromEntries(
        Object.entries(current).map(([key, rule]) => [key, renamePluckKeysInRuleSource(keys ? renameRowKeysInRuleSource(rule, keys) : rule, plucked)])
      ) as ComponentRules;
    };
    for (const node of collectNodes(tree.getRoot())) {
      if (isPlainObject(node.rules)) {
        const current = node.rules as ComponentRules;
        const next = follow(node.id, current);
        if (Object.entries(next).some(([key, rule]) => rule !== (current as Record<string, unknown>)[key])) {
          commands.push(new SetRulesCommand(tree, node.id, next));
          rewritten.push(node.id);
        }
      }
    }
    // The drafts' rules follow as a part of the step too, so its Undo takes them back.
    const drafted = draftRulesCommand(controller, (id, rules) => follow(id, rules));
    if (drafted) {
      controller.editor.execute(drafted);
    }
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
export function followRename(controller: ControllerInternals, rename: { from: string; to: string }, run: () => void): boolean {
  // `rename` is the rename's ids, or the first value path an edit moved (`dataMoved[0]`), a
  // rename's Save included.
  const names = (step: RenameStep): boolean => [step.rename, step.moved].some((handle) => handle !== undefined && handle.from === rename.from && handle.to === rename.to);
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
  if (known !== undefined && since !== undefined && since.length > 0 && since.every((entry) => entry instanceof RenameStep)) {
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
    controller.dataMovedToAnnounce = step.dataMoved!.map((move) => (by === "undo" ? { from: move.to, to: move.from } : { from: move.from, to: move.to }));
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
export function followRenameInRules(controller: ControllerInternals, tree: ComponentTree, from: string, to: string): { rules: string[]; unparsed: BuilderRenameNote[] } {
  const rules: string[] = [];
  const unparsed: BuilderRenameNote[] = [];
  const report = (componentId: string, notes: ReadonlyArray<{ rule: string; formula: string }>): void => {
    for (const note of notes) {
      if (!unparsed.some((entry) => entry.componentId === componentId && entry.rule === note.rule && entry.formula === note.formula)) {
        unparsed.push({ componentId, rule: note.rule, from, to, formula: note.formula });
      }
    }
  };
  const commands: BuilderCommand[] = [];
  for (const node of collectNodes(tree.getRoot())) {
    if (!isPlainObject(node.rules)) {
      continue;
    }
    const followed = renameRules(node.rules as ComponentRules, from, to);
    report(node.id, followed.unparsed);
    if (followed.rules !== node.rules) {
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
    if (isPlainObject(draft.rules)) {
      report(draftId, renameRules(draft.rules, from, to).unparsed);
    }
  }
  controller.editor.execute(new DraftRenameCommand(controller.drafts, from, to));
  return { rules, unparsed };
}
