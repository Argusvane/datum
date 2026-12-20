/**
 * The markup more than one panel draws, outside the inspector's rows: the escaper, the delete,
 * discard and unsaved-changes prompts, the keyed-text editor, the header and footer parts, and the
 * palette.
 */
import type { InspectorField } from "../../property-editor/inspector-model.js";
import { isCodeText, type LargerTextKind } from "../../property-editor/long-text-model.js";
import { builderPlural, builderText, type BuilderTextOptions } from "../../logic/builder-texts.js";
import {
  BUILTIN_ICONS,
  ICON_FALLBACK_CLASS,
  defaultIconSet,
  renderIcon,
  svgIconMarkup,
  type IconSet
} from "../../../render/icons/icon-set.js";
import { BUILTIN_ICON_ATTRS } from "../../../render/icons/builtin-icons.js";
import { PALETTE_GLYPH_BODIES, PALETTE_GLYPH_VIEWBOX } from "./palette-glyphs.js";
import type { DatumIconName } from "../../../render/icons/icon-names.js";
import { escapeHtml } from "../../../render/core/escape-html.js";
import type { UnsavedChangesDecision } from "../../controller/controller-types.js";
import type { FormChromePart, FormChromePartType } from "../../../core/schema/form-chrome.js";

/** Re-exported so the builder panels keep one escaper, shared with the form markup. */
export const esc = escapeHtml;

/**
 * One of the Form panel's own sections after the form's (Identity, Formulas, Browser assistants):
 * a folding section under its heading, its rows one under another. `id` names it to the panel
 * (`data-inspector-section`), which remembers it folded. `summary` is what the heading says after
 * its name while folded (`sectionSummaryHtml`).
 */
export function formSectionHtml(
  id: string,
  title: string,
  open: boolean,
  rows: readonly string[],
  summary = ""
): string {
  return `<details class="inspector-section" data-inspector-section="${esc(id)}"${open ? " open" : ""}>
      <summary>${esc(title)}${summary}</summary>
      <div class="inspector-section-body">
        ${rows.join("\n        ")}
      </div>
    </details>`;
}

/**
 * A sentence whose template is the catalog's but which holds markup (a name, a `<code>` id):
 * the template's own words are escaped and each `{slot}` becomes the markup given for it. `render`
 * fills the template with the stand-ins it is handed, so one call serves a plain key and a plural.
 */
export function htmlWith(render: (slots: Record<string, string>) => string, html: Record<string, string>): string {
  const marks: Record<string, string> = {};
  for (const name of Object.keys(html)) {
    marks[name] = `\u0001${name}\u0001`;
  }
  // eslint-disable-next-line no-control-regex -- U+0001 brackets each slot's stand-in because no catalog text holds it.
  return esc(render(marks)).replace(/\u0001(\w+)\u0001/g, (whole, name: string) => html[name] ?? whole);
}

export interface DeleteConfirmation {
  componentId: string;
  /** The component's display label, shown so the author can tell which one this is. */
  label: string;
  /** Number of components that go with it, so a container's blast radius is visible. */
  descendantCount: number;
  /**
   * The id the dialog names it by beside its label: `componentId` when absent, the text its ID
   * row shows, or `false` where the inspector shows it none — a builder's own node id, never the
   * author's (`journey-page_2`), which the label alone names.
   */
  idShown?: string | false | undefined;
  /**
   * What else in the form names it (`BuilderController.dependentsOf`), worded by
   * `dependentsHeading` and `dependentLines`. Absent or empty: the dialog is the plain one.
   * Present: the list, and an "Also remove references" box (`data-confirm-also-remove`), unticked,
   * when something listed can be cleared (`clears`, true when absent). `tests`: test scenarios are
   * among them, which a delete never changes, box or not, and a note says so.
   */
  dependents?: { heading: string; lines: readonly string[]; clears?: boolean; tests?: boolean } | undefined;
}

/**
 * The confirmation for a pending delete: a `<dialog>` the panel shows modally (see
 * `CONFIRM_STYLES`). Returns `""` when nothing is pending, so a caller can drop it straight
 * into its markup.
 */
export function deleteConfirmHtml(pending: DeleteConfirmation | undefined, words?: BuilderTextOptions): string {
  if (!pending) {
    return "";
  }
  const what = `“${esc(pending.label)}”${pending.idShown === false ? "" : ` (<code>${esc(pending.idShown ?? pending.componentId)}</code>)`}`;
  const body = htmlWith(
    (slots) =>
      pending.descendantCount > 0
        ? builderPlural("confirm.delete.bodyInside", pending.descendantCount, slots, words)
        : builderText("confirm.delete.body", slots, words),
    { what }
  );
  // The places that name it, and the box that takes them along in the same undo step; the
  // note under the box says what happens to them without it. Tests are never taken along: with
  // only tests listed there is no box, and a note says a delete leaves them as written.
  const dependents = pending.dependents && pending.dependents.lines.length > 0 ? pending.dependents : undefined;
  const dependentsBlock = dependents
    ? `<p class="db-confirm-dependents-head" id="db-confirm-dependents-head">${esc(dependents.heading)}</p>
      <ul class="db-confirm-dependents" data-confirm-dependents aria-labelledby="db-confirm-dependents-head">${dependents.lines
        .map((line) => `<li>${esc(line)}</li>`)
        .join("")}</ul>
${
  dependents.clears === false
    ? ""
    : `<label class="db-confirm-also"><input type="checkbox" data-confirm-also-remove aria-describedby="db-confirm-keep" />${esc(
        builderText("confirm.delete.alsoRemove", undefined, words)
      )}</label>
      <p class="db-confirm-keep" id="db-confirm-keep">${esc(builderText("confirm.delete.dependents.keep", undefined, words))}</p>`
}${
        dependents.tests
          ? `<p class="db-confirm-keep" data-confirm-tests>${esc(builderText(dependents.clears === false ? "confirm.delete.dependents.testsOnly" : "confirm.delete.dependents.testsKept", undefined, words))}</p>`
          : ""
      }`
    : "";
  // Focus lands on Cancel: the destructive answer to a question a stray click raised should
  // take a deliberate move, not the Enter the author was already pressing.
  return `<dialog class="db-confirm" role="alertdialog" aria-label="${esc(builderText("confirm.delete.label", undefined, words))}" data-prompt data-delete-prompt>
      <h4>${esc(builderText("confirm.delete.title", undefined, words))}</h4>
      <p>${body}</p>${dependentsBlock}
      <div class="db-confirm-actions">
        <button type="button" class="btn" data-confirm-cancel autofocus>${esc(builderText("common.cancel", undefined, words))}</button>
        <button type="button" class="btn danger" data-confirm-delete="${esc(pending.componentId)}">${esc(builderText("common.delete", undefined, words))}</button>
      </div>
    </dialog>`;
}

