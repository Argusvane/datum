/**
 * The builder element's public types: its options, the detail of its change event, its layouts
 * and panels, and what a host hands it for files, saving, translations and an assistant. Apart
 * from the element so the modules that make up the shell can name them without reaching for
 * the element's own file, which re-exports every one.
 */
import type { ComponentDefinition, DataSourceSet, TranslationCatalog } from "../../../core/schema/contracts.js";
import type { ComponentNode, LocalizationConfiguration } from "../../../core/schema/types.js";
import type { ValuePathMove } from "../../formula/rename.js";
import type { DataSourceResolver } from "../../../render/core/component-options.js";
import type { AdapterEntry, LiveAssets, LiveBinding } from "../../../render/live/contract.js";
import type {
  BuilderChangeReason,
  BuilderComponentType,
  BuilderRenameStepped,
  BuilderBindingOption,
  FormIdentity,
  LocaleChanges,
  TranslatableText
} from "../../controller/builder-controller.js";
import type { HostValidationCode } from "../../property-editor/inspector-model.js";
import type { IconSet } from "../../../render/icons/icon-set.js";
import type { FormTranslations } from "../../../core/localization/translations.js";
import type { DatumBuilderCanvasElement } from "../builder-panels.js";

export type DatumBuilderComponentType = BuilderComponentType;

export interface DatumBuilderOptions {
  title?: string;
  componentTypes?: DatumBuilderComponentType[];
  initialRoot?: ComponentNode;
  componentDefinitions?: ComponentDefinition[];
  /**
   * The icon set the builder's chrome — the bar, the activity strip, the palette, the drag
   * grips — is drawn from. Unset, the default set: whatever the page registered
   * with `setDefaultIconSet`, else the engine's own drawings. A set's markup is trusted like a
   * theme's CSS; names it leaves out fall back to the engine's drawings.
   */
  icons?: IconSet | undefined;
  /** Locale used to resolve `LocalizedText` labels in the canvas and inspector. Defaults to `"en"`. */
  locale?: string;
  /**
   * The `FormDefinition.localization` of the form being edited — like `initialRoot`, an
   * *initial* value. The properties panel's Form selection edits it; read the authored
   * result back from the `localization` getter (or `controller.localization()`) on each
   * `builder-change` and persist it on the definition beside `root`. The bar's locale
   * switcher offers the locales it declares, under their labels.
   * Removing a language (in Languages) deletes its translations from the definition's
   * `translations` map in the same undo step. A host keeping per-locale data of its own (a
   * translation catalog) does not hear of removals and renames as they happen (Undo would then
   * lose its data): it reads the net change since the form was loaded or last saved when it
   * saves, from `localeChangesSinceSave()` or the `localeChanges` handed to `fileActions.save`,
   * applies it to its catalog, and the builder starts counting again from there.
   */
  localization?: LocalizationConfiguration | undefined;
  /**
   * The `FormDefinition.translations` of the form being edited — an *initial* value
   * like `localization`: the controller holds the map from then on, the Languages workspace edits
   * it, and the host reads the authored result back from `controller.translations()` on each
   * `builder-change` and persists it on the definition beside `root`.
   */
  translations?: FormTranslations | undefined;
  /**
   * The definition's `id`, `version` and `schemaVersion` — like `localization`, an *initial*
   * value the Form selection's Identity section edits; read the authored result back from
   * the `identity` getter on each `builder-change` and persist it on the definition. Leave
   * it out and the builder shows no Identity section: the identity stays the host's.
   */
  identity?: FormIdentity | undefined;
  /**
   * The design-system binding the canvas draws the form with — pass the same one (and the same
   * {@link assets}) the host's form element draws with, and the canvas matches it: a binding,
   * the id of one registered on the page (`registerBinding`), or nothing for Datum's own. A
   * design-system stylesheet that cannot be fetched draws the form element's alert in the
   * canvas's place.
   */
  binding?: LiveBinding | string | undefined;
  /** The design system's files, as the host serves them to its form element. */
  assets?: LiveAssets | undefined;
  /**
   * The bindings the View panel's picker offers (`"datum"` for Datum's own): choosing one draws
   * the canvas with it and emits `builder-binding-change` with its id. Nothing is written into
   * the form or its PDF layouts. With one entry or none there is no picker.
   */
  availableBindings?: BuilderBindingOption[];
  /**
   * Adapters by component type laid over the canvas's binding (`extendBinding`): how a tree of
   * the host's own types draws on the canvas. The designers set theirs on their own controllers.
   */
  canvasComponents?: Readonly<Record<string, AdapterEntry>> | undefined;
  /**
   * Lets the tree fix the sheet's width (see `BuilderControllerOptions.sheetWidth`): called
   * with the previewed root on every repaint, the CSS pixel width it returns sizes the form on
   * the sheet and puts the bar's width picker and the sheet's drag grips away. The PDF designer
   * sets it so the page previews at its paper width.
   */
  sheetWidth?: ((root: ComponentNode) => number | undefined) | undefined;
  /** Resolves `select` options in the canvas preview (see `BuilderControllerOptions`). */
  dataSourceResolver?: DataSourceResolver | undefined;
  /**
   * The host's wiring-time data sources (`defineDataSources`): previewed on the canvas ahead
   * of `dataSourceResolver`, and listed by the inspector's Data source picker.
   */
  dataSources?: DataSourceSet | undefined;
  /**
   * The host's cap on the rows a data grid or a repeating section may hold (see
   * `BuilderControllerOptions.rowsCap`): what the canvas, Try it and the form's tests run under.
   * A positive safe integer; absent, 500. Never written to the definition.
   */
  rowsCap?: number | undefined;
  /** Further source ids for the picker — ones registered on the runtime, which the builder cannot see. */
  dataSourceIds?: string[];
  /**
   * Validation codes the page knows about beyond the engine's own — the keys of its `messages`
   * catalog, the codes its server or sandboxed rules return — offered in the messages editor
   * after the engine's. A bare code, or `{ code, label }` for a hint on hover.
   */
  validationCodes?: HostValidationCode[];
}

