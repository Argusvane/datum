/**
 * The properties panel around the rows: the component tree (which the outline panel draws
 * too), the tabs and sections, the JSON view, the style options, and the Save and Cancel
 * footer.
 */
import type {
  InspectorChoice,
  InspectorField,
  InspectorModel,
  InspectorSection
} from "../../property-editor/inspector-model.js";
import {
  builderPlural,
  builderText,
  formatListText,
  type BuilderTextKey,
  type BuilderTextOptions
} from "../../logic/builder-texts.js";
import { PANEL_LOOK_CLASSES, PANEL_LOOK_GROUP } from "../../../render/live/look-classes.js";
import { walkTreeView, type NestedTreeNodeView } from "../../tree-editor/nested-tree-view.js";
import type { ComponentNode } from "../../../core/schema/types.js";
import type { BuilderIdRow, FormIdentity } from "../../controller/builder-controller.js";
import { DATA_KEY_PROPERTY } from "../../../core/tree/data-scope.js";
import type {
  InspectorEntry,
  InspectorEntryTab,
  InspectorSectionSummary
} from "../../property-editor/inspector-index-model.js";
import { formulaErrorsRowHtml, type FormulaSettingsView } from "../panels/formula-settings.js";
import { assistantsRowHtml, type AssistantsSettingsView } from "../panels/assistants-settings.js";
import { esc, formSectionHtml } from "./markup.js";
import { growingTextHtml } from "./growing-text.js";
import {
  propertyDomId,
  identityHelpHtml,
  idHelpText,
  savedAsHelpText,
  problemDomId,
  fieldErrorHtml,
  type InspectorNoteView,
  fieldNotesHtml,
  summaryNames,
  type TranslationCoverageEntry,
  translationPointerHtml,
  type FieldRenderContext,
  type RequiredRuleView,
  type FormulaFieldView,
  inspectorFieldHtml,
  type OpenHelp,
  type RulesTabOptions,
  type RuleView,
  ruleRowHtml,
  rulesTabFrameHtml,
  settingPairHtml,
  wayRowHtml
} from "./inspector-fields.js";
import { sideBySide, type SettingRun } from "../../property-editor/setting-pairs-model.js";

export interface TreeTabOptions {
  selectedId: string | undefined;
  /** Component ids the preview is currently hiding (a false `rules.visibleWhen`, or `hidden`). */
  hiddenIds: ReadonlySet<string>;
  /**
   * Whether rows carry a delete control. The builder's own tree dropdown is for navigating and
   * selecting, so it sets this false: an irreversible action does not belong on a list an
   * author is scrolling through to find something. Defaults to true for a host rendering the
   * tree as a standalone editor.
   */
  deletable?: boolean | undefined;
  /** The line above the rows; the form's wording when omitted. */
  note?: string | undefined;
  /** The builder's words; English when absent. */
  words?: BuilderTextOptions | undefined;
}

/**
 * The component tree as a selectable list — every component the form has, including the ones
 * the canvas is not painting, with a marker on those. It is the index of the form, and the way
 * to reach a component gated behind a rule.
 */
/**
 * Indents the rows {@link treeTabHtml} drew under `container` by their depth. Through the CSSOM
 * once they are in the page, not a `style` attribute in the markup, which a page whose
 * `style-src` has no `'unsafe-inline'` refuses.
 */
export function applyTreeIndents(container: ParentNode): void {
  for (const row of container.querySelectorAll<HTMLElement>(".tree-row[data-tree-depth]")) {
    row.style.paddingLeft = `${Number(row.getAttribute("data-tree-depth")) * 12}px`;
  }
}

export function treeTabHtml(view: NestedTreeNodeView, options: TreeTabOptions): string {
  const rows: string[] = [];
  walkTreeView(view, (node, depth) => {
    const active = options.selectedId === node.id ? " active" : "";
    const hidden = options.hiddenIds.has(node.id)
      ? ` <span class="tree-hidden">${esc(builderText("tree.hidden", undefined, options.words))}</span>`
      : "";
    // The root cannot be removed, and a navigation-only listing carries no delete at all.
    const showDelete = depth > 0 && options.deletable !== false;
    // The type and the id, unless the id already begins with the type (a journey's `journey`,
    // its `journey-page_1`): saying it twice only crowds the row.
    const meta = node.id.startsWith(node.type) ? node.id : `${node.type} · ${node.id}`;
    rows.push(`<div class="tree-row" data-tree-depth="${depth}">
        <button type="button" class="tree-select${active}" data-tree-select="${esc(node.id)}">
          <span class="tree-label" title="${esc(node.label)}">${esc(node.label)}</span>
          <span class="tree-meta" title="${esc(meta)}">${esc(meta)}</span>${hidden}
        </button>
        ${showDelete ? `<button type="button" class="tree-delete" data-tree-delete="${esc(node.id)}">${esc(builderText("common.delete", undefined, options.words))}</button>` : ""}
      </div>`);
  });

  return `<p class="tree-note">${esc(options.note ?? builderText("tree.note", undefined, options.words))}</p>
    <div class="tree-list">${rows.join("")}</div>`;
}

export type InspectorTab = "properties" | "style" | "rules" | "tree" | "json";

/**
 * The sections the inspector's Style tab holds: how a component looks —
 * its presentation and its PDF appearance — apart from what it is, says and stores, which the
 * Field tab keeps. Named options only; no class picker is added. The "On paper" group is not
 * here: whether and how a component prints is a choice about the component, so it closes the
 * Field tab, after everything about the component on screen.
 */
export const STYLE_SECTION_IDS: ReadonlySet<string> = new Set(["presentation", "pdf"]);

/** Whether a component's model has anything for the Style tab. */
export function hasStyleSections(model: InspectorModel | undefined): boolean {
  return (
    model !== undefined && model.mode !== "none" && model.sections.some((section) => STYLE_SECTION_IDS.has(section.id))
  );
}

/** What the form-level Identity section renders from; see {@link identitySectionHtml}. */
export interface IdentityPanelOptions {
  /** The identity being edited — the form root draft's view of the definition's id and versions. */
  value: FormIdentity;
  /** What is wrong with a box, in words, drawn under it (`BuilderController.identityProblems`). */
  problems?: { id?: string; version?: string };
}

/** The Identity section's boxes in order, by the key the inspector index lists each under. */
const IDENTITY_BOXES = [
  { key: "identity.id", field: "id", label: "identity.formId", example: "customer-intake" },
  { key: "identity.version", field: "version", label: "identity.version", example: "1.0.0" },
  { key: "identity.schemaVersion", field: "schemaVersion", label: "identity.schemaVersion", example: "1" }
] as const satisfies ReadonlyArray<{ key: string; field: keyof FormIdentity; label: BuilderTextKey; example: string }>;

/**
 * The form-level Identity section: the definition's `id`, `version` and `schemaVersion` —
 * how a submission envelope, a saved draft and the host's storage name this form. Not any
 * component's configuration: the properties panel routes the boxes through
 * `BuilderController.setDraftIdentity`, so Save / Cancel govern them like every other
 * form-root property. A box left blank keeps its current value on Save.
 */
export function identitySectionHtml(options: IdentityPanelOptions, open: boolean, words?: BuilderTextOptions): string {
  return formSectionHtml("identity", builderText("identity.title", undefined, words), open, [
    identityLeadHtml(words),
    ...IDENTITY_BOXES.map((box) => identityBoxHtml(options, box.key, words))
  ]);
}

/** The Identity section's line above its boxes, which says what they are for. */
function identityLeadHtml(words: BuilderTextOptions | undefined): string {
  return `<p class="locale-hint">${esc(builderText("identity.hint", undefined, words))}</p>`;
}

/** One box of the Identity section, its problem under it. */
function identityBoxHtml(
  options: IdentityPanelOptions,
  key: (typeof IDENTITY_BOXES)[number]["key"],
  words: BuilderTextOptions | undefined
): string {
  const box = IDENTITY_BOXES.find((entry) => entry.key === key)!;
  const field = box.field;
  const problem = field === "id" || field === "version" ? options.problems?.[field] : undefined;
  const target = `identity.${field}`;
  return `<label class="property-row"><strong>${esc(builderText(box.label, undefined, words))}</strong>
        <input type="text" data-identity-field="${field}" value="${esc(options.value[field])}"
          placeholder="${esc(builderText("identity.eg", { example: box.example }, words))}" spellcheck="false" autocomplete="off"${
            problem !== undefined ? ` aria-invalid="true" aria-describedby="${problemDomId(target)}"` : ""
          } /></label>${problem !== undefined ? fieldErrorHtml(target, problem) : ""}`;
}

/** The inspector's editable JSON; see {@link PropertiesPanelOptions.jsonEdit}. */
export interface JsonEditView {
  /** The text the box holds: the draft's JSON, or what the author typed that does not apply yet. */
  text: string;
  /** What the box is, for assistive technology. */
  label: string;
  /** Why the text does not apply, with the line and column when there is one to point at. */
  problem?: { message: string; line?: number | undefined; column?: number | undefined } | undefined;
  /** Whether the component has children, which the JSON leaves to the canvas (a line above the box says so). */
  hasChildren?: boolean;
}

