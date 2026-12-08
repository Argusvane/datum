/**
 * Undo and redo for the builder's CodeMirror boxes (the formula editor, the tests editor and the
 * editable JSON view) without CodeMirror's commands package.
 *
 * Imported only by those three editors, which are lazy chunks sharing CodeMirror: nothing eager
 * may import it, and no barrel re-exports it, or CodeMirror would reach the eager bundle.
 */
import type { AnnotationType, EditorSelection, Extension, Text } from "@codemirror/state";
import { EditorView, keymap, type ViewUpdate } from "@codemirror/view";

/** One state of the text an undo can go back to. */
interface Snapshot {
  doc: Text;
  selection: EditorSelection;
}

/** How a box's history tells its edits apart; see {@link snapshotHistory}. */
export interface SnapshotHistoryOptions {
  /**
   * The user events told apart, most specific first (`input.type` before `input`): an edit is
   * of the first kind any of its transactions carries, and of none of them is `other`.
   */
  kinds: readonly string[];
  /** The kinds that always start a step of their own, however close the edit before (`other` always does). */
  alone: readonly string[];
}

/** The steps kept; the oldest is dropped past this. */
const KEPT = 200;

/** Edits of one kind closer together than this, in milliseconds, are one step. */
const BURST = 500;

/**
 * Undo and redo for one box: the text before each burst of edits, kept per editor. A burst is
 * the edits of one kind (typing, deleting, ...; see {@link SnapshotHistoryOptions.kinds}) less
 * than half a second apart, as an editor's undo usually groups them; a kind in `alone`, and an
 * edit of no listed kind, starts a step every time. Whole-text snapshots, which the document's
 * shared tree makes cheap, rather than inverted changes: each box holds a short text.
 *
 * `mark` is the box's own annotation: the history writes `undo` with it when it restores a
 * snapshot, and an edit carrying it at all (the host's `set` too) records nothing. The editor
 * calls `reset()` when its host sets the text, which starts the history over. Mod-z undoes,
 * Mod-Shift-z and Mod-y redo; with nothing to take back the key is still handled, so the
 * browser's own undo never runs against the editor's DOM.
 */
export function snapshotHistory(
  mark: AnnotationType<"undo" | "set">,
  options: SnapshotHistoryOptions
): { extension: Extension; reset(): void } {
  const undone: Snapshot[] = [];
  const redone: Snapshot[] = [];
  let last = { kind: "", time: 0 };
  const kindOf = (update: ViewUpdate): string => {
    for (const kind of options.kinds) {
      if (update.transactions.some((tr) => tr.isUserEvent(kind))) {
        return kind;
      }
    }
    return "other";
  };
  const step = (view: EditorView, from: Snapshot[], to: Snapshot[]): boolean => {
    const entry = from.pop();
    if (!entry) {
      return true;
    }
    to.push({ doc: view.state.doc, selection: view.state.selection });
    last = { kind: "", time: 0 };
    view.dispatch({
      changes: { from: 0, to: view.state.doc.length, insert: entry.doc },
      selection: entry.selection,
      scrollIntoView: true,
      annotations: mark.of("undo")
    });
    return true;
  };
  return {
    extension: [
      EditorView.updateListener.of((update) => {
        if (!update.docChanged || update.transactions.some((tr) => tr.annotation(mark) !== undefined)) {
          return;
        }
        const kind = kindOf(update);
        const now = Date.now();
        if (kind !== last.kind || kind === "other" || options.alone.includes(kind) || now - last.time > BURST) {
          undone.push({ doc: update.startState.doc, selection: update.startState.selection });
          if (undone.length > KEPT) {
            undone.shift();
          }
        }
        last = { kind, time: now };
        redone.length = 0;
      }),
      keymap.of([
        { key: "Mod-z", run: (view) => step(view, undone, redone), preventDefault: true },
        { key: "Mod-Shift-z", run: (view) => step(view, redone, undone), preventDefault: true },
        { key: "Mod-y", run: (view) => step(view, redone, undone), preventDefault: true }
      ])
    ],
    reset(): void {
      undone.length = 0;
      redone.length = 0;
      last = { kind: "", time: 0 };
    }
  };
}
