// The render component model's types: the model of one component as every renderer reads it,
// its rows, notices, picture and files, the layout and slots of a container, and the context the
// models are built with (component-model.ts). component-model.ts re-exports every one of them.
import type { ComponentNode } from "../../core/schema/types.js";
import type { FormError } from "../../core/errors/form-error.js";
import type { TranslationCatalog } from "../../core/schema/contracts.js";
import type { EffectiveNodeState } from "../../core/state/effective-state.js";
import type { AccessibilityOptions, AccessibilitySemantics } from "../../core/accessibility/accessibility-semantics.js";
import type { FormTranslations } from "../../core/localization/translations.js";
import type { ButtonSignature, ButtonSize, ButtonVariant } from "../../core/schema/button.js";
import type { FileAttachment, FileUploadConfiguration } from "../../core/schema/file-upload.js";
import type { InputMode } from "../../core/schema/control-hints.js";
import type { ComponentOptionState } from "./component-options.js";
import type { ErrorWordingSources } from "./error-wording.js";

export interface LayoutSpec {
  /** `stack` = one item per row (default). `grid` = several per row. */
  kind: "stack" | "grid";
  /** Column count for `grid` (from `configuration.columns`, default 2). */
  columns?: number;
}

export interface RenderComponentModel {
  id: string;
  type: string;
  /**
   * Where this component's value lives in form state: its own segment (its data key, else its
   * id), prefixed by the segment of every data-scoping `container` above it — see
   * `core/tree/data-scope.ts`. State is a flat map keyed by this path. Rules, errors and
   * selection all still address the component by `id`; only the datum moves.
   */
  valuePath: string;
  /**
   * For a component inside a repeating section: its key within one entry of the section
   * (`sku`, or `address.city` under a data-scoping container in the entry), which is how an
   * entry's row object and a PDF's `{{$row.…}}` name it. Absent outside a section.
   */
  rowKey?: string;
  /**
   * The source node. Carried by reference so a component-supplied renderer can read its own
   * `configuration` — everything else here is the engine's resolved view of it, which cannot
   * anticipate what a custom component type needs.
   */
  node: ComponentNode;
  label: string;
  description: string | undefined;
  /** Ghost text for an empty control (`configuration.placeholder`), resolved for the locale. */
  placeholder: string | undefined;
  /**
   * What flanks a single-line box (`configuration.prefix` / `suffix`), resolved for
   * the locale: a currency sign, a unit. Decorative in the markup (`aria-hidden`), so the
   * label or description carries the unit for assistive technology. Optional keys, so a
   * hand-built model for a renderer test needs neither.
   */
  prefix?: string | undefined;
  suffix?: string | undefined;
  /** Short help (`configuration.tooltip`), resolved for the locale. */
  tooltip: string | undefined;
  /**
   * `configuration.pattern` — the regular expression the value must match, source text only.
   * Present here so the markup can hint it to the browser; the authoritative check is the
   * `field-constraints` validation stage, which runs on every runtime.
   */
  pattern: string | undefined;
  /**
   * `configuration.minLength` / `maxLength`, read by the same rules the `field-constraints`
   * stage enforces them under (`core/schema/length-limits.ts`) — so the `minlength` hint the
   * markup emits never promises something the check will not keep. The markup writes no
   * `maxlength`: the browser would count it in code units, the check counts code points.
   */
  minLength: number | undefined;
  maxLength: number | undefined;
  /**
   * Draw the character count under a text or textarea control (`configuration.characterCount`
   * beside a `maxLength`), in code points as the `field-constraints` stage counts,
   * so the person can see how far over the limit a pasted answer runs; the stage still refuses
   * it. Optional, so a hand-built model for a renderer test needs none.
   */
  characterCount?: boolean;
  /**
   * The browser hints a text control carries (`configuration.autocomplete` / `inputmode` /
   * `spellcheck`, see `core/schema/control-hints.ts`), each absent when not authored or
   * malformed. Optional keys, so a hand-built model for a renderer test needs none of them.
   */
  autocomplete?: string | undefined;
  inputMode?: InputMode | undefined;
  spellcheck?: boolean | undefined;
  /** Author-supplied classes (`configuration.cssClass`), reduced to valid tokens. */
  classNames: string[];
  /**
   * Render the label visually hidden. It stays the control's accessible name, so this is a
   * presentation choice rather than a way to drop the label.
   */
  hideLabel: boolean;
  value: unknown;
  /**
   * An async validation stage that declares this field's value path is running
   * (`FormState.validation.pending`): the answer is being checked. Absent otherwise, and on a
   * hand-built model.
   */
  pending?: true;
  visible: boolean;
  /** Switched off: by the field's own configuration, a rule or an ancestor (see `FieldLocking`). */
  disabled: boolean;
  /**
   * Shows an answer it will not take: by configuration, a rule, an ancestor, a worked-out value,
   * or the render mode (see {@link lockedByMode}). Independent of {@link disabled}.
   */
  readOnly: boolean;
  /** The render mode (readonly, pdf) is what makes the field read-only; `false` while interactive. Optional, so a hand-built model needs none. */
  lockedByMode?: boolean;
  /** Every error and warning raised on the field, as the runtime reported them. */
  errors: FormError[];
  /** The errors that block the form (severity `error`): what makes the field invalid and what the summary lists. */
  blockingErrors: FormError[];
  /**
   * The blocking errors worded for the form's language, one per entry of {@link blockingErrors}
   * in the same order: the field's catalog over its containers', the page's, then the engine's. Optional, so a hand-built model for a renderer test needs none.
   */
  errorMessages?: string[];
  /** The warnings and info messages on the field, worded; never blocking and never in the summary. */
  notices?: RenderNotice[];
  accessibility: AccessibilitySemantics;
  optionState: ComponentOptionState;
  /** Parent component id (undefined for the form root). */
  parentId: string | undefined;
  /**
   * The parent slot this node occupies (undefined for the form root). Carried so a renderer
   * can address a drop target as `{ parentId, slotId }` without re-walking the source tree.
   */
  slotId: string | undefined;
  /** Depth from the root (root = 0). */
  depth: number;
  /**
   * Ancestor layout-container ids, outermost first, that this node renders inside.
   * Non-layout containers are not included, so their children still stack.
   */
  containerPath: string[];
  /** The layout this node imposes on its own children (`stack` unless it is a layout container). */
  layout: LayoutSpec;
  /** `layout.kind !== "stack"`. */
  isLayoutContainer: boolean;
  /**
   * For a `button` component, its configured action (see `core/schema/button.ts`);
   * `undefined` for every other type, and for a button with no action configured yet.
   */
  buttonAction: string | undefined;
  /** For a `button`, its emphasis and size. `undefined` means the theme's default. */
  buttonVariant: ButtonVariant | undefined;
  buttonSize: ButtonSize | undefined;
  /** For a `button`, how its submit is signed; `undefined` for an unsigned submit and every other type. */
  buttonSignature: ButtonSignature | undefined;
  /**
   * For an `html` component, its authored content — localized and already run through
   * {@link sanitizeStaticHtml}. Sanitizing here rather than in the markup means every render
   * surface gets the same safe string, and no caller can forget to ask for it.
   */
  staticHtml: string | undefined;
  /**
   * For an `image` component, the picture to show: the URL already checked by
   * `readImageConfiguration` (unsafe reads as none), the alternative text resolved for the
   * locale, and any fixed size. `undefined` for every other type.
   */
  image: RenderImageModel | undefined;
  /**
   * For a `file` component, its configuration as `readFileUploadConfiguration` reads it and
   * the attachments its value holds — resolved here so the markup lists names and sizes
   * without re-deriving the value's shape. `undefined` for every other type.
   */
  file: RenderFileModel | undefined;
  /**
   * The read-only copy of a form field that a running presentation works out from the person's
   * answers (a `journey-value`): drawn read-only whatever its state says, with a line
   * saying where the value comes from (the `workedOut` form text, described to the control as
   * {@link workedOutNoteId}). Optional, so a hand-built model needs none.
   */
  workedOut?: boolean;
  /**
   * For a model drawn inside one row of a collection-bound container (a data grid, a repeating
   * section): which row. Its `valuePath` is then the entry's (`items[1].sku`) and its
   * accessibility ids carry the path, so every row's controls are distinct elements. Absent on
   * every other model, the template children included.
   */
  row?: RenderRowScope | undefined;
  /**
   * For a collection-bound container: its rows, each the models of its children as
   * drawn at that entry. The container's children in the flat model list stay the row's
   * template (their own ids, their bare paths), which the builder's canvas draws; the live form
   * draws these. Absent on every other model, and on a collection-bound container inside
   * another's template, which is drawn as a plain group of the outer row.
   */
  rows?: RenderCollectionRows | undefined;
}

