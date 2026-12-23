/**
 * What the live renderer's draw loop (`mount.ts`) takes and gives: what it needs of the runtime,
 * the regions and the contexts its features are handed, a feature itself, the builder canvas's
 * hooks, the mount's options and the mounted form. Types and the regions' list only (`mount.ts`
 * re-exports them).
 */
import type { EventBus } from "../../core/events/event-bus.js";
import type { FormTextCatalog } from "../../core/localization/form-texts.js";
import type { ValidationMessageCatalog } from "../../core/localization/validation-messages.js";
import type { DataSourceSet } from "../../core/schema/contracts.js";
import type { ErrorPresentationConfiguration } from "../core/render-contracts.js";
import type { RenderComponentModel } from "../core/component-model.js";
import type { JourneyRenderKit } from "../core/journey-render-kit.js";
import type {
  PresentationField,
  PresentationGroup,
  PresentationNode,
  PresentationReveal,
  PresentationTree
} from "../core/presentation-tree.js";
import type { RenderOutput } from "../core/render-orchestrator.js";
import type { RenderableRuntime } from "../core/runtime-render-bridge.js";
import type { DrawingCapabilityId } from "../../registry/capabilities/drawing-capabilities.js";
import type {
  Adapter,
  AdapterKind,
  AdapterSource,
  BindingErrorDetail,
  DateParts,
  DesignSystemSideEffect,
  FieldAdapter,
  FieldEvents,
  FieldState,
  fieldCapabilitiesOf,
  FormBusy,
  FormDrawState,
  GroupItem,
  GroupState,
  LiveAssets,
  LiveBinding,
  LiveMode,
  ResolvedAdapter,
  View,
  Words
} from "./contract.js";
import type { TemplateResult } from "./lit.js";

// ── What the renderer needs of the runtime ─────────────────────────────────────────────────

/** What the renderer needs of the engine's runtime; `FormRuntime` is one. */
export interface LiveRuntime extends RenderableRuntime {
  events(): EventBus;
  /** The definition, for its `kinds` map. */
  definition?(): { kinds?: Readonly<Record<string, string>> | undefined };
  setValue(path: string, value: unknown, options?: { interim?: boolean }): void;
  /** Records what the control knows that the stored value cannot say: a number box holding unreadable text. */
  setInputState?(path: string, state: { readonly badInput?: boolean } | undefined): void;
  commitValue?(path: string): void;
  /** Checks one answer as it is left; the runtime decides whether this commit checks at all (`validateOn`). */
  validatePath?(path: string): Promise<unknown>;
  /** Checks the whole form: what Enter in a form's one text box does (the browser's implicit submission). */
  validate?(): Promise<unknown>;
  /** Composes a date from its typed parts, writes it and records what a date typed in part lacks. */
  setDateParts?(
    path: string,
    parts: { readonly year?: string; readonly month?: string; readonly day?: string },
    options?: { interim?: boolean }
  ): string;
  /** Each data grid's row bounds as its formulas came to. */
  dataGridRowBounds?(): Readonly<Record<string, { minRows: number; maxRows: number | undefined }>>;
  /** The most rows a collection may hold (`FormRuntime.rowsCap`): what Add is disabled at. Absent, 500. */
  rowsCap?(): number;
}

// ── Extension points ───────────────────────────────────────────────────────────────────────

/** The places around the body a feature may fill, in drawn order. */
export const FORM_REGIONS = [
  "alerts",
  "header",
  "languages",
  "summary-top",
  "page-header",
  "page-actions",
  "summary-bottom",
  "footer",
  "live"
] as const;
export type FormRegion = (typeof FORM_REGIONS)[number];

/** Every node the renderer draws but a field. */
export type ContainerNode = Exclude<PresentationNode, PresentationField>;

/** A field as one draw resolved it. */
export interface DrawnField {
  key: string;
  node: PresentationField;
  state: FieldState;
  /** Absent for a type nothing draws (the renderer's note stands in). */
  adapter: FieldAdapter | undefined;
  from: AdapterSource | "renderer";
  /** The type the adapter is registered under. */
  via: string;
}

