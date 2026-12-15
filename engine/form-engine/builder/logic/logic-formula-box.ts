/**
 * The Logic editor's formula box: the plain textarea first (`formula/formula-textarea.ts`) and the
 * CodeMirror editor once its chunk lands (`formula/formula-editor-loader.ts`); on a failed load the
 * textarea stays with a Retry. The box's DOM is kept across the surface's repaints (moved into the
 * fresh slot), and a keystroke in it never repaints: it writes the working copy and the surface
 * refreshes its live parts.
 *
 * Also the plugin functions the host wired, as the box lists them and as Try it evaluates them.
 */
import type { FormulaFunctionSignature } from "../../core/expressions/formula-types.js";
import {
  FORMULA_SNIPPETS,
  formulaFunctionRows,
  formulaSignatures,
  pluginSnippets,
  type FormulaFunctionRow,
  type FormulaFunctionTableSource,
  type FormulaSnippet
} from "../formula/feel-functions.js";
import type { FormulaEditorModule } from "../formula/formula-editor-loader.js";
import type { FormulaField } from "../formula/formula-fields.js";
import {
  formulaEditorState,
  mountFormulaTextarea,
  type FormulaEditor,
  type FormulaEditorOptions,
  type FormulaEditorState
} from "../formula/formula-textarea.js";
import { esc } from "../web-component/builder-shared.js";
import type { BuilderTextOptions } from "./builder-texts.js";
import { VALUE_KINDS } from "./logic-rule-kinds.js";
import { builderText } from "./logic-texts-en.js";
import type { Working } from "./logic-working-copy.js";

/**
 * The plugin functions' evaluators, when the source is a registry (its `functions()`): what
 * Try it evaluates a call to a plugin function with. A table of rows alone lists and parses
 * the names, and Try it then reads a call to one as empty.
 */
export function pluginFunctionsOf(
  source: FormulaFunctionTableSource | undefined
): Record<string, (args: unknown[]) => unknown> | undefined {
  if (source === undefined || Array.isArray(source)) {
    return undefined;
  }
  const registry = source as { functions?: () => Record<string, (args: unknown[]) => unknown> };
  return typeof registry.functions === "function" ? registry.functions() : undefined;
}

/** The signatures a formula parses against: the built-ins', and a registry source's own. */
export function signaturesOf(source: FormulaFunctionTableSource | undefined): FormulaFunctionSignature[] {
  return formulaSignatures(
    source !== undefined && !Array.isArray(source) && "signatures" in source
      ? (source as { signatures(): FormulaFunctionSignature[] })
      : undefined
  );
}

/** What {@link LogicFormulaBox} reads of the surface it serves. */
export interface LogicFormulaBoxHost {
  root: ShadowRoot;
  /** The rule the editor works on; the box writes its text. */
  working: () => Working | undefined;
  /** The surface's locale and catalog, for the box's words (read through the Logic area's lookup). */
  textOptions: () => BuilderTextOptions;
  /** The fields a formula may read. */
  fields: () => FormulaField[];
  /** The plugin functions the host wired, listed with the built-ins. */
  functionSource: () => FormulaFunctionTableSource | undefined;
  /** How the CodeMirror editor is loaded (a test swaps it on the surface). */
  loader: () => Promise<FormulaEditorModule>;
  /** A keystroke changed the copy's text: the surface refreshes what follows it, without a repaint. */
  edited: () => void;
}

/** The formula box of the open rule. */
export class LogicFormulaBox {
  private readonly host: LogicFormulaBoxHost;
  /** The box, kept across repaints; `undefined` until an editable rule is open. */
  private box: FormulaEditor | undefined;
  /** The box's parse state as of its last callback; computed from the text when the box has not spoken yet. */
  private editorState: FormulaEditorState | undefined;
  /** Whether the CodeMirror chunk failed to load for the open box: the textarea stays, with Retry. */
  private editorFailed = false;
  /** Where the "Formula reference" link goes; absent, the repository's `docs/formulas.md`. */
  public referenceHref: string | undefined;

  public constructor(host: LogicFormulaBoxHost) {
    this.host = host;
  }

  /** The box as mounted, if any. */
  public get editor(): FormulaEditor | undefined {
    return this.box;
  }

  public get hasFocus(): boolean {
    return this.box?.hasFocus === true;
  }

  public focus(): void {
    this.box?.focus();
  }

  /** Puts `text` in the box from outside it (a "Try one" chip, the stored rule moving under a clean copy). */
  public setText(text: string): void {
    this.editorState = undefined;
    this.box?.setText(text);
  }

  public functionRows(): FormulaFunctionRow[] {
    return formulaFunctionRows(this.host.functionSource());
  }

  private snippets(): FormulaSnippet[] {
    return [...FORMULA_SNIPPETS, ...pluginSnippets(this.functionRows())];
  }

