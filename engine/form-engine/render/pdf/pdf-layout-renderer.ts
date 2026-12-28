import type { TextDirection } from "../../core/accessibility/accessibility-semantics.js";
import { resolveLocalizedText } from "../../core/localization/localized-text.js";
import { resolveText } from "../../core/localization/translations.js";
import { pdfNodeTextAddress } from "./pdf-text-addresses.js";
import { FILE_COMPONENT_TYPE, readFileAttachments } from "../../core/schema/file-upload.js";
import type { ComponentNode } from "../../core/schema/types.js";
import type { FormState } from "../../core/state/form-state.js";
import {
  DEFAULT_PDF_ATTACHMENT_POLICY,
  readComponentPdfOptions,
  type PdfAttachmentPolicy,
  type ResolvedPdfPageSetup
} from "../../core/schema/pdf-layout.js";
import type { RuleEvaluationContext } from "../../core/rules/evaluator/evaluator.js";
import { flattenComponentTree, type RenderComponentModel, type RenderModelContext } from "../core/component-model.js";
import { configuredSlotIds } from "../core/tab-slots.js";
import type { PdfFormulaFunctions } from "./pdf-layout-selection.js";
import { DEFAULT_PDF_UNKNOWN_COMPONENT_POLICY, PdfKernelError, type PdfUnknownComponentPolicy } from "./pdf-abi.js";
import type {
  PdfAnchoredBox,
  PdfBlock,
  PdfDocument,
  PdfDocumentAttachment,
  PdfHeadingBlock,
  PdfImageResource,
  PdfTextRun,
  PdfWarning
} from "./pdf-document.js";
import { DEFAULT_PDF_RENDER_LIMITS, walkPdfBlocks } from "./pdf-document.js";
import { PdfAttachmentCollector, collectFormAttachments } from "./pdf-attachments.js";
import {
  asPdfRenderer,
  type PdfBindingOptions,
  type PdfRenditionContext,
  type PdfRenditionResolver,
  type PdfRenditionTexts
} from "./pdf-renditions.js";
import { pdfThemeChoiceFor, type PdfComponentStyle, type ResolvedPdfTheme } from "./pdf-theme.js";
import { STEP_COMPONENT_TYPE, STEPS_COMPONENT_TYPE } from "../../core/schema/steps.js";
import { collectionPathOf } from "../../core/tree/data-scope.js";
import {
  PdfModelIndex,
  formatPdfValue,
  cutPdfAnswer,
  pdfErrorText,
  readCollectionEntries,
  readCollectionRows,
  type PdfFormattedValue
} from "./pdf-values.js";
import { pdfRegexCache, renderTemplateText, templateSegmentsToRuns } from "./template-text.js";
import { slotChildren } from "../../core/tree/slots.js";
import { type RowScope, readConfig, readText, fileStorageOf } from "./pdf-layout-node.js";
import type { PdfLayoutDrawing } from "./pdf-layout-blocks.js";
import { PdfRenditionChoice } from "./pdf-rendition-choice.js";

/** A 32-bit FNV-1a hash of a whole string: a key that finds candidates, never proof of equality. */
function contentHash(text: string): string {
  let hash = 0x811c9dc5;
  for (let index = 0; index < text.length; index += 1) {
    hash ^= text.charCodeAt(index);
    hash = Math.imul(hash, 0x01000193);
  }
  return (hash >>> 0).toString(16);
}