export interface DatumBuilderChangeDetail {
  root: ComponentNode;
  selectedComponentId?: string | undefined;
  reason: BuilderChangeReason;
  /**
   * Only on the change that re-seated a component under a new id. The form's own
   * documents follow it in the rename's step of the history (its rules, translations and
   * scenarios, a PDF layout's conditions and sources when the PDF mode is up); a host keeping
   * references of its own outside the form follows them from here.
   */
  renamed?: { from: string; to: string; dataPath?: ValuePathMove };
  /**
   * Only on the change an Undo or a Redo of a rename made: the component answers to `to` again
   * (its old id, after an Undo). The step put back what followed the rename in the form's own
   * documents; a host that followed {@link renamed} in references of its own follows this too.
   */
  renameStepped?: BuilderRenameStepped;
  /**
   * Only on the change of an edit that moved where answers are stored (a data key, a container's
   * key or `scopeData`): each moved value path before and after, to be followed as one
   * map (a path moves once, so two keys swapped stay swapped) by a host reading answers by path.
   * The change an Undo of such an edit made carries each move the other way round (the answers
   * go back), and the change a Redo made carries the same moves again, both with
   * {@link historyStep}. The array is the host's own copy.
   */
  dataMoved?: readonly ValuePathMove[];
  /**
   * On every change an Undo or a Redo made, so a host can tell a redone {@link dataMoved} from a
   * new one: a move map applied twice undoes a swap. An Undo's {@link dataMoved} is the first
   * run's moves reversed, a Redo's is the first run's, so a host following the form applies each
   * change's map as it is told, once. A follower whose rewrite joined the step's own entry (the
   * shell's scenarios, a registered mode) skips these changes: the entry already puts its rewrite
   * back. Absent on every other change.
   */
  historyStep?: "undo" | "redo";
}

/**
 * How `<datum-builder>` lays out its chrome. `"page"` (the default) fills the window below
 * `--db-shell-top` (the height of a host's own app bar, zero by default), for a builder that
 * *is* the page; `"contained"` fills the element's own box, for a builder embedded in a page
 * that has other things on it — the host sizes the element (a height, or a flex/grid cell) and
 * everything, canvas scrolling included, stays within it. Set through the `layout` attribute
 * or property.
 */
export type DatumBuilderLayout = "page" | "contained";

/** The panels the activity strip opens, one at a time, beside the canvas. */
/**
 * The panels the activity strip opens, one at a time, beside the canvas. A host's own panel
 * is any other id: it names it on its `slot="strip"` item and on the `slot="panel"` element
 * that goes with it, and the shell opens the one for the other.
 */
export type DatumBuilderPanel =
  "form" | "chrome" | "components" | "fields" | "outline" | "variables" | "tests" | "view" | "settings" | (string & {});

/**
 * What a host's {@link DatumBuilderElement.translationsSource} answers: the catalog
 * it hands the runtime, so the Languages workspace can say which texts the page overrides. The
 * builder only reads it; the host's catalog is the host's to edit.
 */
export interface TranslationsCatalogSource {
  /** The host's translation catalog: what it currently hands the runtime. */
  catalog: TranslationCatalog;
}

/** A form file the author chose with the bar's Open button: its name and its text. */
export interface BuilderFormFile {
  name: string;
  text: string;
}

/**
 * The bar's file actions: New, Open and Download, each a button on the bar only when the host
 * supplies it (see {@link DatumBuilderElement.fileActions}). The builder does the asking —
 * the unsaved-edits guard, the confirmation, the file picker, the save as a download — and the
 * host does what only it knows: what an empty form is, whether a file is a form, and the whole
 * definition to save.
 */