/** What one draw did, for the features that act after it (focus, announcements). */
export interface DrawReport {
  /** 1 for the first draw. */
  draw: number;
  added: readonly string[];
  removed: readonly string[];
  updated: readonly string[];
  output: RenderOutput;
  tree: PresentationTree;
}

/** One hook call, as `trace` hears it. */
export interface TraceEntry {
  hook: "select" | "render" | "template" | "after" | "ready" | "connect" | "disconnect" | "focus" | "unmount";
  id?: string | undefined;
  t: number;
}

/** What the renderer gives every feature for the life of the mount. */
export interface LiveContext {
  readonly root: ShadowRoot;
  readonly runtime: LiveRuntime;
  readonly binding: LiveBinding;
  /** The Datum binding the fallbacks come from (the binding itself when drawing Datum's own). */
  readonly datum: LiveBinding;
  readonly mode: LiveMode;
  readonly options: Readonly<LiveMountOptions>;
  mounted(): boolean;
  /** The form element, once drawn. */
  form(): HTMLFormElement | null;
  /** The last output drawn, and its fold. */
  output(): RenderOutput | undefined;
  tree(): PresentationTree | undefined;
  /** The fields of the last draw, in drawn order. */
  fields(): readonly DrawnField[];
  field(key: string): DrawnField | undefined;
  wrapperOf(key: string): HTMLElement | undefined;
  /** Draws the last output again, now: for renderer state that changed (a tab chosen) where no answer did. */
  redraw(): void;
  /** Asks the runtime for a new output and draws it (coalesced with any change already asked for). */
  request(): void;
  /** Resolves once every change asked for so far is drawn and its new fields are ready. */
  updated(): Promise<void>;
  /** Dispatches `type` on the shadow root's host (bubbling, composed), while mounted. */
  emit(type: string, detail?: unknown): void;
  /** Reports a binding problem: `datum-binding-error` and the console. */
  error(detail: BindingErrorDetail): void;
  /** Says `message` on the console once per `key`. */
  warnOnce(key: string, message: string): void;
  /** Records what the form uses that the binding does not draw (`unsupported()`), once. */
  report(entry: string): void;
  /**
   * Records, once each, the capabilities a node uses (`used`) that the adapter drawing it answers
   * `none`: `<id>: <capability>` in `unsupported()` and a warning. What every container feature
   * calls once its adapter is chosen, as the renderer does for fields.
   */
  reportCapabilities(
    id: string,
    adapter: Pick<Adapter, "capabilities"> | undefined,
    used: readonly DrawingCapabilityId[]
  ): void;
  /** Says which adapter drew a container this draw (`LiveForm.adapterOf`): a feature that draws a container kind records its own. */
  recordAdapter(key: string, entry: { from: AdapterSource | "renderer"; via: string; name?: string }): void;
  /** Runs a synchronous hook: a throw is reported once per hook and id, and `undefined` comes back. */
  call<T>(hook: string, id: string | undefined, run: () => T): T | undefined;
  /** The lookup chain (contract.ts `resolveAdapter`) over this mount's binding and Datum's. */
  resolve<A extends Adapter>(
    kind: A["kind"],
    type: string,
    base: string,
    state?: unknown
  ): ResolvedAdapter<A> | undefined;
  /** Opens what hides the field (tabs, steps) and focuses it; `false` when the field is not drawn. */
  focusField(key: string): boolean;
  /** Focuses `element` and checks the deep active element landed inside `within` (default: the element). */
  focusElement(element: HTMLElement, within?: HTMLElement): boolean;
  /** Marks the form busy with `kind` (a module's navigation) or not. */
  setBusy(kind: FormBusy, on: boolean): void;
  /** The form's busy state as the next draw will see it. */
  busy(): FormBusy | undefined;
  /** Whether the form is drawn for printing: every paged container (steps, tabs) draws all its panels. */
  printing(): boolean;
  /**
   * Draws the form for printing (or back), at once. The renderer calls it around the page's own
   * print (the window's `beforeprint` and `afterprint`), unless the mount's `browserPrint` is `false`.
   */
  setPrinting(on: boolean): void;
  /**
   * Takes the person to the first blocking error after a check that found some: the first
   * feature that owns error focus (`LiveFeature.focusErrors`) answers `true`, else the first
   * field in error takes focus, whatever step or tab hides it. `false` when nothing was in error.
   */
  focusErrors(): boolean;
  /**
   * Commits every answer still being typed, as if each field had been left. A move
   * the browser would not report as a change (Enter on a journey page) calls it first.
   */
  settleInput(): void;
  /** State a feature keeps for the life of the mount, made once. */
  memory<T>(owner: string, make: () => T): T;
  /** What was typed into a date's boxes, while the store still holds the answer it composed to. */
  typedParts(key: string, stored: string): DateParts | undefined;
  trace(hook: TraceEntry["hook"], id?: string): void;
}