/** One document being drawn: the form components through their renditions, and what its blocks share. */
export class LayoutRenderer implements PdfLayoutDrawing {
  public readonly modelsById = new Map<string, RenderComponentModel>();
  /**
   * Each entry of a collection (`items[0]`) -> its fields' models as that entry draws them
   * (`RenderComponentModel.rows`): shown, required and read-only by the entry's own rules where
   * they are read per entry (`rowStateOf`, `rowRequiredOf`).
   */
  private readonly entryModels = new Map<string, Map<string, RenderComponentModel>>();
  /** Each collection's entries by collection path, read once: every row of a table asks for them. */
  private readonly entriesByCollection = new Map<string, ReturnType<typeof readCollectionEntries>>();
  /** The components by id, by value path and, for an entry's field, by its indexed path. */
  public readonly modelIndex: PdfModelIndex;
  private readonly nodesById = new Map<string, ComponentNode>();
  private readonly images: Record<string, PdfImageResource> = {};
  /** Image resource ids by URL, or by the type, length and hash of their bytes. */
  private readonly imageIds = new Map<string, string[]>();
  public readonly anchored: PdfAnchoredBox[] = [];
  public readonly warnings: PdfWarning[] = [];
  private counter = 0;
  public readonly texts: PdfRenditionTexts;
  private readonly choice: PdfRenditionChoice;
  /** Whether `text.bidiStripped` has been reported: once per document. */
  private bidiReported = false;
  /** The uploaded files the document embeds, deduped and budgeted. */
  private readonly attachmentCollector: PdfAttachmentCollector;
  /** The signature fields the layout's own `pdf-signature` blocks name. */
  public readonly signatureFields: string[] = [];
  /** The cache every expression of the document evaluates under: `matches` refuses a risky pattern. */
  private readonly regexCache: Record<string, unknown>;
  /** The headings that caption a section (a container's, a tab's, a layout section's): the ones the theme numbers and bands. */
  public readonly sectionHeadingIds = new Set<string>();

  constructor(
    private readonly root: ComponentNode,
    public readonly state: FormState,
    models: RenderComponentModel[],
    public readonly theme: ResolvedPdfTheme,
    renditions: PdfRenditionResolver,
    layoutDefaults: Record<string, string> | undefined,
    private readonly locale: string,
    private readonly translationCatalog: RenderModelContext["translationCatalog"],
    /** The definition's own translations, with the layout they are read for. */
    private readonly translations: RenderModelContext["translations"],
    private readonly layoutId: string,
    private readonly textDirection: TextDirection,
    private readonly hostContext: Record<string, unknown> | undefined,
    unknownComponents: PdfUnknownComponentPolicy = DEFAULT_PDF_UNKNOWN_COMPONENT_POLICY,
    private readonly attachmentPolicy: PdfAttachmentPolicy = DEFAULT_PDF_ATTACHMENT_POLICY,
    private readonly today: string | undefined = undefined,
    private readonly functions: PdfFormulaFunctions | undefined = undefined,
    riskyPatterns: "refuse" | "allow" | undefined = undefined
  ) {
    this.regexCache = pdfRegexCache(riskyPatterns);
    this.choice = new PdfRenditionChoice(
      renditions,
      layoutDefaults,
      theme,
      unknownComponents,
      (code, message, componentId) => this.warn(code, message, componentId)
    );
    this.attachmentCollector = new PdfAttachmentCollector(
      attachmentPolicy,
      (warning) => this.warnings.push(warning),
      (componentId) => fileStorageOf(this.nodesById.get(componentId))
    );
    for (const model of models) {
      this.modelsById.set(model.id, model);
      this.nodesById.set(model.id, model.node);
      model.rows?.entries.forEach((entry, index) => {
        this.entryModels.set(
          `${model.rows!.collectionPath}[${index}]`,
          new Map(entry.map((inEntry) => [inEntry.id, inEntry]))
        );
      });
    }
    // By value path too, for a binding or a placeholder that names one (see `PdfModelIndex`).
    this.modelIndex = new PdfModelIndex(models);
    this.texts = {
      yes: resolveLocalizedText(theme.texts.yes, locale) ?? "Yes",
      no: resolveLocalizedText(theme.texts.no, locale) ?? "No",
      empty: resolveLocalizedText(theme.texts.empty, locale) ?? "",
      required: resolveLocalizedText(theme.texts.required, locale) ?? "",
      stepOf: resolveLocalizedText(theme.texts.stepOf, locale) ?? "",
      signatureAlt: resolveLocalizedText(theme.texts.signatureAlt, locale) ?? "Signature"
    };
  }