export interface PropertiesPanelOptions {
  tab: InspectorTab;
  /**
   * The coverage the pointer line under the component's texts speaks of:
   * one entry per language besides the default. Absent or empty draws no line, which is what a
   * single-language form, a component with no text, and the `translations` feature
   * turned off all look like.
   */
  translationCoverage?: readonly TranslationCoverageEntry[];
  /** Whether the pointer line offers Open in Languages (the shell has the workspace); default true. */
  openInLanguages?: boolean;
  /**
   * Whether the panel offers the Style tab: the Field tab ("properties") then leaves out the
   * {@link STYLE_SECTION_IDS} sections, which the Style tab shows. Off, the Field tab has them all.
   */
  splitStyle?: boolean;
  /** The component tree, rendered as the selectable list on the Tree tab. */
  treeView: NestedTreeNodeView;
  /** Component ids the canvas preview is currently hiding. */
  hiddenIds: ReadonlySet<string>;
  /**
   * What holds the component's Save back (the controller's `problemsOf`, plus what the panel
   * itself could not read, such as an expression that does not parse), each drawn under its
   * own box. When given, the three single-problem options below are ignored.
   */
  problems?: ReadonlyArray<{ target: string; message: string }>;
  /** The pending id's problem alone; see {@link problems}. */
  idError?: string | undefined;
  /** When false the ID is shown read-only (e.g. the form root). */
  idEditable: boolean;
  /**
   * How the tree's owner wants the ID row drawn (`BuilderController.idRow`): hidden,
   * read-only with its own text, or editable where {@link idEditable} allows; its `help`
   * replaces the row's "?" text. Absent: as {@link idEditable} says, with the builder's help.
   */
  idRow?: BuilderIdRow | undefined;
  isRoot: boolean;
  /** Which property paths' "?" description is open; see {@link labeledRowHtml}. */
  openHelp?: OpenHelp;
  /** Property sections the author collapsed. Sections not named here render open. */
  collapsedSections?: ReadonlySet<string>;
  /**
   * Property sections the author opened that start folded (`InspectorSection.folded`).
   * A folded section not named here renders folded.
   */
  openedSections?: ReadonlySet<string>;
  /**
   * What each section of the open tab holds and has set, by section id (`sectionSummary` over the
   * inspector index): a folded section says it after its name. Absent: a folded section says nothing.
   */
  sectionSummaries?: ReadonlyMap<string, InspectorSectionSummary> | undefined;
  /**
   * The tree owner's advisory notes about the component (`BuilderController.notesOf`):
   * each under the box its `target` names, the rest above the sections. Never blocking.
   */
  notes?: ReadonlyArray<InspectorNoteView & { target?: string | undefined }>;
  /**
   * Lines that only inform about the component (`inspectorHints`: a rule calculates
   * its answer), drawn once above the sections of the Field tab. Never blocking, never counted.
   */
  hints?: readonly string[];
  /**
   * Which adapter draws the component and whose it is (`BuilderController.drawnByLine`), one
   * line of the same kind as the hints, after them. Absent before the canvas has drawn it.
   */
  drawnBy?: string | undefined;
  /**
   * The binding's classes that apply to the component, for the Style tab (`BuilderController.styleOptions`),
   * and the classes the draft carries now; each option is a toggle of its class, and the options of a
   * group are one choice among them with a way back to none.
   */
  styleOptions?: {
    choices: ReadonlyArray<{
      name: string;
      label: string;
      description?: string | undefined;
      group?: string | undefined;
      groupLabel?: string | undefined;
    }>;
    active: readonly string[];
  };
  /** The cssClass value's problem alone; see {@link problems}. */
  cssClassError?: string | undefined;
  /** Advisory note about cssClass entries the binding does not declare. */
  cssClassWarning?: string | undefined;
  /** Whether a long text's row offers the larger text editor ("Open larger"), which the panel then draws. */
  openLarger?: boolean | undefined;
  /** The line under Required, where the panel offers a "Required when" rule; see `RequiredRuleView`. */
  requiredRule?: RequiredRuleView | undefined;
  /** The value maps shown whole, by property path; see `FieldRenderContext.openValueMaps`. */
  openValueMaps?: ReadonlySet<string> | undefined;
  /** The data key's problem alone; see {@link problems}. */
  dataKeyError?: string | undefined;
  /**
   * Where the selection's answer is stored (`billing.street`, `items[].sku`), shown as a line
   * under its type when it is not simply the id; unset for a component with no place of its own.
   */
  dataPath?: string | undefined;
  /**
   * Whether the tree is the form's own rather than another mode's, such as a PDF layout
   *. Only the form's components store answers, so only they get the ID help's
   * sentence about where. Default true.
   */
  formTree?: boolean;
  /** Text of `expression` controls as typed, by property path; see {@link expressionFieldHtml}. */
  expressionDrafts?: ReadonlyMap<string, string>;
  /** Parse failures of `expression` controls, by property path, shown under the box. */
  expressionErrors?: ReadonlyMap<string, string>;
  /** Why a `file` control refused the last pick, by property path; see {@link fileFieldHtml}. */
  fileErrors?: ReadonlyMap<string, string>;
  /** The formula boxes of `formula` controls, by property path; see {@link FormulaFieldView}. */
  formulas?: ReadonlyMap<string, FormulaFieldView>;
  /** The builder's locale and catalog for the panel's own words; the Rules tab's `words` when absent. */
  words?: BuilderTextOptions | undefined;
  /** Everything the Rules tab needs. Omit and the tab renders as unavailable. */
  rules?: RulesTabOptions;
  /**
   * The JSON view as a box to edit: the text as the author has it, and why it does
   * not apply. Omit and the JSON tab shows the node read-only, children and all.
   */
  jsonEdit?: JsonEditView;
  /** Renders the form-level Identity section (form id, version, schema version); {@link isRoot} only. */
  identity?: IdentityPanelOptions;
  /**
   * Settings other builder modes add to the form's own, a section per mode after
   * the form's sections; {@link isRoot} only. See {@link modeSettingsSectionHtml}.
   */
  modeSettings?: ReadonlyArray<ModeSettingsGroupView>;
  /** The form's formula-error policy (Formulas section); {@link isRoot} on the form's own panel only. */
  formulaSettings?: FormulaSettingsView;
  /** The author's switch for assistants in the browser (Browser assistants section); {@link isRoot} on the form's own panel only, whatever the builder's features. */
  assistantsSettings?: AssistantsSettingsView;
  /**
   * Which optional parts of the inspector exist: a part the builder's `features`
   * list leaves out is absent here, not merely dimmed. Every key defaults to true. `formulas` is the
   * Form panel's Formulas section, `print` the component's "On paper" group, `pdfAction` the Button's
   * "Download as PDF" action and `webauthn` its passkey signature choice. A stored value the choice list no longer offers stays in the select as the
   * unrecognized value it is, so a round trip through the box rewrites nothing.
   */
  parts?: Partial<Record<InspectorPart, boolean>>;
  /**
   * Property paths the host manages (`managed-settings`): the box is not
   * drawn; its label and a one-line "managed by the site" note stand in its place.
   */
  managedSettings?: readonly string[];
  /**
   * A search across the tabs: drawn in place of the open tab (see {@link inspectorFindHtml}).
   * The Style options and the rules must be given too, for the rows found on those tabs.
   */
  find?: InspectorFindView | undefined;
}

/** What a search across the tabs found, as the panel draws it in place of a tab. */
export interface InspectorFindView {
  /** The rows found by name, in panel order. */
  byName: readonly InspectorEntry[];
  /** The rows found only by their choices or help, in panel order. */
  byHelp: readonly InspectorEntry[];
  /** The subject's tabs in order, worded as its tab list words them. */
  tabs: ReadonlyArray<{ id: InspectorEntryTab; label: string }>;
  /** Whether the rows found only by their choices or help are shown under their line. */
  moreOpen: boolean;
  /**
   * While "Show set only" is on, the rows are what is set, on every tab; `searched` when a search
   * picked them from among those. Absent: the rows are what a search found among every row.
   */
  setOnly?: { searched: boolean } | undefined;
}

/** The inspector parts {@link PropertiesPanelOptions.parts} can switch off. */
export type InspectorPart = "formulas" | "print" | "pdfAction" | "webauthn";

/** The button choices a part owns: component type, property path, and the value that part gates. */
const BUTTON_PART_CHOICES: ReadonlyArray<{ part: InspectorPart; path: string; value: string }> = [
  { part: "pdfAction", path: "action", value: "pdf" },
  { part: "webauthn", path: "signature", value: "webauthn" }
];

/** Whether the panel draws a part: every part is on unless {@link PropertiesPanelOptions.parts} turns it off. */
function partOn(parts: PropertiesPanelOptions["parts"], part: InspectorPart): boolean {
  return parts?.[part] !== false;
}