/** What the question Escape asks before it discards a draft names: see {@link discardChangesPromptHtml}. */
export interface DiscardChangesPromptView {
  componentId: string;
  /** The component's display label, so the author can tell which edits these are. */
  label: string;
  /** The form root's draft (the Form panel, Header & footer): named as the form's settings, not by its id. */
  isRoot?: boolean;
}

/**
 * The question Escape puts when a panel's draft holds changes not yet applied: Keep editing
 * (`data-discard-keep`) or Discard (`data-discard-confirm`). Escape is an easy key to press on
 * the way to somewhere else, so it never throws typed work away by itself; a panel's own
 * Discard button, a worded press, does not ask. The same modal `<dialog>` as the delete
 * confirmation (see `CONFIRM_STYLES`). No Apply here: Enter in the box already applies. Returns
 * `""` when nothing is asked.
 */
export function discardChangesPromptHtml(
  view: DiscardChangesPromptView | undefined,
  words?: BuilderTextOptions
): string {
  if (!view) {
    return "";
  }
  const body = view.isRoot
    ? esc(builderText("confirm.discard.bodyForm", undefined, words))
    : htmlWith((slots) => builderText("confirm.discard.body", slots, words), {
        what: htmlWith((slots) => builderText("confirm.unsaved.what", slots, words), {
          label: esc(view.label),
          id: `<code>${esc(view.componentId)}</code>`
        })
      });
  // Focus lands on Keep editing: the answer that loses nothing, for an Escape pressed in passing.
  return `<dialog class="db-confirm" role="alertdialog" aria-label="${esc(builderText("confirm.discard.title", undefined, words))}" data-prompt data-discard-prompt>
      <h4>${esc(builderText("confirm.discard.title", undefined, words))}</h4>
      <p>${body}</p>
      <div class="db-confirm-actions">
        <button type="button" class="btn" data-discard-keep autofocus>${esc(builderText("confirm.unsaved.keep", undefined, words))}</button>
        <button type="button" class="btn danger" data-discard-confirm>${esc(builderText("common.discard", undefined, words))}</button>
      </div>
    </dialog>`;
}

export interface UnsavedChangesPromptView {
  componentId: string;
  /** The component's display label, so the author can tell which edits these are. */
  label: string;
  /** What the author was doing (the controller's `HeldActionKind`); the wording follows it. */
  action: "select" | "add" | "drop" | "leave" | "replace" | "remove" | "panel";
  /** The form root's draft (the Form panel, Header & footer): named as the form's settings, not by its id. */
  isRoot?: boolean;
  /** Save is refused while the draft has a problem (an unusable id, class or data key), and the prompt says so. */
  blocked: boolean;
  /** What is wrong, in words, when {@link blocked}: the prompt lists it, and Keep editing leads there. */
  problems?: readonly string[];
}

/** How the prompt names what the author was about to do, per `UnsavedChangesPromptView.action`. */
function heldActionPhrase(action: UnsavedChangesPromptView["action"], words?: BuilderTextOptions): string {
  return builderText(`confirm.unsaved.action.${action}`, undefined, words);
}

/**
 * The prompt the properties panel puts up when the author leaves a component whose edits
 * are still a draft — a click on another component, on the canvas background, on the
 * palette, a drop, or the host taking them off the builder page (`requestLeave`). The canvas
 * previews a draft as though it were saved, so without this the click away is the moment the
 * edit quietly stops being real while the author believes it landed. The same modal
 * `<dialog>` as the delete confirmation (see `CONFIRM_STYLES`). Returns `""` when nothing is
 * pending.
 */
export function unsavedChangesPromptHtml(
  prompt: UnsavedChangesPromptView | undefined,
  words?: BuilderTextOptions
): string {
  if (!prompt) {
    return "";
  }
  const problems = prompt.problems ?? [];
  let note = "";
  if (prompt.blocked && problems.length > 0) {
    note = `<p class="db-confirm-note">${esc(builderPlural("confirm.unsaved.blocked", problems.length, undefined, words))}</p>
        <ul class="db-confirm-problems">${problems.map((problem) => `<li>${esc(problem)}</li>`).join("")}</ul>`;
  } else if (prompt.blocked) {
    note = `<p class="db-confirm-note">${esc(builderText("confirm.unsaved.blockedPanel", undefined, words))}</p>`;
  }
  const action = heldActionPhrase(prompt.action, words);
  const bodyText = prompt.isRoot
    ? esc(builderText("confirm.unsaved.bodyForm", { action }, words))
    : htmlWith((slots) => builderText("confirm.unsaved.body", { ...slots, action }, words), {
        what: htmlWith((slots) => builderText("confirm.unsaved.what", slots, words), {
          label: esc(prompt.label),
          id: `<code>${esc(prompt.componentId)}</code>`
        })
      });
  // Focus lands on Apply — what the author believed had already happened. A refused Apply is
  // not focusable, so focus falls to the first usable button, Keep editing.
  return `<dialog class="db-confirm" role="alertdialog" aria-label="${esc(builderText("confirm.unsaved.label", undefined, words))}" data-prompt data-unsaved-prompt>
      <h4>${esc(builderText("confirm.unsaved.label", undefined, words))}</h4>
      <p>${bodyText}</p>
      ${note}
      <div class="db-confirm-actions">
        <button type="button" class="btn" data-unsaved-stay>${esc(builderText("confirm.unsaved.keep", undefined, words))}</button>
        <button type="button" class="btn danger" data-unsaved-discard>${esc(builderText("common.discard", undefined, words))}</button>
        <button type="button" class="btn primary" data-unsaved-save autofocus${prompt.blocked ? " disabled" : ""}>${esc(builderText("common.apply", undefined, words))}</button>
      </div>
    </dialog>`;
}