  /** A text of a layout node in the document's language: its authored string, or the translation at `pdf › layout › nodes › node › property`. */
  public nodeText(node: ComponentNode, property: string): string | undefined {
    const value = readText(readConfig(node)[property]);
    return value === undefined
      ? undefined
      : resolveText(value, pdfNodeTextAddress(this.layoutId, node.id, property), this.locale, {
          translations: this.translations,
          catalog: this.translationCatalog
        });
  }

  /**
   * Numbers and bands the section headings once the body is rendered, in reading
   * order — a child's heading is emitted before its parent's, so counting at emission would
   * number "1.1" before "1" exists. Counters run per level from the body's top level (2).
   */
  public decorateSections(blocks: readonly PdfBlock[]): void {
    const { numbered, band } = this.theme.headings;
    if (!numbered && band === "none") {
      return;
    }
    const counters: number[] = [];
    const inHeader = new Set<string>();
    walkPdfBlocks(blocks, (block) => {
      if (block.kind === "box" && block.header) {
        for (const inner of block.header.blocks) {
          inHeader.add(inner.id);
        }
      }
      if (block.kind !== "heading" || !this.sectionHeadingIds.has(block.id)) {
        return;
      }
      if (numbered) {
        const index = Math.max(0, block.level - 2);
        counters.length = index + 1;
        for (let level = 0; level < index; level += 1) {
          counters[level] ??= 1;
        }
        counters[index] = (counters[index] ?? 0) + 1;
        block.number = counters.join(".");
      }
      // A panel's caption already sits on the panel's own band.
      if (band !== "none" && !inHeader.has(block.id)) {
        block.band = true;
      }
    });
  }

  /** Remembers a rendition's own headings — the top-level ones and a panel header's — and tags the first with the step's line. */
  private markSectionHeadings(blocks: readonly PdfBlock[], tag: string | undefined): void {
    let first = true;
    for (const block of blocks) {
      let headings: PdfHeadingBlock[] = [];
      if (block.kind === "heading") {
        headings = [block];
      } else if (block.kind === "box" && block.header) {
        headings = block.header.blocks.filter((inner) => inner.kind === "heading");
      }
      for (const heading of headings) {
        this.sectionHeadingIds.add(heading.id);
        if (first && tag !== undefined) {
          heading.tag = tag;
        }
        first = false;
      }
    }
  }

  /**
   * The AcroForm fields the document's widgets make, checked for names two owners share: a
   * field rendition's widget (named by its value path or the binding's `widgetName`) and a
   * `pdf-signature` block's `fieldName` live in one namespace, so a name a second owner takes
   * would make its widget part of the first's field, or fail. The first keeps the name and
   * `layout.duplicateWidgetName` names the second. One component's own widgets sharing a name
   * (the same component bound twice) are one field on purpose; two signature blocks are told
   * apart where they are drawn. Returns the names of the signature fields, for the layout's
   * signature settings to find the one they sign into.
   */
  public checkWidgetNames(blocks: readonly PdfBlock[]): string[] {
    // A name's first owner: the component whose widget took it, `undefined` for a signature block.
    const owners = new Map<string, string | undefined>();
    const signatures: string[] = [];
    const owner = (componentId: string | undefined): string =>
      componentId !== undefined ? `component "${componentId}"` : "a signature block";
    walkPdfBlocks(blocks, (block) => {
      if (block.kind !== "widget") {
        return;
      }
      const name = block.field.name;
      if (block.field.kind === "signature" && !signatures.includes(name)) {
        signatures.push(name);
      }
      if (!owners.has(name)) {
        owners.set(name, block.componentId);
        return;
      }
      const first = owners.get(name);
      if (first === block.componentId) {
        return;
      }
      this.warn(
        "layout.duplicateWidgetName",
        `The PDF field name "${name}" is taken by ${owner(first)} and again by ${owner(block.componentId)}; only the first is that field.`,
        block.componentId
      );
    });
    return signatures;
  }

