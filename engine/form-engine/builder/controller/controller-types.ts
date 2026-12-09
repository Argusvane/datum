/**
 * The builder controller's shapes: the options it takes, the events it sends and the values its
 * methods take and give. They sit apart from the class so a panel, a mode or a host that only
 * names them reads them here; `builder-controller.ts` exports them as it always has.
 */
import type {
  ComponentDefinition,
  ComponentPaletteEntry,
  PropertyEditorField,
  DataSourceSet
} from "../../core/schema/contracts.js";
import type { ComponentNode, LocalizationConfiguration, SlotDefinition } from "../../core/schema/types.js";
import type { AdapterEntry, LiveAssets, LiveBinding } from "../../render/live/contract.js";
import type { DataSourceResolver } from "../../render/core/component-options.js";
import type { LocaleOption } from "../../core/localization/supported-locales.js";
import type { FormTranslations, TextAddress } from "../../core/localization/translations.js";
import type { BuilderMutationEvent } from "../tree-editor/tree-editor.js";
import type { BuilderCommand } from "../history/command-history.js";
import type { ValuePathMove } from "../formula/rename.js";
import type { NestedTreeNodeLabeler, NestedTreeNodeView } from "../tree-editor/nested-tree-view.js";
import type { JourneyView } from "../../core/journey/journey-types.js";
import type { HostValidationCode, InspectorChoice, InspectorModel } from "../property-editor/inspector-model.js";
import type { RenamedTextId } from "./translation-rules.js";

/**
 * One translatable text of the form as {@link BuilderController.translatableTexts} lists it: a string in the form's default language and the address its translations live at.
 * The builder still names the text by its `propertyPath` (`label`, `options.2.label`,
 * `messages.required`, `chrome.header.0.text`) to read and write the default; `address`
 * is the same text as the map keys it, by ids and values, never an index.
 */
export interface TranslatableText {
  componentId: string;
  /** The component's own label (the form's title on the root), resolved in the builder's locale. */
  componentLabel: string;
  propertyPath: string;
  /** The inspector's name for the property ("Label", "Pattern message"). */
  label: string;
  /** The inspector section the property sits in, when it has one. */
  section?: string;
  /** The text in the form's default language: what every language without a translation shows. */
  default: string;
  address: TextAddress;
}

/**
 * The language list's actions ({@link BuilderController.localizationActions}): each changes
 * `localization` and the translations map together as one undo step.
 */
export interface LocalizationActions {
  /** Adds a language; with no languages declared yet, `sourceLocale` declares the language the strings are written in first. */
  addLocale(code: string, label?: string, options?: { sourceLocale?: string }): boolean;
  /** Removes a language and its translations; the default language can go when another is left (it is made the default first). */
  removeLocale(code: string): boolean;
  /** Renames a language code: its translations, its place as the default and the canvas's language follow. */
  renameLocale(from: string, to: string): boolean;
  /** Makes a language the one the strings are written in: its wording becomes the strings, the old strings its translations. */
  makeDefaultLocale(code: string): boolean;
  /** Names a language (blank: its own name stands in). */
  relabelLocale(code: string, label: string): boolean;
}

/** What {@link BuilderController.makeDefaultLocale} computed before it runs, see `defaultSwapPlan`. */
export interface DefaultSwapPlan {
  translations: FormTranslations;
  commands: BuilderCommand[];
  drafts: Array<{ componentId: string; edits: Array<{ propertyPath: string; value: string }> }>;
}

export interface BuilderComponentType {
  type: string;
  label: string;
  /**
   * Overrides the palette glyph for this type. One or two characters (an emoji, a symbol) —
   * it is escaped, so it cannot carry markup. Omit and the palette picks a built-in icon for
   * the type name, falling back to a generic one.
   */
  icon?: string;
  /**
   * The palette group this type is listed under. Omit and the palette infers a natural one
   * from the type name (Fields / Choices / Layout / Content / Actions, else Other); name one
   * to gather a host's custom components under their own heading, which is what keeps a
   * palette of dozens findable.
   */
  group?: string;
  /**
   * The id of the design-system binding this type belongs to (`ComponentPaletteEntry.binding`):
   * the palette and the add command offer it only while that binding draws the canvas
   * ({@link BuilderController.offeredTypes}); a form that already holds one keeps it, labelled.
   */
  binding?: string;
  /**
   * Not listed in the palette or offered by the add command, yet still a type the builder takes
   * (a drop, a paste, a panel's own add): the Journeys Step view hides its Page, Form field and
   * Route entries while its Form fields panel still places a form field there.
   */
  hidden?: boolean;
  /**
   * What the inspector's first tab calls a node of this type, where it is not a field: `"step"`
   * (a journey's step) reads Step, in the builder's own words (`inspector.tab.step`). Absent:
   * Field, and Settings on the root.
   */
  inspectorTab?: "step";
}