  private editorOptions(working: Working): FormulaEditorOptions {
    const signatures = signaturesOf(this.host.functionSource());
    const options: FormulaEditorOptions = {
      text: working.text,
      label: builderText("logic.editor.formula", undefined, this.host.textOptions()),
      fields: this.host.fields(),
      functions: this.functionRows(),
      signatures,
      multiline: VALUE_KINDS.has(working.kind),
      snippets: this.snippets(),
      onChange: (text, state) => this.onFormulaEdit(text, state),
      onCommit: (text, state) => this.onFormulaEdit(text, state)
    };
    const words = this.host.textOptions();
    if (words.locale) {
      options.locale = words.locale;
    }
    if (words.catalog) {
      options.catalog = words.catalog;
    }
    return options;
  }

  /** The box's state for the text it holds, computed when the box has not reported yet. */
  public state(): FormulaEditorState | undefined {
    const working = this.host.working();
    if (!working) {
      return undefined;
    }
    if (this.editorState !== undefined) {
      return this.editorState;
    }
    const words = this.host.textOptions();
    this.editorState = formulaEditorState(working.text, {
      fields: this.host.fields(),
      signatures: signaturesOf(this.host.functionSource()),
      ...(words.locale ? { locale: words.locale } : {}),
      ...(words.catalog ? { catalog: words.catalog } : {})
    });
    return this.editorState;
  }

  /** A keystroke in the box: the copy and the live parts follow; no repaint (the box keeps its caret). */
  private onFormulaEdit(text: string, state: FormulaEditorState): void {
    const working = this.host.working();
    if (!working) {
      return;
    }
    working.text = text;
    this.editorState = state;
    this.host.edited();
  }

  /**
   * Puts the formula box into the slot the paint drew: the box kept from before, moved, or a
   * new one, the textarea first and the CodeMirror editor once its chunk lands.
   */
  public mount(): void {
    const slot = this.host.root.querySelector<HTMLElement>("[data-logic-formula-slot]");
    const working = this.host.working();
    if (!slot || !working) {
      this.drop();
      return;
    }
    if (this.box) {
      slot.replaceChildren(this.box.dom);
      this.box.setFields(this.host.fields());
      this.drawEditorFailed(slot);
      return;
    }
    const textarea = mountFormulaTextarea(slot, this.editorOptions(working));
    this.box = textarea;
    this.editorFailed = false;
    this.loadEditor(textarea);
  }

  /** Retry after the editor's chunk failed: the note goes and the chunk is asked for again. */
  public retry(): void {
    const editor = this.box;
    if (editor) {
      this.editorFailed = false;
      editor.dom.parentElement?.querySelector("[data-logic-editor-failed]")?.remove();
      this.loadEditor(editor);
    }
  }

  /** Swaps the CodeMirror editor in for `textarea` when its chunk lands, keeping text and focus; keeps the textarea on failure. */
  private loadEditor(textarea: FormulaEditor): void {
    this.host.loader().then(
      (module) => {
        const working = this.host.working();
        const parent = textarea.dom.parentElement;
        if (this.box !== textarea || !working || !parent || !textarea.dom.isConnected) {
          return;
        }
        const box = textarea.contentDom as HTMLTextAreaElement;
        const focused = textarea.hasFocus;
        const caret = box.selectionStart;
        const options = {
          ...this.editorOptions(working),
          text: textarea.getText(),
          condition: !VALUE_KINDS.has(working.kind)
        };
        const referenceHref = this.referenceHref;
        if (referenceHref !== undefined) {
          (options as { referenceHref?: string }).referenceHref = referenceHref;
        }
        const editor = module.mountFormulaEditor(parent, options);
        textarea.destroy();
        this.box = editor;
        if (focused) {
          editor.focus(caret);
        }
      },
      () => {
        if (this.box !== textarea) {
          return;
        }
        this.editorFailed = true;
        const parent = textarea.dom.parentElement;
        if (parent) {
          this.drawEditorFailed(parent);
        }
      }
    );
  }

  /** The note under the textarea when the editor's chunk failed: the plain box still works, with Retry. */
  private drawEditorFailed(slot: HTMLElement): void {
    slot.querySelector("[data-logic-editor-failed]")?.remove();
    if (!this.editorFailed) {
      return;
    }
    const note = document.createElement("p");
    note.className = "note editor-failed";
    note.dataset.tone = "warning";
    note.dataset.logicEditorFailed = "";
    const words = this.host.textOptions();
    note.innerHTML = `${esc(builderText("editor.failed", undefined, words))} <button type="button" class="link-btn" data-logic-editor-retry>${esc(builderText("editor.retry", undefined, words))}</button>`;
    slot.append(note);
  }

  /** Destroys the box (its window and document listeners go with it) and forgets its state. */
  public drop(): void {
    this.box?.destroy();
    this.box = undefined;
    this.editorState = undefined;
    this.editorFailed = false;
  }
}
