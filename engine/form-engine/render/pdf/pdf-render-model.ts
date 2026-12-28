/**
 * The PDF mode adapter: a pure model builder from the semantic tree, a
 * state snapshot and a layout to a {@link PdfDocument} — or, for a template layout, to the
 * values that fill it. Like the other adapters it resolves options through the bridge
 * and builds `RenderComponentModel`s with `readOnlyByMode: true`; unlike them it
 * then walks a *second* tree, the layout, binding form components into it.
 *
 * Everything that needs the form — labels, option captions, visibility, expressions, repeats,
 * rendition choice — is decided here. The kernel receives literal text and structure.
 */
import type { TextDirection } from "../../core/accessibility/accessibility-semantics.js";
import { isRtlLocale, resolveLocalizedText } from "../../core/localization/localized-text.js";
import { addressOf, resolveText, type TextSources } from "../../core/localization/translations.js";
import type { LocalizedText, ThemeFontFace } from "../../core/schema/contracts.js";
import type { FormulaErrorPolicy } from "../../core/expressions/expression.js";
import type { ComponentNode } from "../../core/schema/types.js";
import type { FormState } from "../../core/state/form-state.js";
import {
  PDF_DOCUMENT_BODY_SLOT,
  PDF_DOCUMENT_FOOTER_SLOT,
  PDF_DOCUMENT_HEADER_SLOT,
  isPdfTemplateLayout,
  resolvePdfAccessibility,
  resolvePdfAttachmentPolicy,
  resolvePdfConformance,
  resolvePdfPageSetup,
  type PdfAttachmentPolicyOptions,
  type PdfConfiguration,
  type PdfGeneratedLayout,
  type PdfLayoutChoice,
  type PdfLayoutDocument,
  type PdfLayoutSelection
} from "../../core/schema/pdf-layout.js";
import { buildComponentModels, type RenderComponentModel, type RenderModelContext } from "../core/component-model.js";
import { resolveOptionStatesForTree, type DataSourceResolver } from "../core/component-options.js";
import { deriveDefaultPdfLayout } from "./default-layout.js";
import { selectPdfLayoutForValues, type PdfFormulaFunctions } from "./pdf-layout-selection.js";
import { DEFAULT_PDF_UNKNOWN_COMPONENT_POLICY, type PdfUnknownComponentPolicy } from "./pdf-abi.js";
import type { PdfDocument, PdfWarning } from "./pdf-document.js";
import {
  PDF_DOCUMENT_MODEL_VERSION,
  PDF_RENDER_LIMIT_CEILING,
  pdfRenderLimitsOverCeiling,
  resolvePdfRenderLimits
} from "./pdf-document.js";
import { PdfAttachmentCollector, collectFormAttachments } from "./pdf-attachments.js";
import { createPdfRenditionResolver, type PdfRenditionResolver } from "./pdf-renditions.js";
import {
  resolvePdfTheme,
  selectPdfTheme,
  themeFontFaces,
  type PdfBindingSuggestion,
  type PdfThemeDefinition,
  type PdfThemeLookup
} from "./pdf-theme.js";
import { resolveFieldMappings, resolveTemplateFillOptions, type PdfFillPlan } from "./pdf-template.js";
import { isRecord } from "../../core/util/values.js";
import { compilePdfDefinition } from "./pdf-definition-compile.js";
import {
  documentConformance,
  layoutSelectionWarnings,
  layoutText,
  optionWarnings,
  overPageSetting,
  readLayoutSetting,
  signatureSettings
} from "./pdf-document-settings.js";
import { printedAnswers } from "./pdf-printed-answers.js";
import { readText, fileStorageOf } from "./pdf-layout-node.js";
import { renderSlot } from "./pdf-layout-blocks.js";
import { LayoutRenderer } from "./pdf-layout-renderer.js";

// The formula compile point has its own module; its importers still find it here.
export { compilePdfDefinition, type CompiledPdfDefinition } from "./pdf-definition-compile.js";
// As has the reading of a layout node.
export { readColor } from "./pdf-layout-node.js";