/**
 * One component type as the builder knows it ({@link BuilderController.typeInfo}): what a new
 * one starts as, the slots it offers children, how the palette lists it and the inspector
 * model a new one would be edited with. What the builder agent tools read to list
 * the insertable types and to check a slot before an insert; nothing in the builder's own UI
 * needs it.
 */
export interface BuilderTypeInfo {
  type: string;
  /** What a new node of the type starts as: the registered default, else the generic shape with the type as its id. */
  template: ComponentNode;
  /** The type's child slots, as its definition declares them; absent for a leaf or without a registry. */
  slots: SlotDefinition[] | undefined;
  /** The palette entry: the one the builder lists now, else the definition's own; absent when neither has one. */
  palette: ComponentPaletteEntry | undefined;
  /**
   * Always `false`: fixed is a fact about a node a PDF template listed
   * ({@link BuilderController.isFixedNode}), never about a type the agent could insert.
   */
  fixed: boolean;
  /** The inspector model a new node of the type is edited with, composed as {@link BuilderController.inspectorModel} composes it. */
  model: InspectorModel | undefined;
}

/**
 * One entry of the canvas's locale switcher. The same shape the rendered switcher offers
 * (`LocaleOption`): both are derived from the form's own `localization`.
 */
export type BuilderLocaleOption = LocaleOption;

/**
 * One design-system binding the canvas can preview the form in (the binding picker's entry).
 *
 * The canvas previews through the real renderer, so the design system is part of what is being
 * authored: "does this label still fit in the department's design system" is a question about the
 * form, asked while designing it. `binding` is the object to draw with; left out, the id is looked
 * up in the page's binding registry (`registerBinding`), and `"datum"` is Datum's own.
 */
export interface BuilderBindingOption {
  id: string;
  label: string;
  binding?: LiveBinding | undefined;
  /**
   * The design system's files the canvas draws this entry with. Left out, the entry draws with
   * none, unless it is the host's own binding, which draws with the host's `assets`: one design
   * system's files never style another's form.
   */
  assets?: LiveAssets | undefined;
}

/** One entry of the binding picker ({@link BuilderController.bindingChoices}). */
export interface BuilderBindingChoice {
  /** The offered binding choosing this entry picks. */
  id: string;
  /** The name of the binding the canvas draws for it under the builder's scheme. */
  label: string;
  /** Whether the canvas draws with it now. */
  selected: boolean;
}

/**
 * The definition's own name and versions — `FormDefinition.id`, `version` and
 * `schemaVersion` — the fields that name a form in a submission envelope, a draft's
 * compatibility check and a host's storage. Definition-level like `localization`: the Form
 * panel edits them, and the host reads them back to persist beside the tree.
 */
export interface FormIdentity {
  id: string;
  version: string;
  schemaVersion: string;
}

