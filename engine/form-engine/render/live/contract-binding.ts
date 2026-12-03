/**
 * The binding contract's binding: the factory a binding module exports, the design system's
 * files as the host serves them, the binding itself, and `extendBinding`, which replaces or
 * wraps some of its parts (`contract.ts` re-exports them).
 */
import type { LanguagePackTable } from "../../core/localization/translations.js";
import type { PdfThemeDefinition } from "../pdf/pdf-theme-defaults.js";
import type { AdapterEntry } from "./contract-adapters.js";
import type {
  ChromeAdapter,
  FormNoticeState,
  FormStatusState,
  LanguageSwitcherState,
  PageState,
  RequiredNoteState,
  ReviewState,
  SummaryEntry,
  SummaryState
} from "./contract-form-hooks.js";
import type { DatePartName, FieldState } from "./contract-state.js";
import type { FormFrameDefinition } from "./datum/frames.js";
import type { Lit, Nothing, TemplateResult } from "./lit.js";

// ── Factory ────────────────────────────────────────────────────────────────────────────────

/**
 * A binding module's one export: the binding, drawn with the lit namespace the host passes in.
 * `datum` is the Datum binding the host mounts behind it as the fallback (`LiveMountOptions.datum`,
 * the same object): a binding takes one of its adapters to wrap or patch (`{ ...datum.components.date,
 * template }`, `datum.components.date.focusTarget`), never copies one. A binding that needs none of
 * Datum's ignores it.
 */
export type BindingFactory = (lit: Lit, datum: LiveBinding) => LiveBinding;

/** What a binding module looks like to a host that loads it (`import("./my-binding.js")`). */
export interface BindingModule {
  createBinding: BindingFactory;
}

/** A template, or nothing drawn. `lit.nothing` is one, destructured or not ({@link Nothing}). */
export type View = TemplateResult | Nothing;

// ── Host assets ────────────────────────────────────────────────────────────────────────────

export interface AssetSource {
  url: string;
  /** Subresource integrity, checked on every fetch. */
  integrity?: string;
}

export interface ScriptSource extends AssetSource {
  /** Run as a classic script rather than a module. */
  classic?: boolean;
  /** Attributes for its `<script>` element, for a script that reads its own (`document.currentScript`). */
  attributes?: Readonly<Record<string, string>>;
}

/** The design system's files as the host serves them; never on the binding. */
export interface LiveAssets {
  stylesheets?: readonly AssetSource[];
  fonts?: readonly AssetSource[];
  scripts?: readonly ScriptSource[];
  /** The host page's root font size in px, when the design system's sheet expects another. */
  rootFontSize?: number;
}

// ── The binding ────────────────────────────────────────────────────────────────────────────

/** One change a design system's own code makes outside the form's shadow root (`LiveBinding.designSystem.sideEffects`). */
export interface DesignSystemSideEffect {
  /** What outside the form it touches: `<html lang>`, `<body> style.overflow`, `window`. */
  target: string;
  /** What it does and when, and what the binding does about it. */
  effect: string;
}