/** The choice a left-out part owns, by the select's property path, on a component of `nodeType`: not offered unless stored. */
export function hiddenPartChoices(
  nodeType: string,
  parts: PropertiesPanelOptions["parts"]
): ReadonlyMap<string, string> {
  return nodeType === "button"
    ? new Map(
        BUTTON_PART_CHOICES.filter((entry) => !partOn(parts, entry.part)).map(
          (entry) => [entry.path, entry.value] as const
        )
      )
    : new Map<string, string>();
}

/** Whether the panel draws a model section: "On paper" is the Print workspace's part, gone with it. */
export function sectionDrawn(section: Pick<InspectorSection, "id">, parts: PropertiesPanelOptions["parts"]): boolean {
  return section.id !== "print" || partOn(parts, "print");
}

/**
 * The about card's two rows as the panel draws them: the ID — editable, read-only with the tree
 * owner's text, or not drawn — and Saves to, with what each one's "?" says. Saves to only where
 * the answer lands somewhere: not on the root, which is the whole record, nor on a tree that
 * stores no answers (a PDF layout's).
 */
export function aboutRowsOf(
  selectedNode: ComponentNode,
  options: Pick<PropertiesPanelOptions, "idRow" | "idEditable" | "isRoot" | "formTree" | "dataPath" | "words">
): {
  id: { mode: "hidden" | "edit" | "static"; label: string; help: string };
  savedAs: { path: string; label: string; help: string } | undefined;
} {
  const words = options.words;
  // A tree whose ids are the builder's own bookkeeping (a journey's) may show a
  // name of its choosing read-only, or no row at all.
  let mode: "hidden" | "edit" | "static";
  if (options.idRow?.mode === "hidden") {
    mode = "hidden";
  } else if (options.idEditable && options.idRow?.mode !== "static") {
    mode = "edit";
  } else {
    mode = "static";
  }
  const help =
    options.idRow?.help ??
    idHelpText(
      selectedNode,
      {
        isRoot: options.isRoot,
        formTree: options.formTree ?? true
      },
      words
    );
  // "Saves to" always: where the answer lands, even when the path is the id itself.
  // A PDF layout's tree stores no answers, and the root is the whole record.
  const path =
    options.dataPath !== undefined && !options.isRoot && (options.formTree ?? true) ? options.dataPath : undefined;
  return {
    id: { mode, label: builderText("inspector.id", undefined, words), help },
    savedAs:
      path !== undefined
        ? {
            path,
            label: builderText("inspector.savesTo", undefined, words),
            help: savedAsHelpText(selectedNode, path, words)
          }
        : undefined
  };
}

/** One mode's rows in the Form panel, as {@link modeSettingsSectionHtml} draws them. */
export interface ModeSettingsGroupView {
  /** The mode's id: the section's and the open button's key. */
  mode: string;
  title: string;
  rows: ReadonlyArray<{
    id: string;
    label: string;
    description?: string | undefined;
    choices: readonly InspectorChoice[];
    /** The value as the author sees it: drafted, else committed. */
    value: string;
    note?: string | undefined;
    open?: { label: string; document?: string | undefined } | undefined;
  }>;
  /** Rows that only say something, after the choices: a label, its words, the open button. */
  readOnlyRows?: ReadonlyArray<{
    id: string;
    label: string;
    note: string;
    open?: { label: string; document?: string | undefined } | undefined;
  }>;
}

/** The button under a mode's row that opens the mode (`data-root-setting-open`), on a document when it names one. */
function modeSettingOpenHtml(mode: string, open: { label: string; document?: string | undefined } | undefined): string {
  return open
    ? `<button type="button" class="btn" data-root-setting-open="${esc(mode)}"${
        open.document !== undefined ? ` data-root-setting-document="${esc(open.document)}"` : ""
      }>${esc(open.label)}</button>`
    : "";
}

/**
 * A mode's settings in the Form panel: a section under the mode's heading, a
 * select per row (`data-root-setting` names the setting, drafted on the form root), its
 * description and note — both read with the select (`aria-describedby`), since what is at stake
 * belongs with the choice — and a button that opens the mode (`data-root-setting-open`). A
 * read-only row is its label over its words (`data-root-setting-readonly`), with no
 * control to draft. Nothing without rows.
 */
export function modeSettingsSectionHtml(
  group: ModeSettingsGroupView,
  open: boolean,
  words?: BuilderTextOptions
): string {
  return modeSectionFrameHtml(
    group.mode,
    group.title,
    open,
    modeSectionEntries(group).map((entry) => modeEntryHtml(entry, words))
  );
}

/** A mode's chosen row; see {@link ModeSettingsGroupView.rows}. */
type ModeSettingRowView = ModeSettingsGroupView["rows"][number];
/** A mode's row that only says something; see {@link ModeSettingsGroupView.readOnlyRows}. */
type ModeNoteRowView = NonNullable<ModeSettingsGroupView["readOnlyRows"]>[number];

/** A mode's row as an entry: chosen, or only said. */
type ModeEntry = Extract<PanelEntry, { kind: "modeSetting" | "modeNote" }>;

/** A mode's rows as entries: the chosen ones, then those that only say something. */
function modeSectionEntries(group: ModeSettingsGroupView): ModeEntry[] {
  return [
    ...group.rows.map((row): ModeEntry => ({ kind: "modeSetting", key: row.id, mode: group.mode, row })),
    ...(group.readOnlyRows ?? []).map((row): ModeEntry => ({ kind: "modeNote", key: row.id, mode: group.mode, row }))
  ];
}

/**
 * What a folded section says after its name: "Set: Label, Description +2" when something in it is
 * set, else "Holds: Data key, When hidden"; two names at most, then how many more. That line is
 * hidden from a screen reader, which reads every name in its place, as a list, from text kept off
 * screen (not a hover title). The count is a part of its own, so a line too long for the heading
 * cuts the names and keeps the count. Nothing for a section that holds nothing.
 */
export function sectionSummaryHtml(
  summary: InspectorSectionSummary | undefined,
  words: BuilderTextOptions | undefined
): string {
  if (summary === undefined) {
    return "";
  }
  const set = summary.set.length > 0;
  const names = set ? summary.set : summary.holds;
  if (names.length === 0) {
    return "";
  }
  const key = set ? "inspector.sectionSummary.set" : "inspector.sectionSummary.holds";
  const { shown, more, read } = summaryNames(names, words);
  // The separator before the read list makes a pause after the section's name.
  return `<span class="inspector-section-summary" data-section-summary aria-hidden="true"><span class="inspector-section-summary-names">${esc(
    builderText(key, { names: shown }, words)
  )}</span>${more !== undefined ? ` <span class="inspector-section-summary-more">${esc(more)}</span>` : ""}</span><span class="inspector-section-summary-full" data-section-summary-full>${esc(
    `${builderText("common.sep", undefined, words)}${builderText(key, { names: read }, words)}`
  )}</span>`;
}

/** A mode's section around its rows; nothing without rows. */
function modeSectionFrameHtml(
  mode: string,
  title: string,
  open: boolean,
  rows: readonly string[],
  summary = ""
): string {
  if (rows.length === 0) {
    return "";
  }
  return `<details class="inspector-section" data-inspector-section="mode-${esc(mode)}" data-mode-settings="${esc(mode)}"${open ? " open" : ""}>
      <summary>${esc(title)}${summary}</summary>
      <div class="inspector-section-body">${rows.join("")}</div>
    </details>`;
}

/** A mode's row, chosen or only said, as its section draws it. */
function modeEntryHtml(entry: ModeEntry, words: BuilderTextOptions | undefined): string {
  return entry.kind === "modeSetting"
    ? modeSettingRowHtml(entry.mode, entry.row, words)
    : modeNoteRowHtml(entry.mode, entry.row);
}

/** A mode's row that only says something: its label over its words, and the open button. */
function modeNoteRowHtml(mode: string, row: ModeNoteRowView): string {
  // Read in order, label then words: there is no control for them to describe.
  return `<div class="property-row" data-root-setting-readonly="${esc(row.id)}"><strong>${esc(row.label)}</strong></div>
        <p class="options-note" data-root-setting-note="${esc(row.id)}">${esc(row.note)}</p>${modeSettingOpenHtml(mode, row.open)}`;
}

/** A mode's chosen row: its select, the description and note it reads, and the open button. */
function modeSettingRowHtml(mode: string, row: ModeSettingRowView, words: BuilderTextOptions | undefined): string {
  const known = row.choices.some((choice) => choice.value === row.value);
  const options = [
    ...(!known
      ? [{ value: row.value, label: builderText("inspector.unknownChoice", { value: row.value }, words) }]
      : []),
    ...row.choices
  ]
    .map(
      (choice) =>
        `<option value="${esc(choice.value)}"${choice.value === row.value ? " selected" : ""}>${esc(choice.label)}</option>`
    )
    .join("");
  const open = modeSettingOpenHtml(mode, row.open);
  const base = `mode-setting-${row.id.replace(/[^a-zA-Z0-9_-]+/g, "-")}`;
  const descriptionId = row.description ? `${base}-desc` : undefined;
  const noteId = row.note ? `${base}-note` : undefined;
  const describedBy = [descriptionId, noteId].filter((id) => id !== undefined).join(" ");
  return `<label class="property-row"><strong>${esc(row.label)}</strong>
          <select data-root-setting="${esc(row.id)}"${describedBy ? ` aria-describedby="${describedBy}"` : ""}>${options}</select></label>${
            row.description ? `<p class="options-note" id="${descriptionId}">${esc(row.description)}</p>` : ""
          }${row.note ? `<p class="options-note" id="${noteId}" data-root-setting-note="${esc(row.id)}">${esc(row.note)}</p>` : ""}${open}`;
}