export interface BuilderControllerOptions {
  componentTypes?: BuilderComponentType[];
  initialRoot?: ComponentNode;
  /**
   * When supplied, the controller uses a registry-backed editor (slot constraints + composed inspector).
   * Left out of a later {@link BuilderController.setOptions}, the definitions stay, a new `initialRoot`
   * included; an empty list takes them away.
   */
  componentDefinitions?: ComponentDefinition[];
  /** The language the canvas and the inspector show the form in (a label resolves through the translations). Defaults to `"en"`. */
  locale?: string;
  /**
   * The `FormDefinition.localization` of the form being edited. Like `initialRoot`, this is
   * the *initial* value: the form-level properties panel edits it (supported locales and
   * their labels, default locale), and the host reads the authored result back via
   * {@link BuilderController.localization} to persist on the definition beside the tree.
   * The canvas's locale switcher and the inspector's per-locale editors are derived from it;
   * with no localization configured, neither is offered.
   */
  localization?: LocalizationConfiguration | undefined;
  /**
   * The `FormDefinition.translations` of the form being edited: the *initial* value,
   * like {@link localization}. Read through the tolerant reader, so a hand-edited file with an
   * unsafe segment or a malformed leaf loads without them. The builder's rules (delete prunes,
   * duplicate copies, renames move) and the Languages workspace edit it from here on, and the
   * host reads the result back via {@link BuilderController.translations} to persist beside
   * the tree.
   */
  translations?: FormTranslations | undefined;
  /**
   * The definition's identity (`id`, `version`, `schemaVersion`), edited like
   * {@link localization}: this is the *initial* value, the form-level properties panel's
   * Identity section edits it, and the host reads the authored result back via
   * {@link BuilderController.identity} to persist on the definition. Absent, the builder
   * offers no Identity section — the host owns the identity outright.
   */
  identity?: FormIdentity | undefined;
  /**
   * The design-system binding the canvas draws the form with, as the host's form element is
   * given it: a binding, the id of one registered on the page (or offered in
   * {@link availableBindings}), or nothing for Datum's own. A pick in the binding picker wins
   * over it until the host sets another. Choosing a binding changes nothing in the form or its
   * PDF layouts.
   */
  binding?: LiveBinding | string | undefined;
  /** The design system's files, as the host serves them to its form element (`assets`). */
  assets?: LiveAssets | undefined;
  /** The design-system bindings the canvas offers in its binding picker ({@link BuilderController.availableBindings}). */
  availableBindings?: BuilderBindingOption[];
  /**
   * Adapters by component type laid over the binding the canvas draws with
   * (`extendBinding(binding, { components })`): how a designer's own tree draws on the canvas
   * (the PDF designer's bands, the journey designer's pages and routes).
   */
  canvasComponents?: Readonly<Record<string, AdapterEntry>> | undefined;
  /**
   * When supplied, the sheet's width is the tree's to decide, not the author's. The canvas
   * calls this with the tree it is about to preview (drafts laid over, so an unsaved edit
   * shows) and lays the form out exactly that many CSS pixels wide, its own sheet padding
   * around it; the Preview width picker and the sheet's drag grips are put away, and
   * {@link BuilderController.previewWidth} is set aside until the option is cleared. The PDF
   * designer sizes the sheet from the document's page setup this way, so a page previews at
   * its paper width and turns with its orientation. `undefined` from the function means
   * "no opinion": the sheet falls back to the author's width for that repaint.
   */
  sheetWidth?: ((root: ComponentNode) => number | undefined) | undefined;
  /**
   * Whether the sheet's width is the author's to pick (default true). False puts the Preview
   * width picker and the sheet's drag grips away without fixing a width: the journey designer's
   * sheet is fluid but shows no devices.
   */
  previewWidths?: boolean | undefined;
  /**
   * Resolves `select` options in the canvas preview. Without one a data-source-backed select
   * previews with just its placeholder; with it, the author sees the real options.
   */
  dataSourceResolver?: DataSourceResolver | undefined;
  /**
   * Data sources the host defined at wiring time (`defineDataSources`) — the same set it hands
   * the renderer. The canvas previews them ahead of {@link dataSourceResolver}, and the
   * inspector's Data source picker lists their ids.
   */
  dataSources?: DataSourceSet | undefined;
  /**
   * The host's cap on the rows a collection (a data grid or a repeating section) may hold: the
   * number the host gives its form (`rows-cap`) and its server (`rowsCap`). The canvas, Try it
   * and the form's tests run under it, so a form meant for a host that raised the cap is tried
   * as that host runs it. A positive safe integer; absent, 500. A host policy: never written to
   * the definition, and a grid's own `maxRows` above 500 is still read as 500.
   */
  rowsCap?: number | undefined;
  /**
   * Further data source ids the picker should offer: sources registered on the runtime rather
   * than defined at wiring time, which the builder cannot see on its own.
   */
  dataSourceIds?: string[];
  /**
   * Validation codes the host knows about beyond the engine's own — the keys of its page's
   * message catalog, the codes its server or sandboxed rules return — which the messages
   * editor offers after the engine's. A bare code, or `{ code, label, message }`
   * — `message` being the page's own wording for the code, which the editor shows as the
   * fallback a blank row keeps and offers to copy in.
   */
  validationCodes?: HostValidationCode[];
  /*
   * The hooks below let a builder mode whose tree is not a form (a journey, whose
   * nodes carry internal ids and name themselves by a title or a form component) say what
   * the form's conventions cannot. Each is optional; without them the controller is what it
   * was for the form and the PDF layouts.
   */
  /**
   * What the outline and the tree view call a node (see `NestedTreeNodeLabeler`), drafts
   * applied. `undefined` or blank: its `label`, else its id.
   */
  nodeLabel?: NestedTreeNodeLabeler | undefined;
  /**
   * How the inspector draws a node's ID row: editable (the default below the root), read-only
   * with the given text, or not at all — for a tree whose ids are the builder's own bookkeeping.
   * `help` replaces the row's "?" text. Called with the edited node; `undefined` keeps the default.
   */
  idRow?: ((node: ComponentNode, place: { isRoot: boolean }) => BuilderIdRow | undefined) | undefined;
  /**
   * What else holds a node's Save back, for the tree's own rules — a journey page id
   * that another page, or a form component, already has. Called with the edited node (drafts
   * applied), the committed tree and the node's committed id. A problem counts only while the
   * draft changes the property its `target` names (`"id"` for the id): a clash the tree
   * already had is the mode's to report elsewhere, and never holds up an unrelated edit.
   * Listed by {@link BuilderController.problemsOf} and refused by
   * {@link BuilderController.commitDraft}, the unsaved-changes prompt's Save included.
   */
  problems?:
    ((edited: ComponentNode, tree: ComponentNode, componentId: string) => readonly BuilderProblem[]) | undefined;
  /**
   * The choices of a `select` property that declares none (see `InspectorModelOptions.fieldChoices`):
   * the form's components for a journey question, the pages a route may go to. Called with the
   * edited node and the field; `undefined` leaves the field as declared.
   */
  fieldChoices?: ((node: ComponentNode, field: PropertyEditorField) => InspectorChoice[] | undefined) | undefined;
  /**
   * What the tree's owner has to say about a node that holds nothing back (the advisory
   * side): a journey page no path reaches, a question whose component the form no
   * longer has. Each note is drawn under the box its `target` names, or above the sections when
   * it names none the panel draws; a Save never waits on one. Called with the edited node
   * (drafts applied), the committed tree and the node's committed id, like {@link problems}.
   */
  notes?: ((edited: ComponentNode, tree: ComponentNode, componentId: string) => readonly BuilderNote[]) | undefined;
  /**
   * What a Save writes for a node, from what its draft holds: the tree's owner keeping a value
   * inside what it can mean — a PDF template area's rectangle kept on its page. Called with the
   * edited node (drafts applied) on {@link BuilderController.commitDraft}; the configuration it
   * returns is what lands, in the same undo entry. `undefined` lands the draft as it is.
   */
  normalizeCommit?: ((edited: ComponentNode, tree: ComponentNode) => Record<string, unknown> | undefined) | undefined;
  /**
   * The inspector sections of a node that start folded, by section id — what an author opens
   * only now and then (a journey's Wording). The author's own fold wins once they toggle one.
   * `undefined` or empty: every section starts open, as on the form.
   */
  foldedSections?: ((node: ComponentNode) => readonly string[] | undefined) | undefined;
  /**
   * Ghost text for a text box the node leaves empty: what an unset property stands for — the
   * id a journey page is written under while its page id is blank. `undefined` keeps the
   * builder's own (the Data key's component id).
   */
  fieldPlaceholder?: ((node: ComponentNode, field: PropertyEditorField) => string | undefined) | undefined;
  /**
   * Boxes a node's inspector draws beyond what its definition declares, each in the section
   * `section` names (by id): what changes with the canvas rather than with the type — the
   * Journeys Step view's Wording box for the row of a Check answers step the author pressed.
   * Read each time the inspector is composed; the box's id must be unique among the node's.
   * Only the inspector's drawing and the draft's reading of it follow: the definition (what the
   * Languages workspace lists, what a draft is checked against) is not changed.
   */
  inspectorFields?:
    ((node: ComponentNode) => ReadonlyArray<{ section: string; field: PropertyEditorField }> | undefined) | undefined;
  /**
   * Ids a new node never takes although no node has them now: a journey's deleted pages, which
   * a route may still name, so a page added later is not the one it goes to. Read
   * each time an id is made (the palette's add, a drop from it).
   */
  reservedIds?: (() => Iterable<string>) | undefined;
  /**
   * Whether {@link BuilderController.renameId} rewrites the tree's rules that read the old id
   * (one undo step beside the rename; see there). Absent: it does. `false` for a tree whose
   * owner follows a rename into its rules itself (a journey designer's own nodes,
   * whose mode writes the follow-up as one step with its worked-out values).
   */
  renameFollowsRules?: boolean | undefined;
  /**
   * Configuration property paths whose value is a formula the tree's owner reads as a rule
   * (a PDF layout root's `when`, written through {@link BuilderController.setDraftProperty}
   * rather than `rules`). A draft that changes one to text the parser refuses is a
   * `rules:<path>` problem and held back at Save, as for `rules[key]`.
   */
  ruleTargets?: readonly string[] | undefined;
  /**
   * Ids something beside the tree already owns: the nodes a presentation holds of its own, which the Journeys mode claims for the form. A new node never takes one, and a
   * rename to one is refused with an {@link BuilderController.idError}. Read each time.
   */
  claimedIds?: (() => Iterable<string>) | undefined;
  /**
   * What a copy made by {@link BuilderController.duplicate} needs beyond its new ids, its data
   * keys and its rules re-pointed: called with the copy, every id in it already new, and the old
   * id → new id pairs, before it is placed, to change it in place. A journey designer gives a
   * copied page an id of its own and points a copied worked-out value at the copied fields.
   */
  copied?: ((copy: ComponentNode, renames: ReadonlyMap<string, string>) => void) | undefined;
  /**
   * What holds a claimed id, worded for its refusal ("a page of a journey"). Absent, or
   * `undefined` for the id: a page-only field of a journey.
   */
  claimedIdHolder?: ((id: string) => string | undefined) | undefined;
  /**
   * What a new node of `type` is numbered under (`<prefix>_<n>`), when not its type: a
   * journey's worked-out value (`journey-value`), whose type starts with the prefix
   * the designer keeps for its own nodes. `undefined` keeps the type. Read each time an id is
   * made (the palette's add, a drop from it).
   */
  idPrefix?: ((type: string) => string | undefined) | undefined;
  /**
   * What the canvas draws of the tree (drafts laid over), when not the tree itself: a journey's
   * copy whose nodes of its own carry no `rules`, so a rule the canvas would evaluate
   * against blank answers never hides a card. Everything else — the inspector, the outline, the
   * owner's own reads of {@link BuilderController.previewSnapshot} — sees the tree as it is.
   */
  canvasRoot?: ((root: ComponentNode) => ComponentNode) | undefined;
  /**
   * The canvas's own tree view, when the canvas draws a tree that is not the controller's (one
   * journey step, its root the page node and its nodes not the journey tree's). Set, the canvas
   * walks, marks drop zones from and names the selection by {@link BuilderController.canvasTreeView}:
   * the view the controller builds over {@link BuilderController.canvasSnapshot} with its own
   * resolver, locale, labeler and label sources, handed through this hook, which may prune it
   * (a placed form container's slots are the form's, not the step's) or name a node as the node
   * it stands for (`tools.viewOf`). `undefined` (every canvas but the step's): the canvas reads
   * {@link BuilderController.treeView} and {@link BuilderController.rootId}, as it always has.
   */
  canvasView?: ((view: NestedTreeNodeView, tools: CanvasViewTools) => NestedTreeNodeView) | undefined;
  /**
   * The journey page the canvas draws its tree as (one journey step in edit mode): handed to the
   * preview with the tree (`BuilderPreviewRuntime.setFormRoot`), so the renderer draws the page's
   * own heading, counter, Back and Continue. Called with {@link BuilderController.previewSnapshot}.
   * `undefined`, or a hook answering `undefined`: the tree is drawn as the whole form. Never saved.
   */
  canvasJourneyView?: ((root: ComponentNode) => JourneyView | undefined) | undefined;
  /**
   * A word on a drawn component's box, by drawn id, in the caller's words (one journey step's
   * journey-only field: "Not sent"). Called with {@link BuilderController.previewSnapshot} each
   * time the canvas builds its hooks. `undefined`: no tags (every canvas but the step's).
   */
  canvasTags?: ((root: ComponentNode) => ReadonlyMap<string, string>) | undefined;
  /**
   * What the page's own chrome on the canvas selects (one journey step's heading, counter, Back
   * and Continue: the page node), and the name its boxes carry. Called with
   * {@link BuilderController.previewSnapshot}. `undefined`, or a hook answering `undefined`: the
   * chrome is drawn unwrapped and selects nothing.
   */
  canvasRegionOwner?: ((root: ComponentNode) => CanvasRegionOwner | undefined) | undefined;
  /**
   * The drawn ids a click selects another for, and what it selects (a field inside a placed form
   * container -> the placement): drawn as part of that box, with no box of its own.
   * Called with {@link BuilderController.previewSnapshot}. `undefined`: every drawn id is its own.
   */
  canvasSelectTarget?: ((root: ComponentNode) => ReadonlyMap<string, string>) | undefined;
  /**
   * The step picker on the canvas bar (the Previous and Next buttons and the "Step 2 of 4 · name"
   * line) for a canvas that walks something the tree does not hold as a steps container: one
   * journey step at a time. Called each time the bar is drawn. `undefined`, or a hook answering
   * `undefined`: the bar's picker walks the steps container of the tree drawn, as it always has.
   */
  canvasStepper?: (() => CanvasStepper | undefined) | undefined;
  /**
   * The colour scheme the canvas draws in, for a controller drawing another's form (a journey's
   * Step view draws the form's sheet with the form's binding): read at each draw in place of
   * {@link BuilderController.canvasColorScheme}'s own answer, which follows the shell's scheme
   * only on the controller the shell gives it. `undefined`, or a hook answering `undefined`: the
   * controller's own.
   */
  canvasScheme?: (() => "light" | "dark" | undefined) | undefined;
  /**
   * What a slot a node's type does not declare takes, by the node's type (`ParentConstraints.
   * otherSlots`): a journey's own layouts — a grid's columns, a type the host does not define —
   * take only what a page-only layout may hold. `undefined`: anything.
   */
  otherSlots?: ((type: string) => Omit<SlotDefinition, "id"> | undefined) | undefined;
  /**
   * The most children a declared slot of a node of `type` may hold, read at each insert and
   * move, laid over the slot's own `max`, and what a refusal past it says: a journey's pages
   * and a page's routes, held to the caps the kernel refuses a definition past. `undefined`:
   * the slot as declared.
   */
  slotLimit?: ((type: string, slotId: string) => { max: number; message: string } | undefined) | undefined;
}