  public resources(): PdfDocument["resources"] {
    return { images: { ...this.images } };
  }

  /** The uploaded files queued for embedding, in the order the layout met them. */
  public attachments(): PdfDocumentAttachment[] {
    return this.attachmentCollector.list();
  }

  public nextId(suffix = "block"): string {
    this.counter += 1;
    return `${suffix}-${this.counter}`;
  }

  public warn(code: string, message: string, componentId?: string): void {
    this.warnings.push({ code, message, ...(componentId ? { componentId } : {}) });
  }

  /**
   * The image resource for a picture, one per distinct picture: a URL by its text, bytes by their
   * whole content (a hash finds the candidates, the full data decides), so two pictures that share
   * a header and a size are never printed as one.
   */
  public addImage(resource: PdfImageResource): string {
    const key =
      "url" in resource
        ? `url:${resource.url}`
        : `data:${resource.type}:${resource.data.length}:${contentHash(resource.data)}`;
    const candidates = this.imageIds.get(key) ?? [];
    const existing = candidates.find((id) => {
      const held = this.images[id];
      return held !== undefined && ("url" in resource || ("data" in held && held.data === resource.data));
    });
    if (existing) {
      return existing;
    }
    const id = this.nextId("img");
    this.images[id] = resource;
    this.imageIds.set(key, [...candidates, id]);
    return id;
  }

  public ruleContext(scope: RowScope | undefined): RuleEvaluationContext {
    let scoped: Pick<RuleEvaluationContext, "rowValues" | "ancestorValues" | "hostContext"> = {};
    if (scope) {
      scoped = {
        rowValues: scope.rowValues,
        ancestorValues: scope.ancestorValues,
        hostContext: {
          ...(this.hostContext ?? {}),
          rowIndex: scope.rowIndex,
          rowNumber: scope.rowIndex + 1,
          rowCount: scope.rowCount
        }
      };
    } else if (this.hostContext) {
      scoped = { hostContext: this.hostContext };
    }
    return {
      values: this.state.values,
      regexCache: this.regexCache,
      ...(this.today !== undefined ? { today: this.today } : {}),
      ...(this.functions ? { functions: this.functions } : {}),
      ...scoped
    };
  }

  /** The document's page setup, which a page break's own setup changes field by field. */
  public documentPage: ResolvedPdfPageSetup | undefined = undefined;

  /** The most characters of one answer drawn (the layout's `limits.answerChars`); `render.truncated` warns once per component. */
  public answerChars = DEFAULT_PDF_RENDER_LIMITS.answerChars;
  private readonly truncatedReported = new Set<string>();

  /**
   * An answer's text cut to `limit` characters (default `answerChars`) with the ` […]` marker;
   * `render.truncated` warns once for `id` when anything was left out.
   */
  public cutAnswer(id: string, text: string, limit = this.answerChars): { text: string; bidiStripped: boolean } {
    const cut = cutPdfAnswer(text, limit);
    if (cut.cut && !this.truncatedReported.has(id)) {
      this.truncatedReported.add(id);
      this.warn(
        "render.truncated",
        `The answer of "${id}" runs past ${this.answerChars} characters; the rest was left out of the PDF.`,
        id
      );
    }
    return cut;
  }