/** The controls drawn as a labelled row (see {@link labeledRowHtml}), which a note can sit under. */
const NOTED_CONTROLS: ReadonlyArray<InspectorField["control"]> = [
  "text",
  "number",
  "select",
  "checkbox",
  "localized-text",
  "formula",
  "value-map"
];

/**
 * The inspector's JSON as a box to edit. The <textarea> is the text's source and
 * the box itself until the panel mounts the editor beside it (json-viewer.ts), and stays the
 * box if the editor's chunk never loads. A problem is said under it, the box
 * names it through `aria-describedby`, and the footer's line leads to it.
 */
function jsonEditHtml(view: JsonEditView, words?: BuilderTextOptions): string {
  const problemId = problemDomId("json");
  const where =
    view.problem?.line !== undefined && view.problem.column !== undefined
      ? builderText("inspector.jsonAt", { line: view.problem.line, column: view.problem.column }, words)
      : "";
  const note = view.hasChildren
    ? `<p class="json-note" data-json-note>${esc(builderText("inspector.childrenNote", undefined, words))}</p>`
    : "";
  // The newline after the tag is the one the parser drops, so a text that starts with one keeps it.
  return `${note}<textarea class="json-edit" data-json-view data-json-edit spellcheck="false" autocomplete="off" aria-label="${esc(view.label)}"${
    view.problem ? ` aria-invalid="true" aria-describedby="${problemId}"` : ""
  }>\n${esc(view.text)}</textarea>${
    view.problem
      ? `<p class="field-error json-error" id="${problemId}" data-problem="json">${esc(where + view.problem.message)}</p>`
      : ""
  }`;
}

/** The keys of the Form panel's own rows after the form's sections, as the inspector index lists them. */
export type FormSettingKey = (typeof IDENTITY_BOXES)[number]["key"] | "formulaErrors" | "agentTools";

/**
 * One row the panel draws, under the kind and key the inspector index lists it by
 * (`InspectorEntry`), with what drawing it takes: a setting of the model, the line pointing to
 * Languages, one of the about card's rows, one of the Form panel's own rows, a mode's row, a rule
 * or a step's way, or a Style option (a group of classes, or a lone toggle).
 */
export type PanelEntry =
  | { kind: "field"; key: string; field: InspectorField }
  | { kind: "pointer"; key: "pointer" }
  | { kind: "about"; key: "id" | "savedAs" }
  | { kind: "formSetting"; key: FormSettingKey }
  | { kind: "modeSetting"; key: string; mode: string; row: ModeSettingRowView }
  | { kind: "modeNote"; key: string; mode: string; row: ModeNoteRowView }
  | { kind: "rule"; key: string; state: RuleView }
  | { kind: "way"; key: string; index: number }
  | { kind: "styleOption"; key: string; block: StyleOptionBlock };

/**
 * A group of rows as the panel draws it, around the rows its entries draw: the about card; a
 * section of the model, folding under its heading; one of the Form panel's own sections
 * (Identity, Formulas, Browser assistants); a mode's section; the Style options under their
 * legend; or the Logic tab's rules (or a step's ways) under the tab's line.
 */
export type PanelGroup =
  | { kind: "about"; entries: readonly PanelEntry[] }
  | {
      kind: "section";
      section: Pick<InspectorSection, "id" | "title" | "folded">;
      open: boolean;
      entries: readonly PanelEntry[];
    }
  | {
      kind: "formSection";
      id: "identity" | "formulas" | "assistants";
      title: string;
      open: boolean;
      entries: readonly PanelEntry[];
    }
  | { kind: "modeSection"; mode: string; title: string; open: boolean; entries: readonly PanelEntry[] }
  | { kind: "styleOptions"; label: string; entries: readonly PanelEntry[] }
  | { kind: "rules"; entries: readonly PanelEntry[] };

/** What drawing an entry takes beyond the entry: the subject, the panel's options and what one paint works out from them. */
export interface PanelDrawContext {
  node: ComponentNode;
  options: PropertiesPanelOptions;
  /** The panel's words: its own, else the Logic tab's. */
  words: BuilderTextOptions | undefined;
  /** What each setting's row is drawn with: open help, problems, the notes under each box. */
  fields: FieldRenderContext;
  /** The tree owner's notes that no box takes, drawn above the sections. */
  looseNotes: readonly InspectorNoteView[];
  /** The about card's rows: how the ID is drawn, and Saves to where there is one. */
  about: ReturnType<typeof aboutRowsOf>;
}

/** What one paint of `node`'s panel draws its rows with; see {@link PanelDrawContext}. */
export function panelDrawContext(
  model: InspectorModel | undefined,
  node: ComponentNode,
  options: PropertiesPanelOptions
): PanelDrawContext {
  const words = options.words ?? options.rules?.words;
  const problems = new Map<string, string>(
    (
      options.problems ?? [
        ...(options.idError ? [{ target: "id", message: options.idError }] : []),
        ...(options.cssClassError ? [{ target: "cssClass", message: options.cssClassError }] : []),
        ...(options.dataKeyError ? [{ target: DATA_KEY_PROPERTY, message: options.dataKeyError }] : [])
      ]
    ).map((problem) => [problem.target, problem.message])
  );
  /*
   * The tree owner's notes: under the box each names, when the panel draws that box
   * as a labelled row; the rest — about the component as a whole, a rule, a box drawn some
   * other way — above the sections. A box whose value has a problem shows the problem alone.
   */
  const boxed = new Set(
    (model?.sections ?? []).flatMap((section) =>
      section.fields.filter((field) => NOTED_CONTROLS.includes(field.control)).map((field) => field.propertyPath)
    )
  );
  const notesByBox = new Map<string, InspectorNoteView[]>();
  const looseNotes: InspectorNoteView[] = [];
  for (const note of options.notes ?? []) {
    if (note.target !== undefined && problems.has(note.target)) {
      continue;
    }
    const view: InspectorNoteView = {
      message: note.message,
      ...(note.severity !== undefined ? { severity: note.severity } : {})
    };
    if (note.target !== undefined && boxed.has(note.target)) {
      notesByBox.set(note.target, [...(notesByBox.get(note.target) ?? []), view]);
    } else {
      looseNotes.push(view);
    }
  }
  return {
    node,
    options,
    words,
    fields: {
      openHelp: options.openHelp ?? new Set<string>(),
      problems,
      cssClassWarning: options.cssClassWarning,
      notes: notesByBox,
      expressionDrafts: options.expressionDrafts ?? new Map<string, string>(),
      expressionErrors: options.expressionErrors ?? new Map<string, string>(),
      fileErrors: options.fileErrors ?? new Map<string, string>(),
      formulas: options.formulas ?? new Map<string, FormulaFieldView>(),
      hiddenChoices: hiddenPartChoices(node.type, options.parts),
      managed: new Set(options.managedSettings ?? []),
      openLarger: options.openLarger,
      openValueMaps: options.openValueMaps,
      requiredRule: options.requiredRule,
      words
    },
    looseNotes,
    about: aboutRowsOf(node, { ...options, words })
  };
}

/** One row on its own, as its tab draws it; see {@link PanelEntry}. */
export function inspectorEntryHtml(entry: PanelEntry, context: PanelDrawContext): string {
  const { options, words } = context;
  switch (entry.kind) {
    case "field":
      return inspectorFieldHtml(entry.field, context.fields);
    case "pointer":
      return translationPointerHtml(options.translationCoverage ?? [], words, options.openInLanguages !== false);
    case "about":
      return entry.key === "id" ? idRowHtml(context) : savesToRowHtml(context);
    case "formSetting":
      if (entry.key === "formulaErrors") {
        return options.formulaSettings ? formulaErrorsRowHtml(options.formulaSettings) : "";
      }
      if (entry.key === "agentTools") {
        return options.assistantsSettings ? assistantsRowHtml(options.assistantsSettings) : "";
      }
      return options.identity ? identityBoxHtml(options.identity, entry.key, words) : "";
    case "modeSetting":
    case "modeNote":
      return modeEntryHtml(entry, words);
    case "rule":
      return options.rules ? ruleRowHtml(entry.state, options.rules) : "";
    case "way":
      return options.rules?.ways ? wayRowHtml(options.rules.ways, entry.index, options.rules.words) : "";
    case "styleOption":
      return styleOptionBlockHtml(entry.block, options.styleOptions?.active ?? [], words);
  }
}

/** The setting an entry draws, when its row may share a line with another's: a setting of the model the host does not manage. */
function pairableSetting(entry: PanelEntry, context: PanelDrawContext): InspectorField | undefined {
  return entry.kind === "field" && context.fields.managed?.has(entry.key) !== true ? entry.field : undefined;
}