/**
 * Which of the unsaved-changes prompt's buttons ({@link unsavedChangesPromptHtml}) a click
 * landed on, if any: on the button or inside it. `undefined` for any other target, including one
 * that is not an element.
 */
export function unsavedAnswerOf(target: EventTarget | null): UnsavedChangesDecision | undefined {
  // Read by shape, not `instanceof Element`: the target may come from another window's DOM.
  const closest = (target as Partial<Element> | null)?.closest;
  const button = typeof closest === "function" ? closest.call(target, UNSAVED_ANSWER_BUTTONS) : null;
  if (!button) {
    return undefined;
  }
  if (button.hasAttribute("data-unsaved-save")) {
    return "save";
  }
  return button.hasAttribute("data-unsaved-discard") ? "discard" : "stay";
}

/** The prompt's three answers, as the markup marks their buttons. */
const UNSAVED_ANSWER_BUTTONS = "[data-unsaved-stay], [data-unsaved-discard], [data-unsaved-save]";

// --- options editor -------------------------------------------------------

/** One inline option (or validation message) as the editor works on it: the key and its default-language text (translations are the Languages workspace's). */
export interface OptionsEditorRow {
  value: string;
  label: string;
  /**
   * Options only: the line of help under the option (`InlineOption.description`), in the
   * default language. Edited in the Description column the dialog shows once "Descriptions"
   * is on; absent or blank means the option has none.
   */
  description?: string | undefined;
  /** Messages only: what the code means, read-only beside it (an engine or host description). */
  meaning?: string | undefined;
  /**
   * Messages only: a code this component's own constraints can raise. Listed whether or not
   * it has a message — a blank row keeps the page's or engine's wording — so the author sees
   * everything the field can say in one place. It cannot be removed, only cleared.
   */
  seeded?: boolean | undefined;
  /**
   * Messages only: the page's own wording for the code, in the default language — what a blank
   * row shows on the form. Drawn as the cell's placeholder, and copied in by "Use default" so
   * the author can start from it rather than from nothing.
   */
  fallback?: { default: string } | undefined;
}

/** Whether a row carries any text at all. */
export function optionsRowHasText(row: OptionsEditorRow): boolean {
  return row.label.trim().length > 0;
}

/** The dialog's window geometry once the author has moved or resized it. */
export interface OptionsEditorFrame {
  left: number;
  top: number;
  width: number;
  height: number;
}

/**
 * What the keyed-text dialog edits. `options` is a field's inline choices (key → label);
 * `messages` is a component's validation text per error code (code → message).
 * Same table, same handlers, same `data-options-*` protocol — only the words change.
 */
export type OptionsEditorKind = "options" | "messages";

export interface OptionsEditorView {
  /** Which list this is; absent means inline options, the dialog's first job. */
  kind?: OptionsEditorKind | undefined;
  /** The property the list is written to (`options`, `messages`); the dialog's identity across repaints. */
  path: string;
  /** Names the component the rows belong to. */
  title: string;
  rows: OptionsEditorRow[];
  /** The add-row inputs as typed so far. */
  newValue: string;
  newLabel: string;
  error: string | undefined;
  /** The data source the component names, if any — it takes precedence over the inline list. */
  sourceId: string | undefined;
  /**
   * Options only: whether the Description columns are shown. Off until an option carries a
   * description or the author presses "Descriptions", so the common list of plain choices
   * is not widened by columns nobody fills.
   */
  showDescriptions?: boolean | undefined;
  /**
   * Keys worth offering for the add row, in titled groups drawn as chips under the table —
   * for the messages editor, the validation codes this form or field raises, then the rest
   *. A click puts the key in the add row's key box. A collapsed group sits
   * behind a "more" disclosure so the ones that matter here stay in front.
   */
  suggestions?: OptionsEditorSuggestionGroup[] | undefined;
  maximized: boolean;
  frame?: OptionsEditorFrame | undefined;
  /** The builder's words (locale and catalog); English when absent. */
  words?: BuilderTextOptions | undefined;
}

// --- chrome parts editor -----------------------------------------------

/** The property the parts are written to (`chrome.header`, `chrome.footer`). */
/** The part types as the editor names them, in the order its add-part picker offers them. */
export const CHROME_PART_TYPE_LABELS: ReadonlyArray<{ value: FormChromePartType; label: string }> = [
  { value: "form-title", label: "Form title" },
  { value: "form-description", label: "Form description" },
  { value: "heading", label: "Heading" },
  { value: "text", label: "Text" },
  { value: "html", label: "HTML" },
  { value: "image", label: "Image" },
  { value: "language-switcher", label: "Language switcher" },
  { value: "group", label: "Group (parts side by side)" }
];

export function chromePartLabel(part: FormChromePart, words?: BuilderTextOptions): string {
  if (part.type === "group") {
    return builderText("chromeSummary.group", undefined, words);
  }
  const named = CHROME_PART_TYPE_LABELS.find((entry) => entry.value === part.type);
  return named ? builderText(`chrome.partType.${named.value}`, undefined, words) : part.type;
}

/**
 * The next free id of the `part_1` style among `taken`: a part's translations are
 * keyed by its id, which is unique across the header and the footer, so the builder names a part
 * it creates and never reuses a number a deleted part held while another carries it.
 */
export function nextChromePartId(taken: Iterable<string>): string {
  const used = new Set(taken);
  let n = 1;
  while (used.has(`part_${n}`)) {
    n += 1;
  }
  return `part_${n}`;
}

/** Every part id in `parts`, groups walked. */
export function chromePartIds(parts: readonly FormChromePart[]): string[] {
  return parts.flatMap((part) => (part.type === "group" ? [part.id, ...chromePartIds(part.parts)] : [part.id]));
}

/**
 * A fresh part of `type`, with nothing in it yet, for the editor's Add. `taken` holds the ids
 * already in the header and footer, so the new part's id (`part_1` style) is unique across both.
 */