  private format(model: RenderComponentModel, value: unknown): PdfFormattedValue {
    let formatted = formatPdfValue(model, this.texts, value, this.locale);
    if (formatted.text.length > this.answerChars) {
      const cut = this.cutAnswer(model.id, formatted.text);
      formatted = { ...formatted, text: cut.text, ...(cut.bidiStripped ? { bidiStripped: true } : {}) };
    }
    if (formatted.bidiStripped && !this.bidiReported) {
      this.bidiReported = true;
      this.warn(
        "text.bidiStripped",
        "Invisible direction characters typed into an answer (embeddings, overrides, isolates and direction marks) were removed; they can reorder the answer and the text around it.",
        model.id
      );
    }
    return formatted;
  }

  private formatPath(path: string, raw: unknown, scope: RowScope | undefined): string | undefined {
    if (path.startsWith("$row.") && scope) {
      // `{{$row.<key>}}` names a field by its key within the entry, which is its id
      // unless it carries a data key.
      const key = path.slice("$row.".length);
      const model = this.modelIndex.rowField(scope.collectionPath, key) ?? this.modelsById.get(key);
      return model ? this.placeholderText(model, raw) : undefined;
    }
    // A bare path names a component by id or value path, or an entry's field by its indexed path
    // (`items[0].note`): the answer is formatted and cut to `limits.answerChars` as that field's.
    // `$row.` outside a row and `$ancestor.` name a field by its key; any other `$` name is no field.
    let id: string | undefined = path;
    if (path.startsWith("$row.")) {
      id = path.slice("$row.".length);
    } else if (path.startsWith("$ancestor.")) {
      id = path.split(".").pop() ?? path;
    } else if (path.startsWith("$")) {
      id = undefined;
    }
    const model = id === undefined ? undefined : this.modelIndex.at(id);
    return model ? this.placeholderText(model, raw) : undefined;
  }

  /** A component's answer as a placeholder prints it: formatted, as its rendition prints it. */
  private placeholderText(model: RenderComponentModel, raw: unknown): string {
    return this.format(model, raw).text;
  }

  /** Text with placeholders resolved, as runs. */
  public templateRuns(text: string, scope: RowScope | undefined): PdfTextRun[] {
    const rendered = renderTemplateText(text, {
      ...this.ruleContext(scope),
      formatPath: (path, raw) => this.formatPath(path, raw, scope)
    });
    return templateSegmentsToRuns(rendered.segments);
  }

  // --- Form components through their renditions -------------------------------------------

  private styleFor(type: string, binding: PdfBindingOptions): PdfComponentStyle {
    const choice = pdfThemeChoiceFor(this.theme, type);
    return { ...(choice.style ?? {}), ...(binding.style ?? {}) };
  }