/** Rows, each entry drawn by {@link inspectorEntryHtml}, two settings that go together side by side (`settingPairHtml`). */
function runsHtml(runs: ReadonlyArray<SettingRun<PanelEntry>>, context: PanelDrawContext): string[] {
  return runs.map((run) =>
    "pair" in run
      ? settingPairHtml(run.pair, [
          inspectorEntryHtml(run.items[0], context),
          inspectorEntryHtml(run.items[1], context)
        ])
      : inspectorEntryHtml(run.items[0], context)
  );
}

/** A group of rows, each drawn by {@link inspectorEntryHtml}, inside what the panel draws around them; see {@link PanelGroup}. */
export function inspectorGroupHtml(group: PanelGroup, context: PanelDrawContext): string {
  const draw = (entry: PanelEntry): string => inspectorEntryHtml(entry, context);
  // A folded section says what is inside it after its name; an open one shows its rows instead.
  const summary = (id: string, open: boolean): string =>
    open ? "" : sectionSummaryHtml(context.options.sectionSummaries?.get(id), context.words);
  switch (group.kind) {
    case "about": {
      const rows = group.entries.map(draw).join("");
      return rows ? `<div class="inspector-about" data-inspector-about>${rows}</div>` : "";
    }
    case "section": {
      const { section } = group;
      const rows = runsHtml(
        sideBySide(
          group.entries.filter((entry) => entry.kind !== "pointer"),
          (entry) => pairableSetting(entry, context)
        ),
        context
      );
      // The pointer to the Languages workspace sits under the texts, after the rows.
      const pointer = group.entries
        .filter((entry) => entry.kind === "pointer")
        .map(draw)
        .join("");
      return `<details class="inspector-section" data-inspector-section="${esc(
        section.id
      )}"${section.folded === true ? " data-folded" : ""}${group.open ? " open" : ""}>
              <summary>${esc(section.title ?? builderText("inspector.properties", undefined, context.words))}${summary(
                section.id,
                group.open
              )}</summary>
              <div class="inspector-section-body">
              ${rows.join("\n")}
              ${pointer}
              </div>
            </details>`;
    }
    case "formSection":
      return formSectionHtml(
        group.id,
        group.title,
        group.open,
        [...(group.id === "identity" ? [identityLeadHtml(context.words)] : []), ...group.entries.map(draw)],
        summary(group.id, group.open)
      );
    case "modeSection":
      return modeSectionFrameHtml(
        group.mode,
        group.title,
        group.open,
        group.entries.map(draw),
        summary(`mode-${group.mode}`, group.open)
      );
    case "styleOptions":
      return styleOptionsFrameHtml(group.label, group.entries.map(draw));
    case "rules":
      return context.options.rules ? rulesTabFrameHtml(context.options.rules, group.entries.map(draw)) : "";
  }
}

/**
 * The groups a tab draws its rows in, in order, each with its entries: on the Field tab the about
 * card, the model's sections and the Form panel's own; on the Style tab the Style options and the
 * model's Style sections; on the Logic tab its rules, or a step's ways. Not what a tab draws
 * above or instead of its rows (the unknown-type note, hints and notes, an empty tab's line).
 * Every setting of a drawn section is an entry, even one that draws nothing (a value map with
 * no map to draw), which the inspector index leaves out.
 */
export function inspectorTabGroups(
  tab: InspectorEntryTab,
  model: InspectorModel | undefined,
  context: PanelDrawContext
): PanelGroup[] {
  const options = context.options;
  if (tab === "rules") {
    return options.rules ? [rulesGroup(options.rules)] : [];
  }
  const sections = model === undefined || model.mode === "none" ? [] : tabSections(tab, model, options);
  // The pointer to the Languages workspace sits under the texts: at the end of the last shown
  // section that holds a translatable string, when there is a language to point to.
  const pointerSection =
    (options.translationCoverage ?? []).length > 0
      ? [...sections].reverse().find((section) => section.fields.some((field) => field.control === "localized-text"))
      : undefined;
  const collapsedSections = options.collapsedSections ?? new Set<string>();
  const openedSections = options.openedSections ?? new Set<string>();
  /*
   * Sections fold. The inspector model already groups fields into logical sections
   * (Content / Settings / Validation / …, see `inspector-model.ts`); rendering each as a
   * `<details>` lets the author put away what they are not editing. Open by default and
   * only `collapsedSections` closes one, so a section never starts hidden — unless the tree's
   * owner folds it (a journey's Wording), which then stays folded until the author
   * opens it (`openedSections`).
   */
  const modelGroups = sections.map((section): PanelGroup => ({
    kind: "section",
    section,
    open: section.folded === true ? openedSections.has(section.id) : !collapsedSections.has(section.id),
    entries: [
      ...section.fields.map((field): PanelEntry => ({ kind: "field", key: field.propertyPath, field })),
      ...(section === pointerSection ? [{ kind: "pointer", key: "pointer" } as const] : [])
    ]
  }));
  if (tab === "style") {
    const styleOptions = options.styleOptions;
    return [
      ...(styleOptions && styleOptions.choices.length > 0
        ? [
            {
              kind: "styleOptions",
              label: builderText("inspector.themeOptions", undefined, context.words),
              entries: styleOptionBlocks(styleOptions.choices).map((block): PanelEntry => ({
                kind: "styleOption",
                key: styleOptionKey(block),
                block
              }))
            } as const
          ]
        : []),
      ...modelGroups
    ];
  }
  return [aboutGroup(context), ...modelGroups, ...formSectionGroups(context), ...modeSectionGroups(context)];
}

/** The model's sections a tab draws: the Style tab its own, the Field tab the rest (all of them when there is no Style tab). */
function tabSections(
  tab: "properties" | "style",
  model: InspectorModel,
  options: PropertiesPanelOptions
): InspectorSection[] {
  // "On paper" is the Print workspace's part of the inspector: a list without `print` has no group.
  return model.sections
    .filter((section) => sectionDrawn(section, options.parts))
    .filter((section) =>
      tab === "style" ? STYLE_SECTION_IDS.has(section.id) : !(options.splitStyle && STYLE_SECTION_IDS.has(section.id))
    );
}

/** The about card: the ID unless it is not drawn, then Saves to where there is one. */
function aboutGroup(context: PanelDrawContext): PanelGroup {
  return {
    kind: "about",
    entries: [
      ...(context.about.id.mode !== "hidden" ? [{ kind: "about", key: "id" } as const] : []),
      ...(context.about.savedAs !== undefined ? [{ kind: "about", key: "savedAs" } as const] : [])
    ]
  };
}

/** The form root's own sections after the model's: Identity, Formulas, Browser assistants, each where it is drawn. */
function formSectionGroups(context: PanelDrawContext): PanelGroup[] {
  const options = context.options;
  if (!options.isRoot) {
    return [];
  }
  const collapsed = options.collapsedSections ?? new Set<string>();
  const words = context.words;
  const groups: PanelGroup[] = [];
  if (options.identity) {
    groups.push({
      kind: "formSection",
      id: "identity",
      title: builderText("identity.title", undefined, words),
      open: !collapsed.has("identity"),
      entries: IDENTITY_BOXES.map((box): PanelEntry => ({ kind: "formSetting", key: box.key }))
    });
  }
  // What the form does with a formula it cannot read (Formulas, drafted on the root).
  if (options.formulaSettings && partOn(options.parts, "formulas")) {
    groups.push({
      kind: "formSection",
      id: "formulas",
      title: builderText("settings.formulaErrors.title", undefined, options.formulaSettings.texts),
      open: !collapsed.has("formulas"),
      entries: [{ kind: "formSetting", key: "formulaErrors" }]
    });
  }
  // Whether assistants in the browser may fill the form (Browser assistants): no part gates it.
  if (options.assistantsSettings) {
    groups.push({
      kind: "formSection",
      id: "assistants",
      title: builderText("settings.agentTools.title", undefined, options.assistantsSettings.texts),
      open: !collapsed.has("assistants"),
      entries: [{ kind: "formSetting", key: "agentTools" }]
    });
  }
  return groups;
}

/** What other modes add to the form's settings, a section each that has rows; the form root only. */
function modeSectionGroups(context: PanelDrawContext): PanelGroup[] {
  const options = context.options;
  const collapsed = options.collapsedSections ?? new Set<string>();
  return options.isRoot
    ? (options.modeSettings ?? [])
        .map((group): PanelGroup => ({
          kind: "modeSection",
          mode: group.mode,
          title: group.title,
          open: !collapsed.has(`mode-${group.mode}`),
          entries: modeSectionEntries(group)
        }))
        .filter((group) => group.entries.length > 0)
    : [];
}

/** The Logic tab's rows: a step's ways in place of its rules. */
function rulesGroup(rules: RulesTabOptions): PanelGroup {
  const ways = rules.ways;
  return {
    kind: "rules",
    entries: ways
      ? ways.rows.map((_, index): PanelEntry => ({ kind: "way", key: `way:${index}`, index }))
      : rules.states.map((state): PanelEntry => ({ kind: "rule", key: state.key, state }))
  };
}