export function createChromePart(type: FormChromePartType, taken: Iterable<string> = []): FormChromePart {
  const id = nextChromePartId(taken);
  switch (type) {
    case "image":
      return { id, type, src: "" };
    case "heading":
    case "text":
      return { id, type, text: "" };
    case "html":
      return { id, type, html: "" };
    case "group":
      return { id, type, parts: [] };
    case "form-title":
    case "form-description":
    case "language-switcher":
      return { id, type };
    default:
      return { id, type: "text", text: "" };
  }
}

/**
 * A row key names a part by its indices: `"0"` the first top-level part, `"0.2"` the third
 * part of the first group. The list holding the keyed part, and its index in that list.
 */
export function chromeListAt(
  parts: FormChromePart[],
  key: string
): { list: FormChromePart[]; index: number } | undefined {
  const indices = key.split(".").map((segment) => Number(segment));
  if (indices.length === 0 || indices.some((index) => !Number.isInteger(index) || index < 0)) {
    return undefined;
  }
  let list = parts;
  for (let depth = 0; depth < indices.length - 1; depth += 1) {
    const holder = list[indices[depth]!];
    if (!holder || holder.type !== "group") {
      return undefined;
    }
    list = holder.parts;
  }
  const index = indices[indices.length - 1]!;
  return index < list.length ? { list, index } : undefined;
}

export function chromePartAt(parts: FormChromePart[], key: string): FormChromePart | undefined {
  const at = chromeListAt(parts, key);
  return at ? at.list[at.index] : undefined;
}

/** The configuration path of a row key's part: `"0.2"` under `chrome.header` is `chrome.header.0.parts.2`. */
export function chromePartPath(fieldPath: string, key: string): string {
  return `${fieldPath}.${key.split(".").join(".parts.")}`;
}

/**
 * The header or footer row of the form root's inspector: what is in the region,
 * and the button that opens the Header & footer panel on it, where the parts
 * themselves are edited. The click is the shell's to route (`builder-open-panel`).
 */
export function chromeFieldHtml(field: InspectorField, words?: BuilderTextOptions): string {
  const parts = field.chromeEditor?.parts ?? [];
  const region = field.chromeEditor?.region ?? (field.propertyPath.endsWith("footer") ? "footer" : "header");
  const label = (part: FormChromePart): string => chromePartLabel(part, words);
  const names = parts.map((part) =>
    part.type === "group"
      ? builderText(
          "chromeSummary.groupOf",
          {
            parts:
              part.parts.map(label).join(builderText("common.sep", undefined, words)) ||
              builderText("chromeSummary.empty", undefined, words)
          },
          words
        )
      : label(part)
  );
  const summary =
    names.length === 0
      ? builderText("chromeSummary.none", undefined, words)
      : names.join(builderText("common.sep", undefined, words));
  return `<div class="property-row options-row"><strong>${esc(field.label)}</strong>
    <span class="options-summary"><span data-chrome-count>${esc(summary)}</span>
      <button type="button" class="btn" data-chrome-open="${region}" title="${esc(builderText("chromeSummary.open", undefined, words))}">${esc(builderText("chromeSummary.edit", { label: field.label.toLowerCase() }, words))}</button></span></div>${
        field.description ? `<p class="options-note">${esc(field.description)}</p>` : ""
      }`;
}

export interface OptionsEditorSuggestion {
  value: string;
  /** What the key means, shown on hover with the details a message may quote. */
  label: string;
  /** The `{parameter}` names a message for the key may use; shown on hover. */
  parameters?: readonly string[] | undefined;
}

export interface OptionsEditorSuggestionGroup {
  title: string;
  suggestions: OptionsEditorSuggestion[];
  /** What the group says when it has nothing to offer; absent, an empty group is not drawn. */
  emptyText?: string | undefined;
  collapsed?: boolean | undefined;
}

/** The words the dialog uses for one {@link OptionsEditorKind}. */
interface OptionsEditorCaptions {
  /** What one row is, for the row's accessible names ("option", "message"). */
  noun: string;
  keyHeader: string;
  textHeader: string;
  hint: string;
  emptyText: string;
  newKeyPlaceholder: string;
  newTextPlaceholder: string;
  addLabel: string;
  exportTitle: string;
  importTitle: string;
  closeLabel: string;
  /** Whether the rows' order means anything — for options it does, for a code map it does not. */
  reorder: boolean;
}

function optionsCaptions(kind: OptionsEditorKind, words: BuilderTextOptions | undefined): OptionsEditorCaptions {
  const t = (
    part:
      | "noun"
      | "keyHeader"
      | "textHeader"
      | "hint"
      | "empty"
      | "newKeyPlaceholder"
      | "newTextPlaceholder"
      | "addLabel"
      | "exportTitle"
      | "importTitle"
      | "close"
  ): string => builderText(`optionsEditor.${kind}.${part}`, undefined, words);
  return {
    noun: t("noun"),
    keyHeader: t("keyHeader"),
    textHeader: t("textHeader"),
    hint: t("hint"),
    emptyText: t("empty"),
    newKeyPlaceholder: t("newKeyPlaceholder"),
    newTextPlaceholder: t("newTextPlaceholder"),
    addLabel: t("addLabel"),
    exportTitle: t("exportTitle"),
    importTitle: t("importTitle"),
    closeLabel: t("close"),
    reorder: kind === "options"
  };
}

/**
 * The suggestion chips under the table: one button per key, disabled once a row carries it,
 * its meaning and the details it may quote on hover. A collapsed group is a `<details>`
 * whose summary counts what it holds.
 */