  public renderComponent(
    given: RenderComponentModel,
    binding: PdfBindingOptions,
    scope: RowScope | undefined,
    headingLevel: number,
    stepTag?: string
  ): PdfBlock[] {
    // In an entry, a field is shown, required and read-only as that entry's rules leave it.
    const model = scope ? this.inEntry(given, scope.collectionPath, scope.entryIndex) : given;
    const node = model.node;
    if (readComponentPdfOptions(node.configuration).exclude) {
      return [];
    }
    this.choice.checkKnown(model, binding);
    if (!model.visible) {
      return [];
    }
    // Inside an entry, a field of the entries takes the entry's answer, under the field's key
    // within it; an entry with nothing at that key has no answer. The model's own value is never
    // read there: a collection adds no path level, so it is whatever answer sits at the same bare
    // key outside the collection. A field outside any collection reads the entry's answer at its
    // id when the entry has one, else its own.
    const rowKey = model.rowKey ?? model.id;
    let rowValue: unknown;
    if (scope && model.rowKey !== undefined) {
      rowValue = Object.prototype.hasOwnProperty.call(scope.rowValues, rowKey) ? scope.rowValues[rowKey] : undefined;
    } else if (scope && Object.prototype.hasOwnProperty.call(scope.rowValues, rowKey)) {
      rowValue = scope.rowValues[rowKey];
    } else {
      rowValue = model.value;
    }
    const value = this.format(model, rowValue);
    let label: string | undefined;
    if (binding.label === false) {
      label = undefined;
    } else if (binding.label !== undefined) {
      label = binding.label;
    } else {
      label = model.hideLabel ? undefined : model.label;
    }
    const fieldName =
      binding.widgetName ??
      (scope ? `${scope.collectionPath}[${scope.rowIndex}].${model.rowKey ?? model.valuePath}` : model.valuePath);
    if (
      node.type === FILE_COMPONENT_TYPE &&
      (binding.attach ?? readComponentPdfOptions(node.configuration).attach) === true
    ) {
      // Whatever rendition draws it, the files themselves travel as associated files.
      for (const file of readFileAttachments(rowValue)) {
        this.attachmentCollector.add(file, model.id, label ?? model.label);
      }
    }
    if (node.collection && !scope) {
      // A collection's rendition formats its rows without rendering the fields in them: the
      // files those rows hold are gathered here, on the instance rung alone (a binding on the
      // collection says nothing about the files inside it). A repeat over the same rows adds
      // the same files, which the collector tells apart.
      collectFormAttachments(node, this.modelsById, this.state.values, this.attachmentCollector);
    }
    const declaration = this.choice.choose(model, binding);

    const context: PdfRenditionContext = {
      // An entry's answer replaces the model's, its files included: a rendition reading the
      // attachments (an image of an uploaded picture) draws the entry's, not the template's.
      model:
        rowValue === model.value
          ? model
          : {
              ...model,
              value: rowValue,
              file: model.file ? { ...model.file, attachments: readFileAttachments(rowValue) } : model.file
            },
      value,
      label,
      binding,
      style: this.styleFor(node.type, binding),
      theme: this.theme,
      texts: this.texts,
      locale: this.locale,
      translations: this.translations,
      translationCatalog: this.translationCatalog,
      textDirection: this.textDirection,
      fieldName,
      headingLevel,
      nextId: (suffix) => this.nextId(suffix ?? node.type),
      warn: (code, message) => this.warn(code, message, model.id),
      children: (slotId) => this.renderChildren(node, slotId, scope, headingLevel + 1),
      slotIds: () => this.slotIdsOf(node),
      rows: () => readCollectionRows(this.state.values, collectionPathOf(node) ?? node.id),
      rowFields: () => this.rowFieldsOf(node),
      rowFieldsAt: (position) => this.rowFieldsOf(node, position),
      format: (other, otherValue) => this.format(other, otherValue),
      answerChars: this.answerChars,
      cutAnswer: (text, limit) => this.cutAnswer(model.id, text, limit).text,
      addImage: (resource) => this.addImage(resource),
      addAttachment: (file, options) =>
        this.attachmentCollector.add(
          file,
          model.id,
          options?.description ?? label ?? model.label,
          options?.relationship
        )
    };
    try {
      const blocks = asPdfRenderer(declaration.render)(node, context);
      if (node.children && Object.keys(node.children).length > 0) {
        this.markSectionHeadings(blocks, stepTag);
      }
      return blocks;
    } catch (error) {
      if (error instanceof PdfKernelError) {
        // The policy's own refusal (a row field a collection rendition asked for), not the rendition failing.
        throw error;
      }
      this.warn(
        "rendition.failed",
        `Rendition "${declaration.id}" failed on "${model.id}": ${pdfErrorText(error)}`,
        model.id
      );
      return [];
    }
  }

  private slotIdsOf(node: ComponentNode): string[] {
    const children = node.children ?? {};
    const declared = configuredSlotIds(node);
    if (!declared) {
      return Object.keys(children);
    }
    return [...declared, ...Object.keys(children).filter((slotId) => !declared.includes(slotId))];
  }