/** The about card's ID row: a box to edit, the tree owner's text read-only, or nothing; its problem under it. */
function idRowHtml(context: PanelDrawContext): string {
  const { about, node, options, words } = context;
  const idProblem = context.fields.problems.get("id");
  // The ID and Saved as rows are the panel's own, not fields of the model, but they explain
  // themselves like one: a "?" beside the name.
  const idLabel = about.id.label;
  const idHelp = identityHelpHtml("id", idLabel, about.id.help, context.fields.openHelp, words);
  // The id's problem sits under the id box, where the author typed it, not after every section.
  if (about.id.mode === "edit") {
    return `<div class="property-row property-row--help"><span class="property-label"><label for="prop-id"><strong>${esc(idLabel)}</strong></label>
        ${idHelp.toggle}</span>
        <input id="prop-id" data-prop="id" type="text" value="${esc(node.id)}"${
          idProblem !== undefined ? ' aria-invalid="true"' : ""
        } aria-describedby="${idHelp.id}${idProblem !== undefined ? ` ${problemDomId("id")}` : ""}" />
        ${idHelp.text}
        ${idProblem !== undefined ? fieldErrorHtml("id", idProblem) : ""}</div>`;
  }
  if (about.id.mode === "static") {
    return `<div class="property-row property-row--help"><span class="property-label"><strong>${esc(idLabel)}</strong>
        ${idHelp.toggle}</span><span class="property-static">${esc(options.idRow?.text ?? node.id)}</span>
        ${idHelp.text}</div>`;
  }
  return "";
}

/**
 * The about card's Saves to row: where the answer is saved. A read-only box like the ID's, but one
 * that wraps, so a long path shows whole ({@link growingTextHtml}; its stylesheet leaves it
 * uncapped), with a one-line box's keys. It is readonly rather than disabled, so it can still be
 * selected and copied, and it carries no data-prop, so nothing in it reaches the draft.
 */
function savesToRowHtml(context: PanelDrawContext): string {
  const savedAs = context.about.savedAs;
  if (savedAs === undefined) {
    return "";
  }
  const words = context.words;
  const help = identityHelpHtml("savedAs", savedAs.label, savedAs.help, context.fields.openHelp, words);
  return `<div class="property-row property-row--help" data-saved-as><span class="property-label"><label for="${propertyDomId("savedAs")}"><strong>${esc(builderText("inspector.savesTo", undefined, words))}</strong></label>
        ${help.toggle}</span>
        ${growingTextHtml("wrap", `id="${propertyDomId("savedAs")}" readonly spellcheck="false" aria-describedby="${help.id}"`, savedAs.path)}
        ${help.text}</div>`;
}

export function propertiesPanelHtml(
  model: InspectorModel | undefined,
  selectedNode: ComponentNode | undefined,
  options: PropertiesPanelOptions
): string {
  const words = options.words ?? options.rules?.words;
  if (options.tab === "tree") {
    return treeTabHtml(options.treeView, {
      selectedId: selectedNode?.id,
      hiddenIds: options.hiddenIds,
      words
    });
  }
  if (options.tab === "json") {
    if (!selectedNode) {
      return `<p class="empty">${esc(builderText("inspector.selectJson", undefined, words))}</p>`;
    }
    if (options.jsonEdit) {
      return jsonEditHtml(options.jsonEdit, words);
    }
    // The selected node's own subtree, exactly as it is persisted — the properties tab shows
    // what the inspector knows how to edit, this shows everything the node actually carries
    // (`collection` included, which the inspector does not reach). The panel mounts a
    // read-only editor over this <pre> once the markup is in place (json-viewer.ts).
    return `<pre data-json-view>${esc(JSON.stringify(selectedNode, null, 2))}</pre>`;
  }
  // A search is drawn in place of whichever tab is open, the Logic tab as much as the others.
  if (options.find && selectedNode && model) {
    return inspectorFindHtml(model, selectedNode, options, options.find);
  }
  if (options.tab === "rules") {
    if (!selectedNode || !options.rules) {
      return `<p class="empty">${esc(builderText("inspector.selectRules", undefined, words))}</p>`;
    }
    const context = panelDrawContext(model, selectedNode, options);
    return inspectorTabGroups("rules", model, context)
      .map((group) => inspectorGroupHtml(group, context))
      .join("");
  }
  if (!selectedNode || !model) {
    return `<p class="empty">${esc(builderText("inspector.selectProperties", undefined, words))}</p>`;
  }
  const context = panelDrawContext(model, selectedNode, options);
  const styleTab = options.tab === "style";
  const groups = inspectorTabGroups(styleTab ? "style" : "properties", model, context);
  const drawn = (match: (group: PanelGroup) => boolean): string[] =>
    groups.filter(match).map((group) => inspectorGroupHtml(group, context));
  const formSection = (id: string): string =>
    drawn((group) => group.kind === "formSection" && group.id === id).join("");

  const notesBlock =
    context.looseNotes.length > 0 && model.mode !== "none"
      ? `<div class="inspector-notes" data-inspector-notes>${fieldNotesHtml("component", context.looseNotes)}</div>`
      : "";
  const hints = options.hints ?? [];
  const hintsBlock =
    (hints.length > 0 || options.drawnBy !== undefined) && model.mode !== "none"
      ? `<div class="inspector-notes" data-inspector-hints>${hints
          .map((hint) => `<p class="field-note" data-severity="info" data-inspector-hint>${esc(hint)}</p>`)
          .join(
            ""
          )}${options.drawnBy !== undefined ? `<p class="field-note" data-severity="info" data-inspector-drawn>${esc(options.drawnBy)}</p>` : ""}</div>`
      : "";
  const sectionGroups = drawn((group) => group.kind === "section");
  let sections: string;
  if (model.mode === "none") {
    sections = `<p class="empty">${esc(builderText("inspector.noProperties", undefined, words))}</p>`;
  } else if (styleTab && sectionGroups.length === 0) {
    sections = `<p class="empty">${esc(builderText("inspector.noStyle", undefined, words))}</p>`;
  } else {
    sections = sectionGroups.join("\n");
  }
  if (styleTab) {
    return `${drawn((group) => group.kind === "styleOptions").join("")}${sections}`;
  }
  // No "you are editing the form" note: the Form panel's own head says so, and on
  // the inspector the root is never the subject.
  // The ID and where its answer is saved: what the component is rather than
  // how it behaves, kept together so the floating drawer draws them as one card.
  return `
    ${
      model.unknownType
        ? `<p class="note drop-error" data-tone="error" data-unknown-type>${esc(builderText("inspector.unknownType", { type: selectedNode.type }, words))}</p>`
        : ""
    }
    ${drawn((group) => group.kind === "about").join("")}
    ${hintsBlock}${notesBlock}
    ${sections}
    ${formSection("identity")}
    ${formSection("formulas")}
    ${formSection("assistants")}
    ${drawn((group) => group.kind === "modeSection").join("")}`;
}

/**
 * A search across the tabs, drawn in place of the open tab. What a person acts on above the
 * sections stays: the unknown-type note, the about card with only the rows the search found
 * (none at all when it found neither), the hints and notes the caller hands over. Then the rows
 * found by name, each run of one tab's section under a "Tab · Section" heading, and a line
 * "Also in choices or help (N)" over the rest, which shows them with their help open. Every row
 * is the one its tab draws, from the same renderer, editing the same draft. Nothing found: a
 * line naming the tabs looked in.
 */