function suggestionGroupsHtml(view: OptionsEditorView): string {
  const groups = view.suggestions ?? [];
  if (groups.length === 0) {
    return "";
  }
  const present = new Set(view.rows.map((row) => row.value.trim()));
  const chip = (entry: OptionsEditorSuggestion): string => {
    const details = entry.parameters?.length
      ? builderText(
          "optionsEditor.chip.details",
          { names: entry.parameters.map((name) => `{${name}}`).join(builderText("common.sep", undefined, view.words)) },
          view.words
        )
      : "";
    const taken = present.has(entry.value);
    // A host's label may already end its sentence; one full stop either way.
    const meaning = entry.label.trim().replace(/[.。]+$/, "");
    const state = builderText(taken ? "optionsEditor.chip.taken" : "optionsEditor.chip.free", undefined, view.words);
    const title = [`${meaning}.`, details, state].filter((part) => part !== "").join(" ");
    return `<button type="button" class="db-options-chip" data-options-suggest="${esc(entry.value)}" title="${esc(title)}"${
      taken ? " disabled" : ""
    }>${esc(entry.value)}</button>`;
  };
  const body = (group: OptionsEditorSuggestionGroup): string => {
    if (group.suggestions.length > 0) {
      return group.suggestions.map(chip).join("");
    }
    if (group.emptyText) {
      return `<span class="db-options-suggest__none">${esc(group.emptyText)}</span>`;
    }
    return "";
  };
  const html = groups
    .filter((group) => group.suggestions.length > 0 || group.emptyText)
    .map((group) =>
      group.collapsed
        ? `<details class="db-options-suggest__more"><summary>${esc(group.title)} (${group.suggestions.length})</summary><div class="db-options-suggest__group">${body(group)}</div></details>`
        : `<div class="db-options-suggest__group"><span class="db-options-suggest__title">${esc(group.title)}</span>${body(group)}</div>`
    )
    .join("");
  return html ? `<div class="db-options-suggest" data-options-suggestions>${html}</div>` : "";
}

function optionsEditorRowHtml(
  row: OptionsEditorRow,
  index: number,
  view: OptionsEditorView,
  captions: OptionsEditorCaptions
): string {
  const noun = captions.noun;
  const words = view.words;
  const messages = (view.kind ?? "options") === "messages";
  const ofRow = (part: string): string => builderText("optionsEditor.partOf", { part, noun, n: index + 1 }, words);
  // A message row is named by its code ("required message"), never "Message of message 1": the
  // code is what the author recognises, and the noun repeating itself read as a stutter.
  const rowName = messages && row.value.trim() !== "" ? row.value.trim() : undefined;
  const textLabel = (): string =>
    rowName === undefined
      ? ofRow(captions.textHeader)
      : builderText("optionsEditor.messageOf", { code: rowName, part: captions.textHeader.toLowerCase() }, words);
  const cell = (part: "value" | "label" | "description", ariaLabel: string, value: string, placeholder = ""): string =>
    `<td><input type="text" data-option-row="${index}" data-option-part="${part}" aria-label="${esc(ariaLabel)}" value="${esc(value)}"${
      placeholder ? ` placeholder="${esc(placeholder)}"` : ""
    } /></td>`;
  // The help under the option — only once asked for.
  const descriptionCells =
    !messages && view.showDescriptions
      ? cell(
          "description",
          builderText("optionsEditor.descriptionOf", { noun, n: index + 1 }, words),
          row.description ?? ""
        )
      : "";
  // A blank option label shows its key on the form, so the key is the placeholder; a blank
  // message shows the page's wording (when the page words the code), which the code is not.
  const fallback = messages ? row.fallback : undefined;
  const textPlaceholder = messages ? (fallback?.default ?? "") : row.value;
  const last = view.rows.length - 1;
  const reorder = captions.reorder
    ? `<button type="button" class="btn" data-options-move="${index}:-1" aria-label="${esc(builderText("optionsEditor.moveUpLabel", { noun, n: index + 1 }, words))}" title="${esc(builderText("common.moveUp", undefined, words))}"${index === 0 ? " disabled" : ""}>↑</button>
        <button type="button" class="btn" data-options-move="${index}:1" aria-label="${esc(builderText("optionsEditor.moveDownLabel", { noun, n: index + 1 }, words))}" title="${esc(builderText("common.moveDown", undefined, words))}"${index === last ? " disabled" : ""}>↓</button>
        `
    : "";
  const seeded = messages && row.seeded === true;
  // A code the component's checks raise is the row's identity, not something to retype; a
  // code the author added stays editable. Both name what they mean beside the code.
  const keyCell = seeded
    ? `<th scope="row" data-option-row="${index}" data-option-part="value"><code>${esc(row.value)}</code></th>`
    : cell("value", ofRow(captions.keyHeader), row.value);
  const meaningCell = messages
    ? `<td class="db-options-meaning" title="${esc(row.meaning ?? "")}">${row.meaning ? esc(row.meaning) : '<span class="db-translations-none">—</span>'}</td>`
    : "";
  // A blank row with a page wording can start from it; a worded seeded row is cleared, never
  // removed, since the check still raises the code.
  const useDefault =
    fallback && !optionsRowHasText(row)
      ? `<button type="button" class="btn" data-options-default="${index}" aria-label="${esc(builderText("optionsEditor.useDefaultLabel", { noun, n: index + 1 }, words))}" title="${esc(builderText("optionsEditor.useDefaultTitle", undefined, words))}">${esc(builderText("optionsEditor.useDefault", undefined, words))}</button>`
      : "";
  let action: string;
  if (!seeded) {
    action = `${useDefault}<button type="button" class="btn" data-options-remove="${index}" aria-label="${esc(builderText("optionsEditor.removeLabel", { noun, n: index + 1 }, words))}">${esc(builderText("common.remove", undefined, words))}</button>`;
  } else if (optionsRowHasText(row)) {
    action = `<button type="button" class="btn" data-options-clear="${index}" aria-label="${esc(builderText("optionsEditor.clearLabel", { noun, n: index + 1 }, words))}" title="${esc(builderText("optionsEditor.clearTitle", undefined, words))}">${esc(builderText("common.clear", undefined, words))}</button>`;
  } else {
    action = useDefault;
  }
  return `<tr data-options-row="${index}"${messages ? ` data-option-code="${esc(row.value)}"` : ""}>
      ${keyCell}${meaningCell}
      ${cell("label", textLabel(), row.label, textPlaceholder)}
      ${descriptionCells}
      <td class="db-options-actions">
        ${reorder}${action}
      </td>
    </tr>`;
}