  private renderChildren(
    node: ComponentNode,
    slotId: string | undefined,
    scope: RowScope | undefined,
    headingLevel: number
  ): PdfBlock[] {
    const slots = slotId !== undefined ? [slotId] : this.slotIdsOf(node);
    const out: PdfBlock[] = [];
    for (const slot of slots) {
      const children = slotChildren(node, slot) ?? [];
      // A wizard's steps carry the theme's step line above their headings ("Step 2 of 3").
      const steps =
        node.type === STEPS_COMPONENT_TYPE && this.texts.stepOf !== ""
          ? children.filter((child) => child.type === STEP_COMPONENT_TYPE)
          : [];
      for (const child of children) {
        const model = this.modelsById.get(child.id);
        if (model) {
          const index = steps.indexOf(child);
          const tag =
            index >= 0
              ? this.texts.stepOf
                  .replace(/\{\{\s*n\s*\}\}/g, String(index + 1))
                  .replace(/\{\{\s*total\s*\}\}/g, String(steps.length))
              : undefined;
          out.push(...this.renderComponent(model, {}, scope, headingLevel, tag));
        }
      }
    }
    return out;
  }

  /**
   * A field's model as one entry of a collection draws it: shown, required, read-only and
   * disabled as that entry's rules leave it, where its rules are read per entry; its form-level
   * model otherwise (outside a collection, or in an entry its state is the same in).
   */
  private inEntry(model: RenderComponentModel, collectionPath: string, entryIndex: number): RenderComponentModel {
    const entry = this.entryModels.get(`${collectionPath}[${entryIndex}]`)?.get(model.id);
    if (
      entry === undefined ||
      (entry.visible === model.visible &&
        entry.readOnly === model.readOnly &&
        entry.disabled === model.disabled &&
        entry.accessibility.required === model.accessibility.required)
    ) {
      return model;
    }
    return {
      ...model,
      visible: entry.visible,
      readOnly: entry.readOnly,
      disabled: entry.disabled,
      accessibility: { ...model.accessibility, required: entry.accessibility.required }
    };
  }

  /**
   * A collection's leaf fields, in authored order: those shown in some entry the answers hold (a
   * cell its rules show in one row and hide in another is a column), or, with no entry, those
   * its form-level state shows. With `position`, the fields that one row draws, as its entry's
   * rules leave them ({@link inEntry}).
   */
  private rowFieldsOf(node: ComponentNode, position?: number): RenderComponentModel[] {
    const fields = this.rowFieldCandidates(node);
    const collectionPath = collectionPathOf(node) ?? node.id;
    let entries = this.entriesByCollection.get(collectionPath);
    if (entries === undefined) {
      entries = readCollectionEntries(this.state.values, collectionPath);
      this.entriesByCollection.set(collectionPath, entries);
    }
    if (position !== undefined) {
      const entry = entries[position];
      return entry === undefined
        ? fields.filter((field) => field.visible)
        : fields.map((field) => this.inEntry(field, collectionPath, entry.index)).filter((field) => field.visible);
    }
    if (entries.length === 0) {
      return fields.filter((field) => field.visible);
    }
    return fields.filter((field) => entries.some((entry) => this.inEntry(field, collectionPath, entry.index).visible));
  }

  private rowFieldCandidates(node: ComponentNode): RenderComponentModel[] {
    const out: RenderComponentModel[] = [];
    for (const descendant of flattenComponentTree(node).slice(1)) {
      if (descendant.children && Object.keys(descendant.children).length > 0) {
        continue;
      }
      const model = this.modelsById.get(descendant.id);
      if (model && model.type !== "button") {
        // A row field is formatted, not drawn through a rendition, but what it prints follows
        // the rules a drawn field does: one the PDF excludes is left out, and the policy (about
        // whether the type is known here at all) is consulted before visibility, which leaves
        // out a field hidden by `hidden` or its rules.
        if (readComponentPdfOptions(model.node.configuration).exclude) {
          continue;
        }
        this.choice.checkKnown(model);
        out.push(model);
      }
    }
    return out;
  }
}