/**
 * Something the tree's owner says about a component that never holds its Save back (see
 * {@link BuilderControllerOptions.notes}): `target` is the property path of the box it is about
 * (`rules:<key>` for a rule on the Rules tab); absent, or naming no box the panel draws, the
 * note sits above the sections.
 */
export interface BuilderNote {
  target?: string | undefined;
  message: string;
  /** How much it matters; a note is advisory either way. Default `"warning"`. */
  severity?: "error" | "warning" | undefined;
  /**
   * The definition check's code when the note says what that check says (`component.limits.inverted`),
   * or another check's (`choice.options.open`, the agent check's `no-options`), so a reader that
   * lists that check's findings as well can list it once.
   */
  code?: string | undefined;
}

/** How the inspector draws a node's ID row; see {@link BuilderControllerOptions.idRow}. */
export interface BuilderIdRow {
  /** `edit`: the id box (the root is always read-only, having no parent to be re-seated in); `static`: text; `hidden`: no row. */
  mode: "edit" | "static" | "hidden";
  /** What a `static` row shows. Default: the node's id. */
  text?: string | undefined;
  /** What the row's "?" says. Default: the builder's own words about ids. */
  help?: string | undefined;
}

/**
 * A definition-level setting that something beside the tree owns — a builder mode's catalog
 * (the Journeys mode's "Opens as") — edited on the form root's draft like the form's
 * identity: {@link BuilderController.setDraftRootSetting} drafts a value, Save commits it
 * through `set`, Cancel forgets it, and the unsaved-changes prompt counts it. The owner's `set`
 * decides how the change enters the undo history.
 */