export interface LiveBinding {
  id: string;
  label: string;
  designSystem?: {
    name: string;
    /** The root font size in px the design system's stylesheet expects. */
    rootFontSize?: number;
    /** After the first draw is ready: what the binding relies on that the design system must have drawn. Each string is a problem. */
    selfCheck?(root: ShadowRoot): string[];
    /**
     * What the design system's own code changes outside the form's shadow root (Ontario's
     * language toggle writing `<html lang>`, a dialog writing `<body>`'s overflow): reported with
     * the self-check (`LiveSelfCheck.sideEffects`, the conformance suite's run header and
     * report), never as a problem.
     */
    sideEffects?: readonly DesignSystemSideEffect[];
  };
  /** By component type: Datum's engine types, and the binding's own tier-2 types (`gcds-date`). */
  components: Readonly<Record<string, AdapterEntry>>;
  /**
   * The binding's own tier-2 types and the engine type each reads as (`{ "gcds-date": "date" }`):
   * what its package offers beside the engine's types. The renderer draws with these under the
   * definition's own `kinds` map (an entry there wins), so `data-kind`, the state and the lookup
   * chain read the base; a type used without the definition's entry is reported in `unsupported()`
   * (`<component id>: component "<type>" has no kinds entry`), since only the definition's map
   * reaches validation, the sandbox and the PDF. The builder offers these types in its palette
   * under this binding, and writes the entry of each one a form uses into the definition's
   * `kinds` on save. An entry whose base is not an engine type maps nothing.
   */
  kinds?: Readonly<Record<string, string>>;
  /**
   * The order this binding's date adapters draw a date's parts in, by locale (GC Design System:
   * month, day, year in English): what `DateFieldState.missingParts` follows for a date one of its
   * adapters draws, so focus goes to the first part lacking as drawn. Left out, Datum's order (day,
   * month, year, or its `fieldOrder.date`).
   */
  dateOrder?(locale: string): readonly DatePartName[];
  /** Rules for what the binding draws itself, adopted after the host's stylesheets. */
  css?: string;
  /**
   * The frame presets this binding adds to the built-ins (seamless, outlined, paper), by frame id:
   * what `chrome.frame` may name under it and what a frame picker offers (a built-in id relabels
   * the built-in). The binding's `css` draws each under its class (`datum-form--frame-<id>`).
   * Datum's own binding carries the frames `createDatumBinding({ frame })` was given.
   */
  frames?: Readonly<Record<string, FormFrameDefinition>>;
  /** Classes on the form element itself; a function of the scheme and locale for a dark variant. */
  formClass?: string | ((context: { colorScheme: "light" | "dark"; locale: string }) => string);
  /** The binding's language pack: form text keys by locale, under the form's translations and over the engine's English. */
  texts?: LanguagePackTable;
  /** Validation messages by code, by locale: the same layer for the errors. */
  messages?: LanguagePackTable;
  /**
   * Datum tokens to the design system's values, for what Datum draws inside this binding: set on
   * every element the renderer marks `data-fallback`, which is a field wrapper, a container's
   * wrapper (`datum-live-container`) and a region of the form (a journey page's heading and
   * buttons, the chrome, the summary, the receipt) whenever Datum's adapter or hook draws it.
   */
  fallbackTokens?: Readonly<Record<string, string>>;
  /**
   * The PDF theme this binding suggests for the form's paper: an id the host's PDF theme
   * registry holds (`pdfThemes.register`), or the theme object a design-system package exports
   * beside its binding. Read only when nothing else names a PDF theme (the render call, the
   * layout, the host's default); left out, the form prints under `datum-pdf`. A suggestion,
   * never a derivation: nothing about the binding's look is turned into paper.
   */
  pdfTheme?: string | PdfThemeDefinition;
  /**
   * The id of the binding a picker offers as this one's dark look (a design system that ships its
   * dark mode as a separate binding). Datum's own dark look is no other binding: it is drawn while
   * the host's colour scheme is dark (`colorScheme`), so the Datum binding names none.
   */
  darkVariant?: string;
  /** Where focus goes after a validation that found errors: the summary (the default) or the first field in error. */
  errorFocus?: "summary" | "field";
  /** The form width in CSS px under which tabs take the narrow view (`TabsState.narrow`: a stacked list); left out, tabs keep their strip at every width. */
  tabsNarrowBelow?: number;
  /** The default focus target for this binding's field adapters. */
  focusTarget?(field: HTMLElement, state: FieldState): HTMLElement | null | undefined;
  /** The stand-in `ready` for an adapter without one. */
  ready?(root: ShadowRoot): Promise<void>;
  /**
   * The design system's own script started scoped to the form: called once per mount, after the
   * first draw is ready, never on a redraw. `form` is the scope to hand the design system's init
   * (GOV.UK `initAll({ scope: form })`): an Element inside the
   * shadow root, where `root` itself is not one. Returns (or resolves to) its cleanup, run on
   * unmount; a throw or a rejection is reported as `datum-binding-error` with hook `connect`.
   * Start only the components whose script touches nothing but its own root.
   *
   * A sheet a design system adopts into the form's shadow root while the form is mounted (a
   * Stencil library's shared sheet) needs no cleanup here: the renderer notes the root's adopted
   * sheets before it adopts its own and, on unmount, takes away every sheet added since.
   */
  connect?(root: ShadowRoot, form: HTMLFormElement): (() => void) | void | Promise<(() => void) | void>;
  /** The error summary from the renderer's entries. Left out, Datum's. */
  summary?(entries: readonly SummaryEntry[], state: SummaryState): TemplateResult;
  /** The host's receipt after a delivered submission. Left out, Datum's. */
  notice?(state: FormNoticeState): TemplateResult;
  /** The line that says a submission is in flight. Left out, Datum's. */
  status?(state: FormStatusState): TemplateResult;
  /** The sentence explaining the required marker. Left out, Datum's. */
  requiredNote?(state: RequiredNoteState): TemplateResult;
  /** A journey page's heading and buttons. Left out, Datum's. */
  page?: { heading(state: PageState): TemplateResult; actions(state: PageState): TemplateResult };
  /**
   * A journey's Check answers list (`kind: "review"`): a section per step, a row per answer with its
   * Change link, a card per data grid row. Left out, Datum's (`state.content`), drawn in the
   * journeys chunk.
   */
  review?(state: ReviewState): TemplateResult;
  /** The language switcher. Left out, Datum's. */
  languageSwitcher?(state: LanguageSwitcherState): TemplateResult;
  /** Chrome parts by part id. Left out, Datum's. */
  chrome?: Readonly<Record<string, ChromeAdapter>>;
  /**
   * Classes an author may put in `configuration.cssClass` under this binding: what the builder's
   * Style tab offers, and the vocabulary its class check notes a class outside of. An entry is a
   * bare class name or a {@link CssClassDeclaration} that says what the class is called, which
   * components it applies to and which classes it excludes.
   */
  cssClasses?: readonly CssClassEntry[];
  /**
   * What the builder says of an error an author left unworded under this binding: `"noted"` (a
   * design system that asks for each error to be written for its question, as GOV.UK does) puts a
   * note under the messages box naming each error the component's checks raise that no message
   * words. Left out, the engine's wording stands in silently.
   */
  unwordedErrors?: "noted";
}