/**
 * The keyed-text editor: a `<dialog>` the properties panel shows modally (see
 * `CONFIRM_STYLES` for why a dialog), holding one row per entry — its key and its default
 * text — with add, remove and (for options) reorder,
 * and Export / Import of the same JSON the schema carries. It edits a field's inline options
 * (key → label) and a component's validation messages (code → message) alike; see
 * {@link OptionsEditorKind}. Nothing changes until Apply; Apply then writes every value
 * straight to the form as one undo step (through `controller.setProperties`), so the panel's
 * own Save has nothing left to write for it.
 *
 * The panel owns the working copy ({@link OptionsEditorView}) and repaints the whole dialog
 * on each structural change; typing in a cell updates the copy without a repaint, so the
 * caret stays where it is.
 */
export function optionsEditorHtml(view: OptionsEditorView): string {
  const kind: OptionsEditorKind = view.kind ?? "options";
  const words = view.words;
  const captions = optionsCaptions(kind, words);
  const meaningHeader =
    kind === "messages" ? `<th scope="col">${esc(builderText("optionsEditor.meaning", undefined, words))}</th>` : "";
  const descriptions = kind === "options" && view.showDescriptions === true;
  const columns = 3 + (kind === "messages" ? 1 : 0) + (descriptions ? 1 : 0);
  const body =
    view.rows.length === 0
      ? `<tr><td colspan="${columns}" class="db-options-empty">${esc(captions.emptyText)}</td></tr>`
      : view.rows.map((row, index) => optionsEditorRowHtml(row, index, view, captions)).join("");
  const descriptionHeaders = descriptions
    ? `<th scope="col">${esc(builderText("optionsEditor.description", undefined, words))}</th>`
    : "";
  // A line of help under each option is the exception, so its columns come and go on demand.
  const descriptionsToggle =
    kind === "options"
      ? `<button type="button" class="btn" data-options-descriptions aria-pressed="${descriptions ? "true" : "false"}" title="${esc(builderText("optionsEditor.descriptionsTitle", undefined, words))}">${esc(builderText("optionsEditor.descriptions", undefined, words))}</button>`
      : "";
  const sourceNote = view.sourceId
    ? ` ${htmlWith((slots) => builderText("optionsEditor.source", slots, words), { source: `<code>${esc(view.sourceId)}</code>` })}`
    : "";
  return `<dialog class="db-confirm db-options-editor${view.maximized ? " maximized" : ""}" role="dialog" aria-labelledby="options-editor-title" data-options-dialog data-options-kind="${kind}" data-options-path="${esc(view.path)}">
      ${dialogHeadHtml("options-editor-title", view.title, view.maximized, captions.closeLabel, words)}
      <p class="db-options-hint">${esc(captions.hint)}${sourceNote}</p>
      <div class="db-options-tools">
        <button type="button" class="btn" data-options-export title="${esc(captions.exportTitle)}">${esc(builderText("common.export", undefined, words))}</button>
        <button type="button" class="btn" data-options-import title="${esc(captions.importTitle)}">${esc(builderText("common.import", undefined, words))}</button>
        <input type="file" accept="application/json,.json" data-options-file hidden />${descriptionsToggle}
      </div>
      <div class="db-options-scroll">
        <table class="db-options-table">
          <thead><tr><th scope="col">${esc(captions.keyHeader)}</th>${meaningHeader}<th scope="col">${esc(captions.textHeader)}</th>${descriptionHeaders}<th scope="col" aria-label="${esc(builderText("common.rowActions", undefined, words))}"></th></tr></thead>
          <tbody>${body}</tbody>
        </table>
      </div>
      ${suggestionGroupsHtml(view)}
      <div class="db-options-add">
        <input type="text" data-options-new="value" aria-label="${esc(builderText("optionsEditor.newPart", { noun: captions.noun, part: captions.keyHeader.toLowerCase() }, words))}" placeholder="${esc(captions.newKeyPlaceholder)}" value="${esc(view.newValue)}" />
        <input type="text" data-options-new="label" aria-label="${esc(builderText("optionsEditor.newPart", { noun: captions.noun, part: captions.textHeader.toLowerCase() }, words))}" placeholder="${esc(captions.newTextPlaceholder)}" value="${esc(view.newLabel)}" />
        <button type="button" class="btn" data-options-add>${esc(captions.addLabel)}</button>
      </div>
      ${view.error ? `<p role="alert" class="db-options-error">${esc(view.error)}</p>` : ""}
      <div class="db-confirm-actions">
        <button type="button" class="btn" data-options-cancel>${esc(builderText("common.cancel", undefined, words))}</button>
        <button type="button" class="btn primary" data-options-apply>${esc(builderText("common.apply", undefined, words))}</button>
      </div>
    </dialog>`;
}

/**
 * The title bar of a dialog drawn in the keyed-text dialogs' frame (dialog-frame.ts): dragged by it,
 * with Maximize (or Restore size) and Close at its end.
 */
function dialogHeadHtml(
  titleId: string,
  title: string,
  maximized: boolean,
  closeLabel: string,
  words: BuilderTextOptions | undefined
): string {
  const size = esc(builderText(maximized ? "common.restore" : "common.maximize", undefined, words));
  return `<div class="db-options-head" data-options-drag>
        <h4 id="${titleId}">${esc(title)}</h4>
        <button type="button" class="icon-btn" data-options-maximize aria-label="${size}" title="${size}">${maximized ? "⤡" : "⤢"}</button>
        <button type="button" class="icon-btn" data-options-close aria-label="${esc(closeLabel)}" title="${esc(builderText("common.close", undefined, words))}">×</button>
      </div>`;
}

// --- larger text editor -----------------------------------------------------

/** One setting's text in the larger editor ("Open larger"), as the panel keeps it while the dialog is up. */
export interface TextEditorView {
  /** The setting the text is written to; the dialog's identity across repaints. */
  path: string;
  /** The setting's label. */
  title: string;
  /** The setting's help, "" when it has none. */
  help: string;
  kind: LargerTextKind;
  /** The text as typed so far. */
  text: string;
  maximized: boolean;
  frame?: OptionsEditorFrame | undefined;
}

/**
 * The larger editor of a text too long for its box in the panel: the setting's label and help over
 * one large box, with Cancel and Done. Done writes the panel's draft, as typing in the small box
 * does, and applies nothing. Drawn in the options editor's frame, and answering to the same title
 * bar and Cancel. The box is marked with its kind, so it refuses the line breaks the small one does.
 */