export interface BuilderRootSetting {
  /** Unique among the settings drafted on one controller. */
  id: string;
  /** The committed value, read live. */
  get(): string;
  /** Commits a value a Save found changed. */
  set(value: string): void;
}

/**
 * `"preview"` marks a change that restyled or repopulated the canvas without touching the
 * tree (a binding / dataSourceResolver swap via {@link BuilderController.setOptions}): the
 * canvas repaints on it like any other change, but a host must not treat it as an edit — its
 * `root` is the same tree, and rebuilding a runtime from it would wipe live form state.
 */
export type BuilderChangeReason = "init" | "add" | "move" | "remove" | "edit" | "select" | "preview";

/** What {@link BuilderController.add} seeds a new component with, beyond its type's default. */
export interface AddComponentInit {
  /** The id to create it under, when free and valid; otherwise the controller numbers it. */
  id?: string | undefined;
  /** Configuration laid over the type's default. */
  configuration?: Record<string, unknown> | undefined;
}

/**
 * One whole subtree for {@link BuilderController.insertComponents} to place: under `parentId`
 * (default: the root) in `slotId` (default: where a palette click would put it), at `index`
 * (default: the end of the slot as the entries before it left it).
 */
export interface InsertComponentEntry {
  node: ComponentNode;
  parentId?: string | undefined;
  slotId?: string | undefined;
  index?: number | undefined;
  /**
   * What a paste carries from another form: that form's translations for the
   * components of `node`'s subtree, as a map fragment keyed by their ids as they stand in `node`.
   * Only the languages this form declares and the texts the inserted subtree words are taken;
   * an entry that was stale in the clipboard stays stale.
   */
  translations?: FormTranslations | undefined;
}