export interface BuilderFileActions {
  /** Put an empty form in place of this one. */
  new?: () => void;
  /** Check a chosen file; return the step that puts it in place, or throw (reject) with a message to refuse it. */
  open?: (file: BuilderFormFile) => (() => void) | Promise<() => void>;
  /** The form as a file to save. */
  download?: () => { name: string; text: string; type?: string };
  /**
   * Save the form where the host keeps it: the file menu's Save, and Ctrl/Cmd+S in
   * the builder. The builder asks about unapplied edits first, then calls it; while a returned
   * promise (any thenable, an iframe's or a library's too) is pending the item says so, and a
   * rejection's message shows beside the menu.
   * It is handed the languages changed since the form was loaded or last saved, for a host
   * keeping a translation catalog to apply (see {@link BuilderSaveContext}); once the save
   * succeeds they count from there.
   */
  save?: (context: BuilderSaveContext) => void | PromiseLike<void>;
  /** Save's name in the menu; "Save" unless given (say "Save draft"). */
  saveLabel?: string;
  /**
   * Whether the form as the host holds it has nothing a New would lose — say no PDF layouts
   * or journeys of the author's making — so New may go ahead without asking. Consulted only
   * when the builder's own check (no components, no root settings, no languages) passes;
   * unset, that check decides alone.
   */
  isEmpty?: () => boolean;
}

/** What the builder hands the host's {@link BuilderFileActions.save}. */
export interface BuilderSaveContext {
  /**
   * The net change to the form's languages since it was loaded or last saved: a
   * host keeping per-locale data of its own (a translation catalog) drops what it holds under
   * `removed` and moves what it holds under each `renamed.from` to `to` — then saves. Undo before
   * a save loses nothing, because nothing is announced before it.
   */
  localeChanges: LocaleChanges;
  /**
   * `"agent"` when a browser assistant asked for the save, so a host can log
   * who asked; absent when the person did (the File menu, Ctrl/Cmd+S, the command palette).
   */
  trigger?: "agent";
}

/** The `builder-file-action` event's detail: which file action completed, and the file's name when there is one. */
export interface BuilderFileActionDetail {
  action: "new" | "open" | "download" | "save";
  name?: string;
  /** On `save`, when the languages changed since the form was loaded or last saved: what the save was handed (see {@link BuilderSaveContext}). */
  localeChanges?: LocaleChanges;
  /** On `save`, `"agent"` when a browser assistant asked for it (see {@link BuilderSaveContext.trigger}). */
  trigger?: "agent";
}

/**
 * How a save a browser assistant asked for ended:
 * `saved` (with the languages changed since the last save, when any were); `no-save` when the host
 * lends no Save; `busy` while a save runs; `held` while something the person has not answered is
 * in the way (an unsaved-changes prompt up, a draft on the selection or the form root, an editor
 * outside the tree holding edits), which the agent's path never asks about itself; `failed` with
 * the host's own words when its save threw or rejected.
 */
export type BuilderSaveOutcome =
  | { status: "saved"; localeChanges?: LocaleChanges }
  | { status: "no-save" }
  | { status: "busy" }
  | { status: "held"; reason: "prompt" | "draft" | "leave-guard"; componentId?: string }
  | { status: "failed"; message: string };

/**
 * The canvas's Try it seams as {@link DatumBuilderElement.agentTryParts}
 * hands them to the builder agent's element host: each is the canvas member of the same name,
 * reached on the canvas the shell has at the time of the call (`onTrySubmit` hears the canvas's
 * `builder-try-submit` on the shell, so it outlives a rebuilt canvas).
 *
 * @internal
 */
export type BuilderAgentTryParts = Pick<
  DatumBuilderCanvasElement,
  | "triedRuntime"
  | "agentTryCheck"
  | "agentTrySubmit"
  | "quietTriedPageFocus"
  | "focusedTriedPath"
  | "tryReady"
  | "tryPageIdOf"
  | "tryNodeIdOf"
  | "tryRecording"
  | "tryShowing"
  | "tryServerChecks"
  | "onTrySubmit"
  | "tryChunkState"
>;

/**
 * What the Languages surface draws its rows from beyond the form's controller
 * ({@link DatumBuilderElement.agentLanguageInputs}): the journeys' and the PDF layouts' texts, the
 * host's catalog when it lends one, and the designer sides whose texts the form holds but cannot
 * be listed because their mode is not on the page. The header and footer texts are the
 * controller's own.
 *
 * @internal
 */
export interface BuilderAgentLanguageInputs {
  extraTexts: TranslatableText[];
  pdfTexts: TranslatableText[];
  catalog?: TranslationCatalog;
  notLoaded: Array<"journeys" | "pdf">;
}