export function textEditorHtml(view: TextEditorView, words?: BuilderTextOptions): string {
  const code = isCodeText(view.path, view.kind);
  return `<dialog class="db-confirm db-options-editor db-text-editor${view.maximized ? " maximized" : ""}" role="dialog" aria-labelledby="text-editor-title" data-options-dialog data-text-editor="${esc(view.path)}">
      ${dialogHeadHtml("text-editor-title", view.title, view.maximized, builderText("common.close", undefined, words), words)}
      ${view.help ? `<p class="db-options-hint" id="text-editor-help">${esc(view.help)}</p>` : ""}
      <textarea data-text-editor-box data-text-kind="${view.kind}" aria-labelledby="text-editor-title"${view.help ? ' aria-describedby="text-editor-help"' : ""}${
        code ? ' class="is-code" spellcheck="false" autocapitalize="off" autocomplete="off"' : ""
      }>\n${esc(view.text)}</textarea>
      <div class="db-confirm-actions">
        <button type="button" class="btn" data-options-cancel>${esc(builderText("common.cancel", undefined, words))}</button>
        <button type="button" class="btn primary" data-text-editor-done>${esc(builderText("textEditor.done", undefined, words))}</button>
      </div>
    </dialog>`;
}

// --- toolbar ---------------------------------------------------------------

/** The size every palette glyph is drawn at, in CSS px. */
const PALETTE_ICON_SIZE = 15;

/**
 * Palette glyphs — one {@link DatumIconName} per kind of component, drawn through the active
 * icon set so they inherit the panel's colour and scale with the type size. Keys
 * are matched against the component type, then a few common aliases, so a host that registers
 * `email` or `datagrid` gets a fitting icon without declaring one; anything unrecognized falls
 * back to the generic `component` glyph rather than a bare `+`.
 *
 * Every glyph here is chosen in this file, from the engine's own vocabulary — a host-supplied
 * `icon` is escaped as text instead (see {@link BuilderComponentType.icon}), so nothing a
 * *form* or a component catalogue says can inject markup. The icon set itself is the page's,
 * trusted like a theme's CSS.
 */
const PALETTE_GLYPHS: Record<string, DatumIconName> = {
  // Text-ish inputs.
  text: "field-text",
  textarea: "field-textarea",
  email: "field-email",
  password: "field-password",
  phone: "field-phone",
  tel: "field-phone",
  url: "field-url",
  number: "field-number",
  currency: "field-currency",
  slider: "field-slider",
  rating: "field-rating",
  checkbox: "field-checkbox",
  checkboxes: "field-checkboxes",
  toggle: "field-toggle",
  radio: "field-radio",
  select: "field-select",
  multiselect: "field-checkboxes",
  date: "field-date",
  time: "field-time",
  datetime: "field-datetime",
  file: "field-file",
  signature: "field-signature",
  button: "action-button",
  // Containers.
  form: "container-form",
  fieldset: "container-fieldset",
  section: "container-section",
  group: "container-section",
  panel: "container-section",
  container: "container-box",
  tabs: "container-tabs",
  grid: "container-grid",
  row: "container-row",
  // A row of buttons; matched whole, before its tail `group` names a section.
  buttongroup: "container-row",
  column: "container-column",
  table: "container-table",
  datagrid: "container-table",
  repeater: "container-repeater",
  collection: "container-repeater",
  step: "container-step",
  steps: "container-step",
  wizard: "container-step",
  // Static content.
  heading: "content-heading",
  paragraph: "content-paragraph",
  html: "content-html",
  divider: "content-divider",
  image: "content-image",
  // Page furniture and messaging — reached mostly through the vendor-prefix fallback in
  // {@link paletteIconHtml} (`gcds-notice` → `notice`), so any component library's types
  // land on a fitting glyph without the engine naming that library.
  header: "content-header",
  banner: "content-header",
  footer: "content-footer",
  link: "content-link",
  card: "content-card",
  details: "content-details",
  disclosure: "content-details",
  notice: "content-notice",
  alert: "content-alert",
  icon: "content-icon",
  errormessage: "content-alert",
  // One glyph for both, like the panels they name: `summary` is the error summary's short
  // alias, and the two must render identically (the palette test pins this).
  errorsummary: "content-error-summary",
  summary: "content-error-summary"
};

/**
 * The icon-vocabulary name the palette draws for a component type: the full normalized name
 * first, then with leading segments dropped, so a vendor-prefixed type (`gcds-link`,
 * `acme-rating`) lands on the glyph its tail names rather than on the generic one.
 */
export function paletteGlyphName(type: string): DatumIconName {
  const segments = type
    .toLowerCase()
    .split(/[\s_-]+/)
    .filter(Boolean);
  for (let start = 0; start < segments.length; start++) {
    const match = PALETTE_GLYPHS[segments.slice(start).join("")];
    if (match) {
      return match;
    }
  }
  return "component";
}

/** The palette glyph for a component type: host override, built-in match, or the fallback. */
export function paletteIconHtml(
  entry: { type: string; icon?: string | undefined },
  icons: IconSet = defaultIconSet()
): string {
  if (entry.icon) {
    return `<span class="palette-icon palette-icon--text" aria-hidden="true">${esc(entry.icon)}</span>`;
  }
  const name = paletteGlyphName(entry.type);
  // The page's set first; for a name it leaves out, the builder's own drawing of that kind of
  // component, and only then the built-in set's one drawing per palette kind.
  const own =
    icons === BUILTIN_ICONS ? undefined : icons.icon(name, { size: PALETTE_ICON_SIZE, className: "palette-icon" });
  if (own !== undefined) {
    return own;
  }
  const body = (PALETTE_GLYPH_BODIES as Partial<Record<DatumIconName, string>>)[name];
  if (body !== undefined) {
    return svgIconMarkup(
      { viewBox: PALETTE_GLYPH_VIEWBOX, body },
      { size: PALETTE_ICON_SIZE, className: `palette-icon ${ICON_FALLBACK_CLASS}` },
      BUILTIN_ICON_ATTRS
    );
  }
  return renderIcon(icons, name, { size: PALETTE_ICON_SIZE, className: "palette-icon" });
}