/** A non-blocking message on a field (a warning or info), worded for the form's language. */
export interface RenderNotice {
  code: string;
  severity: "warning" | "info";
  message: string;
}

/** Where a row-drawn model sits: the collection, the entry, and the container that owns them. */
export interface RenderRowScope {
  /** Where the entries live (`collection.collectionPath`, else the container's id). */
  collectionPath: string;
  /** The entry's position, 0-based. */
  index: number;
  /** The collection-bound container's component id. */
  ownerId: string;
  /**
   * The entry's stable identity (`FormRuntime.entryKeys`): it stays with the entry when rows
   * are added, removed or moved, where `index` changes. Absent when the model was built
   * without a runtime's keys (a hand-built request).
   */
  rowKey?: string | undefined;
}

/** A collection-bound container's rows as drawn. */
export interface RenderCollectionRows {
  collectionPath: string;
  /**
   * Each row's models, in document order: `entries[i]` holds every descendant of the
   * container drawn at entry `i`, its first-level children parented on the container itself.
   */
  entries: RenderComponentModel[][];
}

export interface RenderImageModel {
  src: string | undefined;
  alt: string;
  width: number | undefined;
  height: number | undefined;
}

export interface RenderFileModel extends FileUploadConfiguration {
  attachments: FileAttachment[];
}