export interface InsertComponentsOptions {
  /** Whether the first inserted component takes the selection (the default) or it stays put. */
  select?: "first" | "none";
  /**
   * New component id → the id whose translations it carries, for a copy made within this form
   * (a duplicate): the original keeps its own entries and the copy gets the same under its id,
   * in the same undo entry.
   */
  copiedFrom?: Readonly<Record<string, string>> | undefined;
}

/**
 * Something that holds a component's Save back, and where it is: `"id"` for its id, else the
 * property path of the box that holds the unusable value (`cssClass`, `dataKey`). A panel
 * draws the message under that box and leads the author there when Save is pressed.
 */
export interface BuilderProblem {
  target: "id" | (string & {});
  message: string;
}

/** What the page's own chrome on the canvas selects ({@link BuilderControllerOptions.canvasRegionOwner}). */
export interface CanvasRegionOwner {
  /** The node selected (a journey step's page node). */
  id: string;
  /** The accessible name of the chrome's boxes, worded by the caller ("Step 2 · How to reach you"). */
  label: string;
  /**
   * Called as a press on the chrome is about to select `id`: `"buttons"` for a region holding the
   * page's Continue, Submit or Back (marked `data-journey-continue` / `data-journey-back`, whatever
   * the binding drew), `"heading"` for the rest. The Journeys Step view opens the step's Wording
   * section for the first. `element` is the id of the drawn element inside the chrome the press
   * landed on, when it landed on one that has an id (a row of a Check answers step's list).
   */
  onPress?(part: "buttons" | "heading", element?: string): void;
}

/** The step the canvas bar's picker shows and walks ({@link BuilderControllerOptions.canvasStepper}). */
export interface CanvasStepper {
  /** Which step is shown, from 0. */
  index: number;
  /** How many steps there are. */
  total: number;
  /** The shown step's name, worded by the caller. */
  label: string;
  /** Shows the previous (-1) or the next (1) step. */
  go(delta: -1 | 1): void;
}

/** What {@link BuilderControllerOptions.canvasView} is handed beside the view. */
export interface CanvasViewTools {
  /** The tree the canvas root was made from: {@link BuilderController.previewSnapshot}, taken once for this view. */
  root: ComponentNode;
  /** `node`'s view as the controller builds its own ({@link BuilderController.treeView}): its slots' definitions, its label in the locale. */
  viewOf(node: ComponentNode): NestedTreeNodeView;
}

