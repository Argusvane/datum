/**
 * A form rename, or a move of the form's data, followed into the PDF layouts: their conditions,
 * bindings and sources in the catalog and in every built tree, as one command of the form's
 * history that joins the rename's own entry, so one Undo takes it all back and Redo does it again.
 */
import type { PdfConfiguration } from "../../core/schema/pdf-layout.js";
import type { ValuePathMove, ValuePathMoves } from "../formula/rename.js";
import type { BuilderCommand } from "../history/command-history.js";
import { builderText, type BuilderTextOptions } from "../logic/builder-texts.js";
import { pdfLayoutsOf } from "./layout-catalog-read.js";
import { renamePdfLayoutConditions } from "./layout-condition-rename.js";
import { followRenameInLayoutTree } from "./layout-conditions.js";
import type { PdfBuilderModeOptions } from "./pdf-builder-mode-types.js";
import type { PdfDesignerModule } from "./pdf-designer-loader.js";
import { recordFormStep } from "./pdf-layout-texts.js";
import { refreshReported, setStatus, type LayoutEntry } from "./pdf-layout-entry.js";
import type { PdfModeModel } from "./pdf-mode-model.js";

/** What {@link LayoutRenameFollow} reads of the mode it serves. */
export interface LayoutRenameFollowHost {
  model: PdfModeModel;
  /** The layouts' editing state, by id. */
  entries: ReadonlyMap<string, LayoutEntry>;
  options: Pick<PdfBuilderModeOptions, "form" | "onError" | "onChange">;
  /** The designer's chunk, if it is in: an open template designer's tree follows through it. */
  chunk: () => PdfDesignerModule | undefined;
  /** The form's ids, which tell a field bound by a bare data key from one bound by an id. */
  formIds: () => Set<string>;
  syncControls: () => void;
  /** The layouts' block as a step of the form's history (the mode's `blockCommand`). */
  blockCommand: (before: PdfConfiguration, after: PdfConfiguration) => BuilderCommand;
  words: () => BuilderTextOptions;
  /** Runs `run` as the mode's own push into open trees: their controllers' changes are not reported again. */
  quietly: <T>(run: () => T) => T;
}

/** The form's renames and moves of data, followed into one PDF mode's layouts. */
export class LayoutRenameFollow {
  /**
   * Set while an Undo or a Redo of a form rename's follow-up writes what the built trees did
   * not already carry into the catalog ({@link followFormStep}), so no designer is built again
   * over a tree that followed the step in place.
   */
  private carryingStep = false;
  private readonly host: LayoutRenameFollowHost;

  constructor(host: LayoutRenameFollowHost) {
    this.host = host;
  }

  /** Whether an Undo or a Redo of a rename's follow-up is writing into the catalog now. */
  public get carrying(): boolean {
    return this.carryingStep;
  }

  /** The ids `from` → `to` (or none), and where data went: see `PdfBuilderMode.formRenamed` and `formDataMoved`. */
  public follow(from: string, to: string, dataPath: ValuePathMoves | undefined): void {
    // A move of data alone (no id changed) still moves the path sources.
    if ((from === "" || from === to) && dataPath === undefined) {
      return;
    }
    const { model, options } = this.host;
    const blockBefore = model.configuration;
    const followed = renamePdfLayoutConditions(model.configuration, from, to, dataPath, this.host.formIds());
    const rewritten: string[] = [];
    for (const id of followed.renamed) {
      const layout = pdfLayoutsOf(followed.configuration).find((entry) => entry.id === id);
      if (!layout) {
        continue;
      }
      try {
        model.replaceQuietly(id, layout);
        rewritten.push(id);
      } catch (error) {
        options.onError?.("A layout's condition could not follow the rename", error);
      }
    }
    // Formulas that spell the old id but do not parse stay as written: say so, per layout.
    for (const note of followed.unparsed) {
      const tree = this.host.entries.get(note.layoutId)?.template !== undefined;
      if (!tree || (!note.where.startsWith("fields[") && !note.where.startsWith("areas["))) {
        this.reportUnparsed(note.layoutId, note.where, note.formula, from, to);
      }
    }
    // With a form history to hold it, the trees' follow-up is the form's step, not the trees':
    // written with no entry, and carried by the step's Undo and Redo. A mode with no form
    // history (a host's own wiring) leaves it a step of each tree's, as nothing else could undo it.
    const form = options.form?.();
    const recorded = typeof (form as { recordStep?: unknown } | undefined)?.recordStep === "function";
    const treesChanged = this.followInTrees(from, to, dataPath, { unrecorded: recorded, report: true }).length > 0;
    // The block and the trees as one command of the form's history: heard with the rename, it
    // joins the rename's own entry, so an Undo of the rename takes the conditions and sources
    // back with it, in the catalog and in every built tree.
    if (recorded && (rewritten.length > 0 || treesChanged)) {
      recordFormStep(form, this.followFormStep(blockBefore, model.configuration, from, to, dataPath));
    }
    this.host.syncControls();
    for (const id of rewritten) {
      const layout = model.layouts.find((entry) => entry.id === id);
      if (layout) {
        options.onChange?.({ layout, pdf: model.configuration, reason: "layouts" });
      }
    }
  }

