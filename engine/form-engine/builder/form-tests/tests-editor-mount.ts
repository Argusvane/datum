/**
 * The Tests panel's editor as the panel holds it: the box drawn in the page, and the function
 * that draws one. Both editors (CodeMirror's, and the plain text box that stands in until it
 * loads) are made to it; the words, marks, problems and completions they show are the model's
 * (`tests-model.ts`).
 */
import type { TestsEditorMark, TestsEditorOptions, TestsEditorProblem } from "./tests-model.js";

export interface TestsEditor {
  readonly element: HTMLElement;
  getText(): string;
  /** Replaces the text; the caret stays on its line when `keepCaret`, else goes to the end. */
  setText(text: string, options?: { keepCaret?: boolean }): void;
  /** Inserts a statement on its own line after the caret's line (or at the end), indented like its neighbours, and moves the caret to it. `afterLine` places it after that 1-based line instead; `focus: false` leaves the focus where it is (Record and Assert this write while the canvas holds it). */
  insertLine(text: string, options?: { afterLine?: number; focus?: boolean }): void;
  setMarks(marks: readonly TestsEditorMark[]): void;
  setProblems(problems: readonly TestsEditorProblem[]): void;
  /** Focuses the box; with `line`, puts the caret at that line's start and scrolls it into view. */
  focus(line?: number): void;
  /** The caret's 1-based line. */
  caretLine(): number;
  destroy(): void;
}

export type MountTestsEditor = (parent: HTMLElement, options: TestsEditorOptions) => TestsEditor;