export interface PdfRenderModelOptions {
  /** The layout to render, as authored. Wins over `pdf` + `layoutId`, and no condition is tried. */
  layout?: PdfLayoutDocument | undefined;
  /** The definition's `pdf` block, compiled (a runtime's, the program's), for finding a layout by id, by its condition, or as the default. */
  pdf?: PdfConfiguration | undefined;
  /** An explicit choice from `pdf`: it wins over every layout's `when`. */
  layoutId?: string | undefined;
  /**
   * The answers a layout's `when` reads when neither `layout` nor `layoutId` is given: the submittable view keyed by value path — a browser runtime's
   * `submittableValues()`. Absent: the state's values, which on a server are already the
   * judged answers a submission carried. Only the choice of layout reads these; what prints
   * is always the state's.
   */
  selectionValues?: Record<string, unknown> | undefined;
  /**
   * The host's default PDF theme, for a document that names none. A theme of another target is
   * refused with a `theme.notPdf` warning (see `selectPdfTheme`).
   */
  theme?: PdfThemeDefinition | undefined;
  /**
   * The binding the form is drawn by and the PDF theme it suggests. Read only when nothing else
   * names a PDF theme: the document then prints under the suggestion rather than the engine's
   * own look. Nothing is derived from the binding's look.
   */
  binding?: PdfBindingSuggestion | undefined;
  /** Render under this registered theme, whatever the layout says (see `selectPdfTheme`). */
  themeId?: string | undefined;
  /** Finds a theme by id, for `themeId` and the layout's `theme`; absent, every id is unknown. */
  resolveTheme?: PdfThemeLookup | undefined;
  renditions?: PdfRenditionResolver | undefined;
  /**
   * The form's title for metadata and the derived layout, as the host words it (host data, so a
   * `LocalizedText`). Absent: the root's `configuration.title`, translated at `form › title`.
   */
  title?: LocalizedText | undefined;
  /** Host values reachable as `host.<key>` in templates and expressions. */
  hostContext?: Record<string, unknown> | undefined;
  /** A bound component whose type offers no rendition: draw and say nothing, warn, or refuse. Default `warn`. */
  unknownComponents?: PdfUnknownComponentPolicy | undefined;
  /** The budget for the uploaded files the document embeds, over the layout's own. */
  attachments?: PdfAttachmentPolicyOptions | undefined;
  /**
   * The calendar day (`YYYY-MM-DD`) `today()` reads in a layout's `when`, a rule and an
   * expression source. Absent: a clock-reading rule evaluates to no answer and never holds.
   */
  today?: string | undefined;
  /**
   * What to do with a rule the parser rejects: `fail` (the default) throws
   * `PdfKernelError` with the `formula_invalid` code; `warn`, the explicit opt-in, drops it
   * and reports `formula.invalid`. Over the form's own `configuration.formulaErrors`.
   */
  formulaErrors?: FormulaErrorPolicy | undefined;
  /**
   * `"allow"` lets a literal `matches` pattern of a catastrophic shape compile (a repeat of a
   * repeat, a repeated back-reference); default `"refuse"`: the rule is a `pattern.risky` problem,
   * judged by `formulaErrors` like one that does not parse.
   */
  riskyPatterns?: "refuse" | "allow" | undefined;
  /** The plugin functions a formula may call beside the built-ins: a plugin platform's registry, or the PDF program's. */
  functions?: PdfFormulaFunctions | undefined;
  /**
   * The definition's `kinds` map (`FormDefinition.kinds`): a component of a type it names is
   * printed as its base engine type (a `gcds-date` as a date), with no plugin or binding code.
   */
  kinds?: Readonly<Record<string, string>> | undefined;
}

export interface PdfRenderModel {
  mode: "pdf";
  layoutId: string;
  /** The id of the PDF theme the document was rendered under (`datum-pdf` for the engine default). */
  themeId: string;
  /** `derived` when the form declared no layout and one was built from its tree. */
  layoutKind: "generated" | "template" | "derived";
  /** How the layout was chosen: handed over, asked for by id, by its condition, as the default, as the first, or derived. */
  layoutChoice: PdfLayoutChoice;
  /** For a generated or derived layout. */
  document?: PdfDocument;
  /** For a template layout. */
  fill?: PdfFillPlan;
  components: RenderComponentModel[];
  warnings: PdfWarning[];
  /** The faces the theme ships for the families it names (`assets.fonts`), for the host's font provider. */
  fontFaces: ThemeFontFace[];
}