/** What an insert or a replace did: the ids it placed, or why it placed nothing. */
export interface InsertComponentsResult {
  ok: boolean;
  /** The top-level ids placed, in order; empty on a refusal. */
  ids: string[];
  /** Why nothing was placed. */
  error?: string;
}

/**
 * A slot a component may move to, from {@link BuilderController.moveTargets}: by the
 * rules a drop meets (`drag-drop/move-legality.ts`) plus a fixed node and a data-place clash.
 */
export interface BuilderMoveTarget {
  parentId: string;
  slotId: string;
  /** A journey page's own id when the parent is one; its node id stays internal. */
  pageId?: string;
  /** The outline's name for the parent (a journey page by its title). */
  label: string;
  /** The slot's name, when the parent has more than one slot that takes the component (a tab's label, a column). */
  slotLabel?: string;
  /** How deep the parent sits: 0 for the tree's root. */
  depth: number;
  /** What the slot holds already, the moving component left out, in order. */
  siblings: Array<{ id: string; label: string }>;
  /** The component's own position, when this is the slot it sits in. */
  current?: number;
}

/** What {@link BuilderController.moveToResult} did: whether it moved, and what it left empty. */
export interface BuilderMoveToResult {
  moved: boolean;
  /**
   * The container the component came out of when the move left it empty: a journey page by its
   * `pageId`, any other container by its component id. Empty otherwise, and on a refusal.
   */
  leftEmpty: string[];
}

/**
 * What the author was doing when the selection's unsaved edits held it back — see
 * {@link BuilderController.unsavedChangesPrompt}. The panel's wording follows it. `leave` is
 * the host's: switching away from the builder page, closing it (see {@link BuilderController.requestLeave}).
 */
export type HeldActionKind = "select" | "add" | "drop" | "leave" | "replace" | "remove" | "panel";

/**
 * A held action. `follow` gives the id a component has when the action runs for the id it had
 * when the action was held: the prompt's Save may rename the component the draft is of, and an
 * action aimed at it (a drop into it, a move of it) must land on it under its new id.
 */
export type HeldRun = (follow: (id: string) => string) => void;

/**
 * A selection-changing action the controller is holding until the author says what to do
 * with the selected component's unsaved edits.
 */
export interface UnsavedChangesPrompt {
  /** The component whose draft is in the way — the current selection — or, for a leave guard's edits, what the guard names. */
  componentId: string;
  action: HeldActionKind;
  /** Set when the edits are a {@link LeaveGuard}'s rather than a draft's: the guard's owner puts up the prompt, not the panels. */
  external?: LeaveGuardSubject;
}

/** The answer to an {@link UnsavedChangesPrompt}. */
export type UnsavedChangesDecision = "save" | "discard" | "stay";

/** How a leave guard's unsaved edits are named to the author. */
export interface LeaveGuardSubject {
  /** An id-like tag for them — a layout's id. */
  id: string;
  label: string;
  /** Save is refused (an unusable id, say): the prompt offers Keep editing and Discard only. */
  blocked: boolean;
}

/**
 * Unsaved edits kept outside the tree — a mode's own editor, such as the PDF designer's
 * template mapping — that leaving the builder must not walk past either. Once the tree's own
 * draft is clean, {@link BuilderController.requestLeave} asks the guard, holds the departure
 * while it has edits pending, and settles them through `save` or `discard` when the prompt is
 * answered. The prompt names no component, so the panels leave drawing it to the guard's owner.
 */
export interface LeaveGuard {
  pending(): boolean;
  subject(): LeaveGuardSubject;
  /** Saves the edits; `false` refuses, the edits stay, and the refusal shows where the owner shows it. */
  save(): boolean;
  discard(): void;
}

/** A rename as {@link BuilderChangeEvent.renamed} carries it, with the rules that followed and the formulas that could not. */
export interface BuilderRename {
  from: string;
  to: string;
  /**
   * The ids of the components whose rules were rewritten to read the new id (the renamed one among
   * them when its own rules read it), or the row key the rename moved: inside a grid's row
   * (`row.<key>`), or anywhere as a column of the section (`pluck(items, "<key>")`).
   */
  rules?: string[];
  /** Formulas that spell the old id but do not parse, left as written: the Logic diagnostics show them (see {@link BuilderController.renameNotes}). */
  unparsed?: BuilderRenameNote[];
  /**
   * Where the renamed component's data went when that is more than its id changing (`applicant.email` to
   * `applicant.mail`, `items[].sku` to `items[].code`), for a reference that reads answers by path (a PDF
   * template source) to follow by the move, not by the id. Absent when the data path is the id itself, which
   * `from` and `to` already say, and when the data stayed where it was (a component with a data key of its own).
   */
  dataPath?: ValuePathMove;
}