export interface ContainerDescriptor {
  type: string;
  layout: LayoutSpec;
  /**
   * The node's declared slot ids, in authored order — including slots that hold no children.
   * A renderer that draws per-slot affordances (the builder's drop zones) needs the empty
   * ones too, and they are invisible in the flat model list.
   */
  slotIds: string[];
}

/**
 * Per-render inputs beyond the raw tree + state: effective semantic state, requiredness,
 * grouped errors, and accessibility options. All optional so lower layers / tests can
 * still build models from configuration alone.
 */
export interface RenderModelContext {
  readOnlyByMode: boolean;
  effectiveStates?: ReadonlyMap<string, EffectiveNodeState> | undefined;
  /**
   * Per-component requiredness from the runtime (`requiredMap`): `required` OR `requiredWhen`. The marker shows when this says so or the static tick is set.
   */
  requiredByComponent?: ReadonlyMap<string, boolean> | undefined;
  /**
   * A node's state in one entry of a collection-bound container (`entry` the entry's key prefix,
   * `items[1]`), where its rules are read per entry (`FormRuntime.rowState`): a row's model is
   * drawn by it in place of {@link effectiveStates}. `undefined` where the node's state is the
   * same in every entry.
   */
  rowStateOf?: ((entry: string, componentId: string) => EffectiveNodeState | undefined) | undefined;
  /** A field's requiredness in one entry (`FormRuntime.rowRequired`), in place of {@link requiredByComponent}. */
  rowRequiredOf?: ((entry: string, componentId: string) => boolean | undefined) | undefined;
  errorsByComponent?: ReadonlyMap<string, FormError[]> | undefined;
  accessibilityOptions?: AccessibilityOptions | undefined;
  /** The page's message catalog and form texts the errors are worded from; the definition's own wording applies without it. */
  wording?: ErrorWordingSources | undefined;
  /** The language the form's texts are shown in. Defaults to `"en"`. */
  locale?: string | undefined;
  /** The definition's own translations (`FormDefinition.translations`), if any. */
  translations?: FormTranslations | undefined;
  /** Host-supplied translations (`FormRuntimeDependencies.translationCatalog`), if any; an entry there wins over the map's. */
  translationCatalog?: TranslationCatalog | undefined;
  /**
   * Where the answers of some components live when the tree's own path builder would say
   * otherwise: a running presentation's nodes, as the runtime answers for them
   * (`FormRuntime.presentationValuePathOf`) — an alias at the value path of the form field it
   * fills, a worked-out value's copy at the one it shows, any other own field at its `@` key.
   * The model reads and writes there. Absent, every path is the tree's.
   */
  valuePathOverrides?: ReadonlyMap<string, string> | undefined;
  /**
   * The components drawn as a worked-out value's read-only copy: the nodes of a
   * running presentation's `journey-value` entries. Their models are read-only whatever their
   * state says, and carry {@link RenderComponentModel.workedOut}.
   */
  workedOutComponents?: ReadonlySet<string> | undefined;
  /** The stable key of each collection's entries by collection path (`FormRuntime.entryKeysByCollection`); a row model carries its entry's as `row.rowKey`. */
  entryKeys?: ReadonlyMap<string, readonly string[]> | undefined;
  /** The most rows a collection may hold (`FormRuntime.rowsCap`): no more entries are drawn. Absent, 500. */
  rowsCap?: number | undefined;
  /** The engine type each plugin's or design system's type is drawn as: a type mapped to `file` holds files, one mapped to a text box counts its characters. */
  kinds?: Readonly<Record<string, string>> | undefined;
}