function inspectorFindHtml(
  model: InspectorModel,
  node: ComponentNode,
  options: PropertiesPanelOptions,
  find: InspectorFindView
): string {
  // A row found by its help is drawn with that help open (a rule's: the rule open), so it shows why.
  const helpOpen = new Set(find.byHelp.map((entry) => entry.key));
  const rules = options.rules
    ? { ...options.rules, openRules: new Set([...options.rules.openRules, ...helpOpen]) }
    : undefined;
  const context = panelDrawContext(model, node, {
    ...options,
    openHelp: { has: (path) => helpOpen.has(path) || options.openHelp?.has(path) === true },
    ...(rules ? { rules } : {})
  });
  const words = context.words;
  // The rows as their own tabs draw them, by the kind and key the index lists them under.
  const drawn = new Map<string, PanelEntry>();
  for (const tab of find.tabs) {
    for (const group of inspectorTabGroups(tab.id, model, context)) {
      for (const entry of group.entries) {
        drawn.set(`${entry.kind}:${entry.key}`, drawn.get(`${entry.kind}:${entry.key}`) ?? entry);
      }
    }
  }
  const panelEntries = (entries: readonly InspectorEntry[]): PanelEntry[] =>
    entries.flatMap((entry) => drawn.get(`${entry.kind}:${entry.key}`) ?? []);
  const tabLabel = (tab: InspectorEntryTab): string => find.tabs.find((entry) => entry.id === tab)?.label ?? tab;
  // Two settings that go together share a row when the search finds both, as the index pairs them; one found alone is drawn alone.
  const paired = new Set(
    [...find.byName, ...find.byHelp].flatMap((entry) => (entry.pairedWith !== undefined ? [entry.key] : []))
  );
  let headings = 0;
  // One card per run of rows from one tab's section, under its tab and section.
  const groupsHtml = (entries: readonly InspectorEntry[]): string => {
    const runs: InspectorEntry[][] = [];
    for (const entry of entries) {
      const last = runs[runs.length - 1];
      if (last && last[0]!.tab === entry.tab && last[0]!.sectionId === entry.sectionId) {
        last.push(entry);
      } else {
        runs.push([entry]);
      }
    }
    return runs
      .map((run) => {
        const first = run[0]!;
        const heading = first.sectionLabel
          ? builderText("inspector.find.where", { tab: tabLabel(first.tab), section: first.sectionLabel }, words)
          : tabLabel(first.tab);
        headings += 1;
        const id = `inspector-found-${headings}`;
        const rows = runsHtml(
          sideBySide(panelEntries(run), (entry) =>
            paired.has(entry.key) ? pairableSetting(entry, context) : undefined
          ),
          context
        );
        return `<div class="inspector-found" role="group" aria-labelledby="${id}" data-inspector-found="${esc(
          `${first.tab}:${first.sectionId}`
        )}"><p class="inspector-found-heading" id="${id}">${esc(heading)}</p>
              <div class="inspector-section-body">${rows.join("\n")}</div></div>`;
      })
      .join("");
  };

  const byName = find.byName.filter((entry) => entry.kind !== "about");
  const about = inspectorGroupHtml(
    { kind: "about", entries: panelEntries(find.byName.filter((entry) => entry.kind === "about")) },
    context
  );
  const hints = options.hints ?? [];
  const top = `${
    model.unknownType
      ? `<p class="note drop-error" data-tone="error" data-unknown-type>${esc(builderText("inspector.unknownType", { type: node.type }, words))}</p>`
      : ""
  }${about}${
    hints.length > 0
      ? `<div class="inspector-notes" data-inspector-hints>${hints
          .map((hint) => `<p class="field-note" data-severity="info" data-inspector-hint>${esc(hint)}</p>`)
          .join("")}</div>`
      : ""
  }${
    context.looseNotes.length > 0
      ? `<div class="inspector-notes" data-inspector-notes>${fieldNotesHtml("component", context.looseNotes)}</div>`
      : ""
  }`;
  if (find.byName.length === 0 && find.byHelp.length === 0) {
    const tabs = formatListText(
      find.tabs.map((tab) => tab.label),
      { ...words, type: "conjunction" }
    );
    // "Show set only" with nothing set: the status line says so, and the body draws only the block above.
    if (find.setOnly && !find.setOnly.searched) {
      return top;
    }
    return `${top}<p class="empty" data-inspector-found-none>${esc(
      builderText(find.setOnly ? "inspector.setOnly.lookedIn" : "inspector.find.lookedIn", { tabs }, words)
    )}</p>`;
  }
  const more =
    find.byHelp.length > 0
      ? `<button type="button" class="inspector-found-more" data-inspector-found-more aria-expanded="${find.moreOpen}" aria-controls="inspector-found-more">${esc(
          builderText("inspector.find.more", { count: find.byHelp.length }, words)
        )}</button><div class="inspector-found-more-body" id="inspector-found-more"${find.moreOpen ? "" : " hidden"}>${groupsHtml(find.byHelp)}</div>`
      : "";
  return `${top}${groupsHtml(byName)}${more}`;
}

/** The builder's words for the four shared panel looks, by class name. */
const PANEL_LOOK_TEXTS: Readonly<Record<string, { label: BuilderTextKey; help: BuilderTextKey }>> = {
  "panel-plain": { label: "inspector.styleLook.plain", help: "inspector.styleLook.plainHelp" },
  "panel-outlined": { label: "inspector.styleLook.outlined", help: "inspector.styleLook.outlinedHelp" },
  "panel-shaded": { label: "inspector.styleLook.shaded", help: "inspector.styleLook.shadedHelp" },
  "panel-card": { label: "inspector.styleLook.card", help: "inspector.styleLook.cardHelp" }
};

/** One class the binding offers on the Style tab; see {@link PropertiesPanelOptions.styleOptions}. */
type StyleOptionChoice = NonNullable<PropertiesPanelOptions["styleOptions"]>["choices"][number];

/** What a choice is called and says: the builder's words for a shared look the binding leaves as shared, else its own. */
function wordedStyleChoice<T extends { name: string; label: string; description?: string | undefined }>(
  choice: T,
  words: BuilderTextOptions | undefined
): T {
  const shared = PANEL_LOOK_CLASSES.find((look) => look.name === choice.name);
  const own = PANEL_LOOK_TEXTS[choice.name];
  if (!shared || !own) {
    return choice;
  }
  return {
    ...choice,
    label: choice.label === shared.label ? builderText(own.label, undefined, words) : choice.label,
    ...(choice.description === undefined || choice.description === shared.description
      ? { description: builderText(own.help, undefined, words) }
      : {})
  };
}

/** One block of the Style options: a class as a toggle of its own, or a group of two or more as one choice. */
export type StyleOptionBlock = { toggle: StyleOptionChoice } | { group: string; members: StyleOptionChoice[] };

/**
 * The Style options in the order they are drawn: a class with no group, or the only one of its
 * group offered, is a toggle of its own; a group of two or more is one block, where its first
 * member is.
 */
function styleOptionBlocks(choices: readonly StyleOptionChoice[]): StyleOptionBlock[] {
  const groups = new Map<string, StyleOptionChoice[]>();
  for (const choice of choices) {
    if (choice.group !== undefined) {
      groups.set(choice.group, [...(groups.get(choice.group) ?? []), choice]);
    }
  }
  const drawn = new Set<string>();
  const blocks: StyleOptionBlock[] = [];
  for (const choice of choices) {
    const members = choice.group === undefined ? undefined : groups.get(choice.group);
    if (choice.group === undefined || members === undefined || members.length < 2) {
      blocks.push({ toggle: choice });
    } else if (!drawn.has(choice.group)) {
      drawn.add(choice.group);
      blocks.push({ group: choice.group, members });
    }
  }
  return blocks;
}

/** What a search and the panel call a block: `group:<group>`, or `option:<class>` for a toggle. */
function styleOptionKey(block: StyleOptionBlock): string {
  return "toggle" in block ? `option:${block.toggle.name}` : `group:${block.group}`;
}

/** A group's legend: Look for the shared panel looks, else the label the binding gives it. */
function styleGroupLegend(
  group: string,
  members: readonly StyleOptionChoice[],
  words: BuilderTextOptions | undefined
): string {
  return group === PANEL_LOOK_GROUP
    ? builderText("inspector.styleGroup.panelLook", undefined, words)
    : (members.find((member) => member.groupLabel !== undefined)?.groupLabel ??
        builderText("inspector.styleGroup.other", undefined, words));
}

/**
 * The Style options as the rows a search lists, worded as the Style tab words them, under the
 * tab's legend: a group by its legend (key `group:<group>`), its choices its members' labels and
 * its help their descriptions; a lone toggle by its own label (key `option:<class>`). Each with
 * the classes it puts on the component. Nothing when the binding declares none that applies.
 */
export function styleOptionRows(
  view: PropertiesPanelOptions["styleOptions"],
  words?: BuilderTextOptions
):
  | {
      label: string;
      rows: Array<{
        key: string;
        label: string;
        help: string | undefined;
        choices: readonly string[];
        classes: readonly string[];
      }>;
    }
  | undefined {
  if (!view || view.choices.length === 0) {
    return undefined;
  }
  return {
    label: builderText("inspector.themeOptions", undefined, words),
    rows: styleOptionBlocks(view.choices).map((block) => {
      const key = styleOptionKey(block);
      if ("toggle" in block) {
        const choice = wordedStyleChoice(block.toggle, words);
        return { key, label: choice.label, help: choice.description, choices: [], classes: [block.toggle.name] };
      }
      const members = block.members.map((member) => wordedStyleChoice(member, words));
      const help = members.flatMap((member) => (member.description ? [member.description] : [])).join(" ");
      return {
        key,
        label: styleGroupLegend(block.group, block.members, words),
        help: help === "" ? undefined : help,
        choices: members.map((member) => member.label),
        classes: block.members.map((member) => member.name)
      };
    })
  };
}

/**
 * A name as part of an element id: letters, digits and hyphens as they are, any other character
 * spelled out between underscores, so two names never make one id.
 */
function idPart(name: string): string {
  return name.replace(/[^A-Za-z0-9-]/g, (char) => `_${char.charCodeAt(0).toString(16)}_`);
}

/**
 * One block of the Style options on its own: a lone class as a checkbox, or a group as one set
 * of radio buttons under its legend with a "Default" choice first that clears it. A choice's help
 * has an id of its own class's (a group's Default, its group's), so blocks drawn apart never
 * share one. The radios check the last active class of the group, the one the form draws when a
 * hand-written list holds two.
 */