/** What one draw gives the features it calls. */
export interface DrawContext {
  readonly live: LiveContext;
  readonly output: RenderOutput;
  readonly tree: PresentationTree;
  readonly form: FormDrawState;
  readonly words: Words;
  /** The `kinds` map the form is drawn with: the definition's, over the binding's own (`drawingKindsOf`). */
  readonly kinds: Readonly<Record<string, string>> | undefined;
  /** Draws nodes keyed: fields in their wrappers with their hooks, containers through their adapters. */
  nodes(nodes: readonly PresentationNode[]): TemplateResult;
  /** The same nodes, each drawn on its own and keyed (a list draws one item per child). `nodes` is these, keyed. */
  items(nodes: readonly PresentationNode[]): readonly GroupItem[];
  /**
   * A container's content in its wrapper: the DOM contract (`data-container-id`, `data-kind`), an
   * optional key handler, and `data-fallback` when `fallback` says Datum's adapter drew it inside
   * another binding (the binding's `fallbackTokens` apply under it).
   */
  container(
    node: ContainerNode,
    base: string,
    content: View,
    onKeydown?: (event: KeyboardEvent) => void,
    fallback?: boolean
  ): TemplateResult;
  /**
   * A region's drawing by one of Datum's hooks inside another binding (a journey page's heading,
   * the receipt), in an element that lays nothing out and carries `data-fallback`, so the
   * binding's `fallbackTokens` tint it. The view as it is when the binding is Datum's own.
   */
  fallback(view: View): View;
  /** A group-shaped container's own words (its legend, hint, level, classes), with its slots drawn. */
  groupState(node: PresentationGroup, slots: GroupState["slots"]): GroupState;
}

/** What a feature adds to the form element itself. */
export interface FormDecor {
  classes?: readonly string[];
  attributes?: Readonly<Record<string, string>>;
}

/**
 * A module of the renderer. Every member is optional; the renderer calls them in `features`
 * order. A feature never edits another's output: it adds to the state, wraps the events, draws a
 * container kind or fills a region.
 */