/**
 * A class a binding gives a meaning to, declared with what the builder's Style tab needs to
 * offer it: a name an author reads, the components it applies to, and the set it belongs to.
 */
export interface CssClassDeclaration {
  /** The class token written into `configuration.cssClass`. */
  name: string;
  /** What the Style tab calls it; the class name when absent. */
  label?: string | undefined;
  /** One line under the label saying what it does. */
  description?: string | undefined;
  /**
   * The component types it applies to, each as written (`panel`, `gcds-card`) or as the type
   * they read as (`panel`); the Style tab offers it on those components only. Absent: any component.
   */
  types?: readonly string[] | undefined;
  /**
   * Classes that share a group are mutually exclusive on one component: choosing one takes the
   * others of the group away, and the Style tab draws them as one choice with a way back to none.
   */
  group?: string | undefined;
  /**
   * What the Style tab calls the group (its heading over the choices), for a group the builder
   * does not word itself; "Choose one" when absent. The panel looks' group is worded by the builder.
   */
  groupLabel?: string | undefined;
}

/** One entry of {@link LiveBinding.cssClasses}: a bare class name, or its declaration. */
export type CssClassEntry = string | CssClassDeclaration;

/**
 * A binding with some of its parts replaced or wrapped: a host changes one adapter without
 * copying the binding. A component override is an adapter (or a list), or a function of the
 * binding's own entry that returns one (wrap or patch it).
 */
export function extendBinding(
  binding: LiveBinding,
  overrides: Omit<Partial<LiveBinding>, "components"> & {
    components?: Readonly<Record<string, AdapterEntry | ((base: AdapterEntry | undefined) => AdapterEntry)>>;
  }
): LiveBinding {
  const { components: replaced, ...rest } = overrides;
  const components: Record<string, AdapterEntry> = { ...binding.components };
  for (const [type, entry] of Object.entries(replaced ?? {})) {
    components[type] = typeof entry === "function" ? entry(binding.components[type]) : entry;
  }
  return { ...binding, ...rest, components };
}