function styleOptionBlockHtml(
  block: StyleOptionBlock,
  active: readonly string[],
  words: BuilderTextOptions | undefined
): string {
  const optionHtml = (
    choice: { label: string; description?: string | undefined },
    helpIdOf: string,
    input: (describedBy: string) => string
  ): string => {
    const helpId = choice.description ? helpIdOf : "";
    const help = helpId ? `<span class="style-option-help" id="${helpId}">${esc(choice.description ?? "")}</span>` : "";
    return `<label class="style-option">${input(helpId)}<span class="style-option-text"><span>${esc(choice.label)}</span>${help}</span></label>`;
  };
  const described = (helpId: string): string => (helpId ? ` aria-describedby="${helpId}"` : "");
  const optionHelpId = (name: string): string => `style-option-${idPart(name)}-help`;
  if ("toggle" in block) {
    const choice = block.toggle;
    return optionHtml(
      wordedStyleChoice(choice, words),
      optionHelpId(choice.name),
      (helpId) =>
        `<input type="checkbox" data-style-option="${esc(choice.name)}"${active.includes(choice.name) ? " checked" : ""}${described(helpId)} />`
    );
  }
  const { group, members } = block;
  // The last active class of the group is the one drawn: print and the canvas read a hand-written list the same way.
  const chosen = [...active].reverse().find((name) => members.some((member) => member.name === name));
  const field = `style-group-${group}`;
  const legend = styleGroupLegend(group, members, words);
  const none = optionHtml(
    {
      label: builderText("inspector.styleGroup.default", undefined, words),
      description: builderText("inspector.styleGroup.defaultHelp", undefined, words)
    },
    `style-group-${idPart(group)}-default-help`,
    (helpId) =>
      `<input type="radio" name="${esc(field)}" data-style-group-clear="${esc(group)}"${chosen === undefined ? " checked" : ""}${described(helpId)} />`
  );
  const radios = members.map((member) =>
    optionHtml(
      wordedStyleChoice(member, words),
      optionHelpId(member.name),
      (helpId) =>
        `<input type="radio" name="${esc(field)}" data-style-option="${esc(member.name)}"${member.name === chosen ? " checked" : ""}${described(helpId)} />`
    )
  );
  return `<fieldset class="style-option-group" data-style-group="${esc(group)}"><legend>${esc(legend)}</legend>${none}${radios.join("")}</fieldset>`;
}

/** The Style options' set around its blocks, under the tab's legend; nothing without blocks. */
function styleOptionsFrameHtml(legend: string, blocks: readonly string[]): string {
  if (blocks.length === 0) {
    return "";
  }
  return `<fieldset class="style-options" data-style-options>
      <legend>${esc(legend)}</legend>
      ${blocks.join("")}
    </fieldset>`;
}

/**
 * The Style tab's options: the classes the binding declares for this component, by name, as
 * toggles, never a picker of raw class names. Classes that share a group exclude each other: they
 * are drawn as one set of radio buttons under a legend, with a "Default" choice first that clears
 * the set (a native radio group, so the arrow keys move between the choices and the group is one
 * Tab stop). A group with a single class offered has nothing to exclude and is a toggle.
 * A shared panel look is worded through the builder's text tables (so a host's translation of the
 * tab reaches it) while the binding declares it as the shared one; a binding that relabels a look,
 * or declares a class of its own, is worded as it declares it. Each block is drawn by
 * {@link styleOptionBlockHtml}. Nothing when the binding declares none that applies.
 */
export function styleOptionsHtml(view: PropertiesPanelOptions["styleOptions"], words?: BuilderTextOptions): string {
  if (!view || view.choices.length === 0) {
    return "";
  }
  return styleOptionsFrameHtml(
    builderText("inspector.themeOptions", undefined, words),
    styleOptionBlocks(view.choices).map((block) => styleOptionBlockHtml(block, view.active, words))
  );
}

export interface InspectorFooterOptions {
  /** No selection at all — the footer is not rendered. */
  hasSelection: boolean;
  /** Whether the draft differs from what is committed. Drives Save / Cancel. */
  dirty: boolean;
  /** The form root cannot be deleted, so it gets no delete control. (On a phone Delete is in the ⋯ menu instead.) */
  deletable: boolean;
  /**
   * On a phone the footer shows only while there is something to apply or a problem to report;
   * otherwise the settings get its room. It is then an empty, hidden element, kept so the
   * keystroke that starts a change can fill it in place.
   */
  phone?: boolean;
  /**
   * What holds the Save back, in the order the panel shows them, each with the name of the
   * box it is under. Save stays usable: pressing it with a problem leads to the first one
   * instead of saving, and the line above it leads to each.
   */
  problems?: ReadonlyArray<{ target: string; label: string; message: string }>;
  /** Whether the list the count opens is open (only with more than one problem). */
  problemsOpen?: boolean;
  /**
   * Whether Apply is held back (`applyBlockers`: a pattern that is no regular
   * expression, a minimum above its maximum). The one exception to the rule below: Apply is
   * disabled while it holds, and the message under the box and the line above say why.
   */
  applyBlocked?: boolean;
  /** The builder's words (locale and catalog); English when absent. */
  words?: BuilderTextOptions | undefined;
}

/** "1 problem", "3 problems". */
export function problemCountText(count: number, words?: BuilderTextOptions): string {
  return builderPlural("problems.count", count, undefined, words);
}

/** A problem in words: `CSS classes: "2cols" is not…`, or the message alone when it names its box already (`ID "city" already exists.`). */
export function problemText(problem: { label: string; message: string }, words?: BuilderTextOptions): string {
  return problem.message.toLowerCase().startsWith(problem.label.toLowerCase())
    ? problem.message
    : builderText("problem.labelled", { label: problem.label, message: problem.message }, words);
}

function problemTextHtml(problem: { label: string; message: string }): string {
  return problem.message.toLowerCase().startsWith(problem.label.toLowerCase())
    ? esc(problem.message)
    : `<strong>${esc(problem.label)}</strong> ${esc(problem.message)}`;
}

/**
 * Save / Cancel / Delete. The panel edits into a draft rather than writing through on every
 * keystroke, so these are how an edit actually lands (or is thrown away) — which also makes a
 * session of typing one entry in the undo history instead of one per character. A problem does
 * not disable Save: a disabled button says nothing and cannot be reached, so Save leads to the
 * problem instead, and the line above it says what is wrong and leads to each one. The exception
 * is `applyBlocked` (a value Apply cannot take at all): Save is disabled while it holds, and that
 * line is then the way to the box. "Not applied" takes a line of its own above the buttons when
 * Delete shares their row, so the three buttons keep one row at the inspector's default width.
 */
export function inspectorFooterHtml(options: InspectorFooterOptions): string {
  if (!options.hasSelection) {
    return "";
  }
  const problems = options.problems ?? [];
  if (options.phone === true && !options.dirty && problems.length === 0) {
    return `<div class="inspector-footer" hidden></div>`;
  }
  const words = options.words;
  const deleteButton = options.deletable
    ? `<button type="button" class="btn danger" data-inspector-delete>${esc(builderText("common.delete", undefined, words))}</button>`
    : "";
  const listed = problems.length > 1 && options.problemsOpen === true;
  // One problem: its message, which goes straight to its box. Several: their count, which opens their list.
  const first = problems[0];
  let summary = "";
  if (problems.length === 1 && first) {
    summary = `<button type="button" class="problem-summary" data-inspector-problems title="${esc(builderText("problem.goTo", undefined, words))}"><span class="problem-summary__count">${esc(problemCountText(1, words))}:</span> ${problemTextHtml(first)}</button>`;
  } else if (problems.length > 1 && first) {
    summary = `<button type="button" class="problem-summary" data-inspector-problems aria-expanded="${listed ? "true" : "false"}" aria-controls="inspector-problem-list"><span class="problem-summary__count">${esc(problemCountText(problems.length, words))}</span></button>`;
  }
  const list = listed
    ? `<ul class="problem-list" id="inspector-problem-list" data-inspector-problem-list>${problems
        .map(
          (problem) =>
            `<li><button type="button" class="problem-item" data-problem-go="${esc(problem.target)}">${problemTextHtml(problem)}</button></li>`
        )
        .join("")}</ul>`
    : "";
  const notApplied = options.dirty
    ? `<span class="dirty-flag" data-not-applied>${esc(builderText("problem.notApplied", undefined, words))}</span>`
    : "";
  return `<div class="inspector-footer">
      ${summary}
      ${list}
      ${options.deletable ? notApplied : ""}
      <div class="inspector-footer-row">
        <span class="spacer"></span>
        ${options.deletable ? "" : notApplied}
        <button type="button" class="btn" data-inspector-cancel ${options.dirty ? "" : "disabled"}>${esc(builderText("common.discard", undefined, words))}</button>
        <button type="button" class="btn primary" data-inspector-save ${options.dirty && options.applyBlocked !== true ? "" : "disabled"}>${esc(builderText("common.apply", undefined, words))}</button>
        ${deleteButton}
      </div>
    </div>`;
}