export interface LiveFeature {
  readonly id: string;
  /**
   * Before the first draw (adopt the host's sheets, load scripts). A rejection fails the mount: an
   * alert takes the form's place. What it returns is its cleanup, run on unmount (at once when the
   * form was unmounted while it was preparing).
   */
  prepare?(live: LiveContext): void | (() => void) | Promise<void | (() => void)>;
  /** Once, before the first draw and after every `prepare`: listeners, runtime subscriptions. Returns its cleanup, run on unmount. */
  start?(live: LiveContext): void | (() => void);
  /** Adds to a field's state (per-kind state, a degraded capability folded in, a row's label hidden). */
  fieldState?(state: FieldState, node: PresentationField, draw: DrawContext): FieldState | void;
  /** Wraps a field's events (a list of choices to Datum's object of booleans, files). The renderer's write guard wraps the result. */
  fieldEvents?(on: FieldEvents, state: FieldState, node: PresentationField, draw: DrawContext): FieldEvents | void;
  /**
   * Draws something the renderer owns inside the field's wrapper, after the adapter's drawing
   * (the note under a field whose data source has not answered). Every feature's answer is drawn,
   * in `features` order. It is not part of the adapter's template, so a binding never sees it.
   */
  fieldExtra?(state: FieldState, node: PresentationField, draw: DrawContext): View | undefined;
  /** Draws a container kind (tabs, grid, steps, page); the first feature answering wins. */
  drawNode?(node: ContainerNode, draw: DrawContext): View | undefined;
  /** Fills a region of the form. */
  region?(region: FormRegion, draw: DrawContext): View | undefined;
  /** Opens what hides a node (a tab, a step); `true` when it changed what shows. */
  reveal?(steps: readonly PresentationReveal[], live: LiveContext): boolean;
  /** Classes and attributes on the form element itself (a frame around the form); every feature's are applied. */
  formDecor?(draw: DrawContext): FormDecor | undefined;
  /** Owns where focus goes when a check found errors (the summary); `true` when it took focus. The first feature answering `true` wins. */
  focusErrors?(live: LiveContext): boolean;
  /**
   * Takes focus for a first error whose owner is not a field (a data grid's own error, a cell
   * error no row owns): `componentId` is the owner. `true` when it took focus. Asked when no drawn
   * field holds the first error.
   */
  focusOwner?(componentId: string, live: LiveContext): boolean;
  /** After every draw, in the draw's task. */
  afterDraw?(report: DrawReport, live: LiveContext): void;
  /** A field's nodes are ready and connected: what lives as long as they do. Returns its cleanup. */
  connectField?(wrapper: HTMLElement, field: DrawnField, live: LiveContext): void | (() => void);
}

/** The builder canvas's hooks, template-typed. */
export interface CanvasHooks {
  /**
   * Wraps a field's drawing (selection, drop targets). `paperOnly`: the fold kept it though a
   * screen leaves it out as drawn on paper only (the presentation node's own mark).
   */
  decorateField?(model: RenderComponentModel, content: TemplateResult, paperOnly?: boolean): TemplateResult;
  /** Draws a container in place of its adapter's drawing, given each slot drawn; `paperOnly` as for {@link decorateField}. */
  renderContainer?(
    info: {
      model: RenderComponentModel;
      kind: AdapterKind;
      label: string | undefined;
      slots: ReadonlyMap<string, TemplateResult>;
      paperOnly?: boolean;
    },
    drawn: TemplateResult
  ): TemplateResult | undefined;
  /** What an empty slot shows (a drop zone). */
  emptySlot?(info: { containerId: string; slotId: string }): View;
  /** Wraps a region's drawing (a journey page's heading and buttons, the canvas's step chrome); `undefined` keeps it. */
  decorateRegion?(region: FormRegion, view: View): View | undefined;
}

/**
 * What a host mounts a form with. `runtime`, `binding`, `datum`, `assets`, `mode`, `features`,
 * `host`, `readyBudgetMs` and `trace` are read once, at mount. Every other member is read at each
 * build or draw that needs it, so a host may hand an object whose members are getters over its own
 * settings (the form element does): after changing one it asks for a new build (`LiveForm.request`)
 * for the wording, the data sources, the error presentation and the journey kit, or a draw
 * (`LiveForm.redraw`) for the colour scheme, the canvas hooks, the grid rows and the hidden
 * components. One that changes with the form in one task (the canvas hooks) asks for
 * `LiveForm.redrawWithBuild`, which leaves the draw to the build the form's change asked for.
 */