/** A rename an Undo or a Redo moved: the component now answers to `to` again ({@link BuilderChangeEvent.renameStepped}). */
export interface BuilderRenameStepped {
  from: string;
  to: string;
  by: "undo" | "redo";
}

/** One formula a rename could not follow: a rule of `componentId` the parser rejects while it spells the old id. */
export interface BuilderRenameNote {
  componentId: string;
  /** The rule's key: `visibleWhen`, `value` and the rest. */
  rule: string;
  from: string;
  to: string;
  /** The formula as it stands, unchanged. */
  formula: string;
}

/**
 * The net change to the form's languages since a baseline — the form as loaded, or as the host
 * last saved it: what a host keeping per-locale data of its own (a translation
 * catalog) must do to it when it saves the form. A rename chain is one move from the baseline
 * code to the code the form has now; an Undo takes its part back; a language removed and
 * brought back is no change at all.
 */
export interface LocaleChanges {
  /** Baseline codes the form no longer has under any code: drop everything held under them. */
  removed: string[];
  /**
   * Baseline codes the form now has under another code: move what is held under `from` to `to`.
   * Apply the removals first, then the moves as one simultaneous mapping (two codes may swap); a
   * moved entry replaces whatever the host held under `to`. A code both removed and a rename's
   * target means its old wording is dropped and the moved wording takes its place.
   */
  renamed: Array<{ from: string; to: string }>;
}

export interface BuilderChangeEvent {
  root: ComponentNode;
  selectedComponentId: string | undefined;
  reason: BuilderChangeReason;
  /**
   * Present only on the change that re-seated a component under a new id ({@link
   * BuilderController.renameId}, a Save of a drafted id among them). The tree's own rules that
   * read the old id are rewritten with it ({@link BuilderRename.rules}); whoever keeps
   * references of its own (a journey's pages and conditions; a PDF layout's
   * condition) follows them from here.
   */
  renamed?: BuilderRename;
  /**
   * Present only on the change an Undo or a Redo of a rename's history entry made: the component
   * is back under `to` (its id before the rename, after an Undo). The entry held the rename and
   * what followed it in the form's own documents (its rules, translations and scenarios, a PDF
   * layout's conditions and sources), which the step has already put back; whoever keeps
   * references of its own outside the form's history (a journey's pages) follows from here.
   */
  renameStepped?: BuilderRenameStepped;
  /**
   * Present on every change an Undo or a Redo made. A follow-up whose rewrite is a part of the
   * step's entry (a mode's, the scenarios') is already taken back or made again with it and
   * must not run again; only one that was dropped while the step was undone
   * ({@link BuilderController.followRename} answered false) runs on the Redo.
   */
  historyStep?: "undo" | "redo";
  /**
   * Present only on the change of an edit that moved where answers are stored (a data key, a
   * container's key or `scopeData`): each data-holding component's value path before
   * and after, `[]` for a collection's entries. The rules inside a grid row that read a moved row
   * key (`row.<key>`) are rewritten with it, in the same step of the history; whoever reads answers
   * by value path (the scenarios, a PDF layout's sources) follows from here, all moves as one map
   * (a path moves once, so two keys swapped stay swapped), and joins the step with
   * {@link BuilderController.followRename} given the first move. On the change of a rename saved
   * with a new data key, beside {@link renamed}: the moves the new id alone does not explain, each
   * from where the answer was before the Save. On the change an Undo of such a step made (with
   * {@link historyStep}), each move the other way round, as {@link renameStepped} names a rename's
   * ids; on the change a Redo of it made, the same moves again.
   */
  dataMoved?: ValuePathMove[];
  /**
   * Present only on the change that moved translations to a new id (translations are addressed by
   * id): a host keeping a catalog under the same addresses renames its entries with it. Every
   * kind of id is announced with its kind: a component id (`components`), a header or footer part
   * (`chrome`), a journey (`journeys`), a PDF layout (`pdf`), and the keys inside an owner (an
   * option's value, a journey page's id, a layout node's id) with their `owner` and `within`
   * ({@link RenamedTextId}).
   */
  renamedIds?: RenamedTextId[];
  /**
   * Present on an `edit` made under a control still being typed into (a formula box, see
   * {@link BuilderController.setDraftRules}'s `live`): the draft changed, but the author has not
   * left the box. A surface that mirrors the draft refreshes what it shows in place; the canvas
   * and anything else that rebuilds from the tree wait for the plain `edit` that follows when
   * the author leaves the box or saves.
   */
  live?: true;
}

export interface BuilderControllerEventMap {
  change: BuilderChangeEvent;
  selection: { selectedComponentId: string | undefined };
  mutation: BuilderMutationEvent;
  /** How the selection is drawn moved (its adapter, or what the surface answers for its type): see {@link BuilderController.drawingChanged}. */
  drawing: Record<string, never>;
}

export type Listener<T> = (event: T) => void;