  /**
   * The rename `from` → `to` (and the moves of data, `dataPath`) followed into every built
   * tree: the committed conditions, bindings and sources in place, an unsaved one in a draft
   * renamed rather than overwritten; `unrecorded`, with no entry of the tree's ({@link
   * followFormStep} holds it). `report` says what a formula that does not parse kept. The
   * entries whose tree changed.
   */
  private followInTrees(
    from: string,
    to: string,
    dataPath: ValuePathMoves | undefined,
    options: { unrecorded: boolean; report: boolean }
  ): LayoutEntry[] {
    const changed: LayoutEntry[] = [];
    const formIds = this.host.formIds();
    const chunk = this.host.chunk();
    this.host.quietly(() => {
      for (const entry of [...this.host.entries.values()]) {
        if (!entry.built || !(entry.designer ?? entry.template)) {
          continue;
        }
        // The committed condition in place, and the Rules tab's unsaved one renamed with it.
        let moved = followRenameInLayoutTree(entry.controller, from, to, dataPath, {
          unrecorded: options.unrecorded,
          formIds
        });
        // An open template designer's fields and areas hold their formulas in the tree too (it was made by the chunk, which is in).
        if (entry.template && chunk) {
          const followedTree = chunk.followRenameInTemplateTree(entry.controller, from, to, dataPath, {
            unrecorded: options.unrecorded
          });
          moved = followedTree.changed || moved;
          if (options.report) {
            for (const note of followedTree.unparsed) {
              this.reportUnparsed(entry.id, note.nodeId, note.formula, from, to);
            }
          }
        }
        if (moved) {
          refreshReported(entry);
          changed.push(entry);
        }
      }
    });
    return changed;
  }

  /**
   * A form rename's follow-up in the layouts (or a move of data's) as one command of the form's
   * history: the block's change (the mode's `blockCommand`) and every built tree's, made once both
   * are written, so its first run leaves things as they are. Undo and Redo follow the rename
   * the way the step goes in every tree built by then, with no entry of the tree's (the old id
   * back, or the new one again), as the form rename's journeys are followed: each tree writes
   * its layout into the catalog as it hears its edit, so the block's own Undo or Redo, carried
   * onto the catalog as it then stands, is left only the layouts no tree holds (one never
   * opened) and never rebuilds a designer, nor takes its history, over a change it already has.
   */
  private followFormStep(
    before: PdfConfiguration,
    after: PdfConfiguration,
    from: string,
    to: string,
    dataPath: ValuePathMoves | undefined
  ): BuilderCommand {
    const { model, options } = this.host;
    const block = this.host.blockCommand(before, after);
    let first = true;
    const follow = (back: boolean): LayoutEntry[] =>
      this.followInTrees(back ? to : from, back ? from : to, back ? reversedMoves(dataPath) : dataPath, {
        unrecorded: true,
        report: false
      });
    const carry = (back: boolean, run: () => void): void => {
      const was = model.configuration;
      const moved = follow(back);
      const written = model.configuration;
      this.carryingStep = true;
      try {
        run();
      } catch (error) {
        // A step that fails (a host's change listener throws) leaves the form as it stood: the trees and the catalog go back with it.
        follow(!back);
        model.apply(was);
        throw error;
      } finally {
        this.carryingStep = false;
      }
      // The trees wrote every layout the step changed: the block's put, which says the change, had nothing left to do.
      const layout =
        moved.length > 0 && model.configuration === written
          ? model.layouts.find((entry) => entry.id === moved[0]!.id)
          : undefined;
      if (layout) {
        this.host.syncControls();
        options.onChange?.({ layout, pdf: model.configuration, reason: "layouts" });
      }
    };
    return {
      id: "PDF_LAYOUTS",
      execute: () => {
        if (first) {
          first = false;
          block.execute();
          return;
        }
        carry(false, () => block.execute());
      },
      undo: () => carry(true, () => block.undo())
    };
  }

  /** A formula a rename could not follow, said on the layout's status line and through `onError`. */
  private reportUnparsed(layoutId: string, where: string, formula: string, from: string, to: string): void {
    const message = builderText(
      "pdf.rename.unparsed",
      { layout: layoutId, where, from, to, formula },
      this.host.words()
    );
    const entry = this.host.entries.get(layoutId);
    if (entry) {
      setStatus(entry, message, "error");
    }
    this.host.options.onError?.(message);
  }
}

/** The moves of data the other way round: where an Undo of the step that made them sends the data. */
function reversedMoves(moves: ValuePathMoves | undefined): ValuePathMoves | undefined {
  if (moves === undefined) {
    return undefined;
  }
  const list: readonly ValuePathMove[] = Array.isArray(moves)
    ? (moves as readonly ValuePathMove[])
    : [moves as ValuePathMove];
  const back = list.map((move) => ({ from: move.to, to: move.from }));
  return Array.isArray(moves) ? back : back[0];
}