export interface LiveMountOptions {
  runtime: LiveRuntime;
  binding: LiveBinding;
  /** The Datum binding, whose adapters draw what `binding` does not; left out, `binding` alone. */
  datum?: LiveBinding;
  /** The design system's files as the host serves them (the assets feature adopts them). */
  assets?: LiveAssets | undefined;
  mode?: LiveMode;
  /** The page's validation wording, over what the form authors. */
  messages?: ValidationMessageCatalog | undefined;
  /** The host's form texts, over the form's translations and the binding's pack. */
  texts?: FormTextCatalog | undefined;
  canvasHooks?: CanvasHooks | undefined;
  /**
   * What the drawing's templates are copied into the page through (lit's `creationScope`), read
   * once, at mount, and kept by the shadow root from its first draw; the page's document when left
   * out. The builder canvas holds a definition's remote pictures there before any `src` reaches the
   * page.
   */
  creationScope?: { importNode(node: Node, deep?: boolean): Node } | undefined;
  /** What draws a journey's pages (the journeys chunk's kit); without it a journey draws whole. */
  journeyKit?: JourneyRenderKit | undefined;
  dataSources?: DataSourceSet | undefined;
  /**
   * Whether the first draw waits for the data sources (`"all"`, bounded by their own timeouts).
   * Left out (`"none"`), a source still out after one turn of the event loop does not hold the
   * form back: it is drawn from the answers known so far, the fields still waiting drawn as
   * loading, and drawn again once they land. A later change never waits.
   */
  dataSourceWait?: "none" | "all" | undefined;
  /** Whether errors show on fields and in a summary, where the summary sits and whether the first error takes focus; the engine's defaults when left out. */
  errorPresentation?: ErrorPresentationConfiguration | undefined;
  /**
   * How a collection-bound container draws its rows: one per entry with its
   * buttons (`"entries"`, the default), or its template's children at their own ids as its one row
   * (`"template"`, what the builder canvas draws while editing).
   */
  dataGridRows?: "entries" | "template" | undefined;
  /**
   * Draws the components a rule is hiding (`visible: false` on their nodes) rather than leaving
   * them out: the builder canvas's affordance. A component drawn on paper only
   * (`print.on: "paper"`) is drawn with them, its node marked `paperOnly` as well.
   */
  includeHidden?: boolean | undefined;
  /**
   * The form's own heading level, its place in the page's outline (the host's `headingLevel`); 1
   * when left out. Containers head themselves from a level under it. The features that head
   * something of their own (chrome, summary, notices) take it in their own options.
   */
  headingLevel?: number | undefined;
  /** The renderer's modules. */
  features?: readonly LiveFeature[];
  colorScheme?: "light" | "dark" | undefined;
  /** Where `datum-*` events are dispatched; the shadow root's host when left out. */
  host?: EventTarget;
  /** How long a field's `ready` may take, in ms (3000); `Infinity` for no budget. */
  readyBudgetMs?: number;
  /**
   * Whether the page's own print (the browser's Print command) draws the form for printing
   * (`LiveContext.setPrinting`): from the window's `beforeprint` to its `afterprint`, or while
   * `print` media matches where a browser fires neither. On when left out.
   */
  browserPrint?: boolean | undefined;
  /** Hears every hook call, in order. */
  trace?(entry: TraceEntry): void;
}

/** Which adapter drew one instance: where it came from, the type it is registered under, and its name. */
export interface DrawnBy {
  from: AdapterSource | "renderer";
  via: string;
  name?: string;
}

/** What {@link LiveForm.selfCheck} reports. */
export interface LiveSelfCheck {
  /** The binding's own check against the root (`designSystem.selfCheck`); empty when it has none or finds nothing. */
  problems: string[];
  /** The form's uses the binding does not draw, as {@link LiveForm.unsupported} lists them. */
  unsupported: string[];
  /** Each drawn instance's adapter, in drawn order: a field's key or a container's component id. */
  adapters: Array<DrawnBy & { key: string }>;
  /** What the design system changes outside the form's root, as the binding declares it (`designSystem.sideEffects`): reported, never a problem. */
  sideEffects: DesignSystemSideEffect[];
}