export async function buildPdfRenderModel(
  given: ComponentNode,
  held: FormState,
  resolver: DataSourceResolver,
  modelContext: Omit<RenderModelContext, "readOnlyByMode"> = {},
  options: PdfRenderModelOptions = {}
): Promise<PdfRenderModel> {
  // Formulas first: every rule the layouts and the tree carry as a string becomes a
  // tree in a copy, under the policy; the author's objects stay as they were. The tree and the
  // `pdf` block come compiled already (a runtime's, the program's after its own compile), and
  // their trees pass through unchanged; a layout handed over is the author's.
  const compiled = compilePdfDefinition(given, options.pdf, options.layout, {
    formulaErrors: options.formulaErrors,
    functions: options.functions,
    riskyPatterns: options.riskyPatterns,
    kinds: options.kinds,
    recompile: true
  });
  const root = compiled.root;
  // What prints reads the answers as the envelope carries them: a
  // calculation's `NaN` is JSON's `null` and prints as an unanswered value, as the server's PDF
  // of the same submission prints it; an `undefined` entry is absent. Answers that are JSON
  // already (a server's, a program's) come through as they are.
  const state: FormState = { ...held, values: printedAnswers(root, held.values) };
  const locale = modelContext.locale ?? state.locale;
  // Both sources of translations, the definition's map and the host's catalog (an entry there wins).
  const sources: TextSources = { translations: modelContext.translations, catalog: modelContext.translationCatalog };
  const optionStates = await resolveOptionStatesForTree(
    resolver,
    root,
    {},
    {},
    {
      locale,
      translations: modelContext.translations,
      translationCatalog: modelContext.translationCatalog
    }
  );
  // The locale is passed on explicitly: a caller that left it off the context still gets the
  // component labels in the state's locale, the one every layout text is resolved in.
  const components = buildComponentModels(root, state, optionStates, { ...modelContext, locale, readOnlyByMode: true });
  const modelsById = new Map(components.map((model) => [model.id, model]));

  const rootConfig = isRecord(root.configuration) ? root.configuration : {};
  // The host's own wording of the title, else the form's, translated at `form › title`.
  const formTitle = readText(rootConfig.title);
  const declaredTitle =
    resolveLocalizedText(options.title, locale) ??
    (formTitle !== undefined ? resolveText(formTitle, addressOf.form("title"), locale, sources) : undefined);
  const title = declaredTitle ?? root.id;
  const textDirection: TextDirection =
    modelContext.accessibilityOptions?.textDirection ?? (isRtlLocale(locale) ? "rtl" : "ltr");

  // Which layout: the one handed over, else the one asked for by id, else the first
  // whose `when` holds on the submittable answers, else the default, else the first.
  const selection: PdfLayoutSelection | undefined = compiled.layout
    ? undefined
    : selectPdfLayoutForValues({ root, pdf: compiled.pdf }, options.selectionValues ?? state.values, {
        layoutId: options.layoutId,
        today: options.today,
        functions: options.functions,
        riskyPatterns: options.riskyPatterns
      });
  const declared = compiled.layout ?? selection?.layout;
  const layoutChoice: PdfLayoutChoice = selection?.choice ?? "given";
  const warnings: PdfWarning[] = [
    ...compiled.warnings,
    ...(selection ? layoutSelectionWarnings(selection, options.layoutId) : []),
    ...optionWarnings(components)
  ];

  // The theme: the call's id, the generated layout's `theme`, the host's default, the PDF theme
  // the form's binding suggests, the engine's.
  const layoutThemeId =
    declared && !isPdfTemplateLayout(declared) ? readLayoutSetting<unknown>(declared, "theme") : undefined;
  const themeSelection = selectPdfTheme({
    themeId: options.themeId,
    layoutThemeId: typeof layoutThemeId === "string" ? layoutThemeId : undefined,
    theme: options.theme,
    binding: options.binding,
    resolveTheme: options.resolveTheme
  });
  warnings.push(...themeSelection.warnings);
  const theme = resolvePdfTheme(themeSelection.theme, (warning) => warnings.push(warning));
  const texts = {
    yes: resolveLocalizedText(theme.texts.yes, locale) ?? "Yes",
    no: resolveLocalizedText(theme.texts.no, locale) ?? "No"
  };

  if (declared && isPdfTemplateLayout(declared)) {
    const resolved = resolveFieldMappings(declared, {
      modelsById,
      values: state.values,
      locale,
      translations: modelContext.translations,
      translationCatalog: modelContext.translationCatalog,
      texts,
      hostContext: options.hostContext,
      today: options.today,
      functions: options.functions,
      riskyPatterns: options.riskyPatterns
    });
    // A template keeps its own output intent: a file declares one PDF/A condition, and the
    // template's is the one its content was made for. Only the layout's own is worth a word;
    // a theme's is meant for the documents the theme generates.
    const conformance = documentConformance(
      declared,
      declared.conformance,
      theme,
      root,
      locale,
      state.values,
      sources,
      warnings
    );
    if (conformance?.outputIntent) {
      if (resolvePdfConformance(declared.conformance)?.outputIntent) {
        warnings.push({
          code: "pdfa.outputIntent",
          message: "A template keeps the output intent it declares; the layout's outputIntent was not applied."
        });
      }
      delete conformance.outputIntent;
    }
    // A template has no bindings to walk: the form's own `file` components decide what is attached.
    const attachmentPolicy = resolvePdfAttachmentPolicy(declared.attachments, options.attachments);
    const collector = new PdfAttachmentCollector(
      attachmentPolicy,
      (warning) => warnings.push(warning),
      (componentId) => fileStorageOf(modelsById.get(componentId)?.node)
    );
    collectFormAttachments(root, modelsById, state.values, collector);
    const attachments = collector.list();
    // A template's signature field is one of the PDF's own; whether it exists is the kernel's to say.
    const signature = signatureSettings(declared.signature, declared.id, locale, sources, undefined, warnings);
    return {
      mode: "pdf",
      layoutId: declared.id,
      themeId: theme.id,
      layoutKind: "template",
      layoutChoice,
      fill: {
        layoutId: declared.id,
        template: declared.template,
        values: resolved.values,
        areas: resolved.areas,
        options: resolveTemplateFillOptions(declared.options),
        ...(conformance ? { conformance } : {}),
        ...(attachments.length > 0 ? { attachments, attachmentPolicy } : {}),
        ...(signature ? { signature } : {}),
        // The content areas draw in the theme's type and colours unless an area says otherwise.
        typography: theme.typography,
        colors: theme.colors
      },
      components,
      warnings: [...warnings, ...resolved.warnings],
      fontFaces: themeFontFaces(themeSelection.theme)
    };
  }

  // The derived footer's band fits one line of the theme's small type in a table row.
  const small = theme.typography.small ?? theme.typography.label;
  const footerHeight = Math.ceil(
    Math.max(theme.table.rowMinHeight, small.size * (small.lineHeight ?? 1.3) + 2 * theme.table.cellPadding) + 2
  );
  // A derived layout carries the form's own words, already in the language asked for: they are
  // translated under `components` and `form`, where the form keeps them, not under `pdf`.
  const layout: PdfGeneratedLayout =
    declared ??
    deriveDefaultPdfLayout(root, {
      title: declaredTitle !== "" ? declaredTitle : undefined,
      locale,
      translations: modelContext.translations,
      translationCatalog: modelContext.translationCatalog,
      footerHeight,
      pageOf: theme.texts.pageOf
    });
  const renditions = options.renditions ?? createPdfRenditionResolver();
  const attachmentPolicy = resolvePdfAttachmentPolicy(
    readLayoutSetting<unknown>(layout, "attachments"),
    options.attachments
  );
  const layoutDefaults = readLayoutSetting<Record<string, string>>(layout, "renditionDefaults");
  const renderer = new LayoutRenderer(
    root,
    state,
    components,
    theme,
    renditions,
    isRecord(layoutDefaults) ? layoutDefaults : undefined,
    locale,
    modelContext.translationCatalog,
    modelContext.translations,
    layout.id,
    textDirection,
    options.hostContext,
    options.unknownComponents ?? DEFAULT_PDF_UNKNOWN_COMPONENT_POLICY,
    attachmentPolicy,
    options.today,
    options.functions,
    options.riskyPatterns
  );

  const limitsSetting = readLayoutSetting<unknown>(layout, "limits");
  const limits = resolvePdfRenderLimits(limitsSetting);
  renderer.answerChars = limits.answerChars;
  for (const key of pdfRenderLimitsOverCeiling(limitsSetting)) {
    warnings.push({
      code: "render.limitsCapped",
      message: `The layout asks for limits.${key} of ${(limitsSetting as Record<string, unknown>)[key]}; the most a render takes is ${PDF_RENDER_LIMIT_CEILING[key]}, which applied.`
    });
  }
  // Field by field: the layout's page over the theme's over the defaults, so a theme's paper
  // size and margins reach a layout that sets only its footer band (the derived one does).
  const page = resolvePdfPageSetup(overPageSetting(readLayoutSetting<unknown>(layout, "page"), theme.page));
  renderer.documentPage = page;
  const accessibilitySetting = readLayoutSetting<unknown>(layout, "accessibility");
  const accessibility = resolvePdfAccessibility(accessibilitySetting);
  const taggedDeclared = isRecord(accessibilitySetting) && typeof accessibilitySetting.tagged === "boolean";
  const tagged = taggedDeclared ? accessibility.tagged : (theme.tagged ?? accessibility.tagged);
  const conformance = documentConformance(
    layout,
    readLayoutSetting<unknown>(layout, "conformance"),
    theme,
    root,
    locale,
    state.values,
    sources,
    warnings
  );

  const body = renderSlot(renderer, layout.root, PDF_DOCUMENT_BODY_SLOT, undefined, 2);
  renderer.decorateSections(body);
  const header = renderSlot(renderer, layout.root, PDF_DOCUMENT_HEADER_SLOT, undefined, 6);
  const footer = renderSlot(renderer, layout.root, PDF_DOCUMENT_FOOTER_SLOT, undefined, 6);
  const attachments = renderer.attachments();
  // Every widget's field, the signature blocks' and a signature component's `field` rendition's alike.
  const signatureFields = renderer.checkWidgetNames([
    ...body,
    ...renderer.anchored.map((entry) => entry.box),
    ...header,
    ...footer
  ]);
  const signature = signatureSettings(
    readLayoutSetting<unknown>(layout, "signature"),
    layout.id,
    locale,
    sources,
    signatureFields,
    warnings
  );

  const documentTitle =
    layoutText(accessibility.title, layout.id, "accessibility.title", locale, sources) ??
    layoutText(readText(readLayoutSetting<unknown>(layout, "name")), layout.id, "name", locale, sources) ??
    title;

  const document: PdfDocument = {
    version: PDF_DOCUMENT_MODEL_VERSION,
    page,
    metadata: {
      title: documentTitle,
      lang: accessibility.lang ?? locale,
      textDirection
    },
    accessibility: { tagged, displayDocTitle: accessibility.displayDocTitle },
    ...(conformance ? { conformance } : {}),
    typography: theme.typography,
    colors: theme.colors,
    controls: theme.controls,
    choice: theme.choice,
    fields: theme.fields,
    headings: theme.headings,
    table: theme.table,
    box: theme.box,
    panel: theme.panel,
    list: theme.list,
    spacing: theme.spacing,
    ...(header.length > 0 ? { header } : {}),
    ...(footer.length > 0 ? { footer } : {}),
    blocks: body,
    anchored: renderer.anchored,
    resources: renderer.resources(),
    ...(attachments.length > 0 ? { attachments, attachmentPolicy } : {}),
    ...(signature ? { signature } : {}),
    ...(limitsSetting !== undefined ? { limits } : {})
  };

  return {
    mode: "pdf",
    layoutId: layout.id,
    themeId: theme.id,
    layoutKind: declared ? "generated" : "derived",
    layoutChoice,
    document,
    components,
    warnings: [...warnings, ...renderer.warnings],
    fontFaces: themeFontFaces(themeSelection.theme)
  };
}