/** What the palette needs to know about one offerable type. */
export interface PaletteEntry {
  type: string;
  label: string;
  icon?: string | undefined;
  /** Explicit palette group. Omitted, the palette infers one from the type name. */
  group?: string | undefined;
}

export function paletteHtml(
  componentTypes: PaletteEntry[],
  icons: IconSet = defaultIconSet(),
  words?: BuilderTextOptions
): string {
  return componentTypes
    .map(
      (entry) => `
      <button type="button" class="palette-item" data-add-type="${esc(entry.type)}"
        data-palette-type="${esc(entry.type)}" draggable="true"
        title="${esc(builderText("toolbar.addTitle", undefined, words))}">${paletteIconHtml(entry, icons)}<span class="palette-label">${esc(
          entry.label
        )}</span></button>`
    )
    .join("\n");
}

/**
 * The natural palette groups, in display order, and which type names fall into each. Matched
 * on the same normalized key as {@link PALETTE_ICONS}, so `date-time` and `datetime` land
 * together. A type in none of them — a host's custom component with no declared `group` —
 * goes to {@link OTHER_PALETTE_GROUP}, and a host wanting better files it under its own named
 * group instead ({@link PaletteEntry.group}).
 */
const PALETTE_GROUPS: ReadonlyArray<{ label: string; types: ReadonlySet<string> }> = [
  {
    label: "Fields",
    types: new Set([
      "text",
      "textarea",
      "email",
      "password",
      "phone",
      "tel",
      "url",
      "number",
      "currency",
      "date",
      "time",
      "datetime",
      "slider",
      "file",
      "signature"
    ])
  },
  {
    // A rating is a pick from a fixed set of marks, not something typed — it belongs with
    // the other pick-one controls rather than the text-and-number fields.
    label: "Choices",
    types: new Set(["checkbox", "checkboxes", "toggle", "radio", "select", "multiselect", "rating"])
  },
  {
    label: "Layout",
    types: new Set([
      "form",
      "fieldset",
      "section",
      "group",
      "panel",
      "container",
      "tabs",
      "grid",
      // `datagrid` is the data grid's type key, `dataGrid`, as the lookup normalizes it.
      "column",
      "datagrid",
      "repeater",
      "collection",
      "steps",
      "step",
      "wizard",
      "buttongroup"
    ])
  },
  { label: "Content", types: new Set(["heading", "paragraph", "html", "divider", "image"]) },
  { label: "Actions", types: new Set(["button"]) }
];

const OTHER_PALETTE_GROUP = "Other";

/** A built-in group's label in the builder's words; a host's own group name is shown as declared. */
function paletteGroupDisplay(label: string, words: BuilderTextOptions | undefined): string {
  switch (label) {
    case "Fields":
      return builderText("paletteGroup.fields", undefined, words);
    case "Choices":
      return builderText("paletteGroup.choices", undefined, words);
    case "Layout":
      return builderText("paletteGroup.layout", undefined, words);
    case "Content":
      return builderText("paletteGroup.content", undefined, words);
    case "Actions":
      return builderText("paletteGroup.actions", undefined, words);
    case "Other":
      return builderText("paletteGroup.other", undefined, words);
    default:
      return label;
  }
}

/** The group label for one palette entry: declared group first, else inferred from the type. */
export function paletteGroupForEntry(entry: Pick<PaletteEntry, "type" | "group">): string {
  const declared = entry.group?.trim();
  if (declared) {
    return declared;
  }
  const key = entry.type.toLowerCase().replace(/[\s_-]/g, "");
  return PALETTE_GROUPS.find((group) => group.types.has(key))?.label ?? OTHER_PALETTE_GROUP;
}

/**
 * Palette entries gathered under their group labels: built-in groups in their canonical
 * order, then host-declared groups in first-appearance order, with "Other" always last —
 * a catch-all reads as an afterthought anywhere else. Within a group, host order is kept.
 */
export function groupPaletteEntries(componentTypes: PaletteEntry[]): Array<{ label: string; entries: PaletteEntry[] }> {
  const byLabel = new Map<string, PaletteEntry[]>();
  for (const entry of componentTypes) {
    const label = paletteGroupForEntry(entry);
    const bucket = byLabel.get(label);
    if (bucket) {
      bucket.push(entry);
    } else {
      byLabel.set(label, [entry]);
    }
  }
  const ordered: Array<{ label: string; entries: PaletteEntry[] }> = [];
  for (const group of PALETTE_GROUPS) {
    const entries = byLabel.get(group.label);
    if (entries) {
      ordered.push({ label: group.label, entries });
      byLabel.delete(group.label);
    }
  }
  const other = byLabel.get(OTHER_PALETTE_GROUP);
  byLabel.delete(OTHER_PALETTE_GROUP);
  for (const [label, entries] of byLabel) {
    ordered.push({ label, entries });
  }
  if (other) {
    ordered.push({ label: OTHER_PALETTE_GROUP, entries: other });
  }
  return ordered;
}

/**
 * The palette as collapsible groups. With everything in a single group the headings would
 * only restate the panel, so the flat list renders instead. `collapsedGroups` carries which
 * headings the author closed across the panel's re-renders (the toolbar repaints on every
 * controller change); groups it does not name default open, so finding a component never
 * starts behind a closed door.
 */
export function paletteGroupsHtml(
  componentTypes: PaletteEntry[],
  collapsedGroups: ReadonlySet<string> = new Set<string>(),
  icons: IconSet = defaultIconSet(),
  words?: BuilderTextOptions
): string {
  const groups = groupPaletteEntries(componentTypes);
  if (groups.length <= 1) {
    return paletteHtml(componentTypes, icons, words);
  }
  return groups
    .map(
      (group) => `<details class="palette-group" data-palette-group="${esc(group.label)}"${
        collapsedGroups.has(group.label) ? "" : " open"
      }>
      <summary>${esc(paletteGroupDisplay(group.label, words))}<span class="palette-count">${group.entries.length}</span></summary>
      <div class="palette-group-body">${paletteHtml(group.entries, icons, words)}</div>
    </details>`
    )
    .join("\n");
}