/** The mounted form. */
export interface LiveForm {
  readonly root: ShadowRoot;
  /** Resolves once the first draw is ready and shown; rejects when the form could not be drawn (an alert stands in its place). */
  readonly ready: Promise<void>;
  /** Resolves once every change so far is drawn and its new fields are ready. */
  updated(): Promise<void>;
  /** How many times the form has been drawn. */
  draws(): number;
  /**
   * What the form uses that the binding does not draw: `<component id>: <capability>` for a
   * capability a field or a container uses that its adapter answers `none`, `<component id>:
   * component "<type>"` for a type the binding has no adapter for (drawn by Datum's, else by the
   * renderer's note), and `<component id>: component "<type>" has no kinds entry` for one of the
   * binding's own types (`LiveBinding.kinds`) the definition's `kinds` map does not name.
   */
  unsupported(): string[];
  /** Which adapter drew an instance (a field's key, or a container's component id). */
  adapterOf(key: string): DrawnBy | undefined;
  /**
   * The drawing as it stands, checked now: what the binding's own check reports against the
   * root (`designSystem.selfCheck`, run again, guarded), what the form uses that the binding does
   * not draw (`unsupported()`), and which adapter drew each instance (`adapterOf`), in drawn
   * order. What a host or the builder reads to say how this form is drawn without mounting
   * anything of its own.
   */
  selfCheck(): LiveSelfCheck;
  /** Opens what hides a field and focuses it. */
  focusField(key: string): boolean;
  /**
   * Opens what hides the component with this id (the tabs and steps around it; for a step, its
   * own steps container on that step), moving no focus: what the builder canvas asks for the
   * component an author selected. `false` when the drawn form holds no such component.
   */
  reveal(componentId: string): boolean;
  /**
   * Takes the person to the first blocking error, as after a check that found some
   * (`LiveContext.focusErrors`): the summary or the first field in error. `false` when nothing
   * was in error.
   */
  focusErrors(): boolean;
  /**
   * Commits every answer still being typed, as if each field had been left: called
   * before the body goes inert for an agent session, so a half-typed answer is reported first.
   * Nothing when no answer is interim.
   */
  settleInput(): void;
  /** Marks the form busy with `kind` (a host's submission in flight: `submitting`) or not; drawn at once. */
  setBusy(kind: FormBusy, on: boolean): void;
  /** The last draw's fold (the tree of pages, containers and fields), for a host that checks what was drawn against what the form holds. */
  tree(): PresentationTree | undefined;
  /** The fields of the last draw, in drawn order. */
  fields(): readonly DrawnField[];
  /**
   * Asks the runtime for a new output and draws it: after a host setting the build reads (its
   * wording, its data sources) changed. Asked for while the features still prepare (the design
   * system's files loading), it is the first build that draws the change.
   */
  request(): void;
  /** Draws the last output again. */
  redraw(): void;
  /**
   * Draws a change of what a draw reads (the canvas hooks) once: with the build already asked for,
   * else the last output again, now. A build asked for that fails leaves the last output to draw it.
   */
  redrawWithBuild(): void;
  /**
   * Has the build already asked for drawn in the same task, before the page draws a frame: a data
   * source still out then leaves its field drawn from its last answer, or as loading, at once
   * rather than a turn of the event loop later. For a form that comes back on the page changed,
   * which must not show a frame of itself as it was. Nothing without a build asked for.
   */
  drawBeforeFrame(): void;
  /**
   * The drawing capabilities this form's binding answers for a field type or a data grid (the kind registry and
   * the adapter that would draw it, Datum's behind the binding; the definition's `kinds` map
   * read): what the builder's inspector offers. `undefined` for a type nothing draws.
   */
  capabilitiesOf(type: string): ReturnType<typeof fieldCapabilitiesOf>;
  /**
   * Releases every field, stops listening, undoes the binding's set-up and clears the root: the
   * root's adopted sheets go back to what they were before the mount (a design system's sheet
   * adopted while the form was mounted is taken away with the renderer's own).
   */
  unmount(): void;
}
