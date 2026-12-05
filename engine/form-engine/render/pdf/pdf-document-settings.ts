/**
 * The document-level settings a PDF layout carries, read for the kernel: the page setting over
 * another, a setting the layout or its root sets, the signature, the archival profile with its
 * output intent and the submission attached as data, and the warnings the choice of layout and
 * the option sources have to give. A layout's own text is read in the document's locale here too.
 */
import { resolveLocalizedText } from "../../core/localization/localized-text.js";
import { resolveText, type TextSources } from "../../core/localization/translations.js";
import { pdfLayoutTextAddress } from "./pdf-text-addresses.js";
import type { LocalizedText } from "../../core/schema/contracts.js";
import type { ComponentNode } from "../../core/schema/types.js";
import {
  DEFAULT_PDF_ATTACHMENT_NAME,
  readComponentPdfOptions,
  builtinProfileOf,
  pdfAPart,
  resolvePdfConformance,
  type PdfGeneratedLayout,
  type PdfLayoutSelection,
  type PdfOutputIntentConfiguration,
  type PdfTemplateLayout,
  type ResolvedPdfConformance
} from "../../core/schema/pdf-layout.js";
import { resolvePdfSignatureConfiguration } from "../../core/schema/pdf-signature-configuration.js";
import { kernelStableStringify } from "../../validation/wasm/portable-kernel.js";
import type { RenderComponentModel } from "../core/component-model.js";
import type { PdfSignatureSettings } from "./pdf-abi.js";
import type { PdfAttachment, PdfDocumentConformance, PdfOutputIntent, PdfWarning } from "./pdf-document.js";
import { bytesToBase64 } from "./pdf-provider.js";
import type { ResolvedPdfTheme } from "./pdf-theme.js";
import { isRecord } from "../../core/util/values.js";
import { buildDataPaths } from "../../core/tree/data-scope.js";
import { ANSWER_MASK, isMaskedAnswerType } from "../core/answer-mask.js";

/**
 * A layout's text in `locale`, from the `pdf › <layoutId> › <path>` entry of the form's map or
 * the host's catalog, else the authored string. The path is built from the layout's own ids and
 * property names (see pdf-text-addresses.ts); never an index.
 */
export function layoutText(
  authored: string | undefined,
  layoutId: string,
  propertyPath: string,
  locale: string,
  sources: TextSources
): string | undefined {
  return authored === undefined
    ? undefined
    : resolveText(authored, pdfLayoutTextAddress(layoutId, propertyPath), locale, sources);
}

/**
 * A page setting over another, field by field: what `over` sets wins, the rest is `under`'s, and
 * the margins merge side by side. Either may be absent or not a record (then the other stands).
 */
export function overPageSetting(over: unknown, under: unknown): unknown {
  if (!isRecord(over)) {
    return under;
  }
  if (!isRecord(under)) {
    return over;
  }
  const merged: Record<string, unknown> = { ...under };
  for (const [key, value] of Object.entries(over)) {
    if (value !== undefined) {
      merged[key] = value;
    }
  }
  if (isRecord(over.margins) && isRecord(under.margins)) {
    const margins: Record<string, unknown> = { ...under.margins };
    for (const [side, value] of Object.entries(over.margins)) {
      if (value !== undefined) {
        margins[side] = value;
      }
    }
    merged.margins = margins;
  }
  return merged;
}

export function readLayoutSetting<T>(
  layout: PdfGeneratedLayout,
  key:
    | "page"
    | "accessibility"
    | "conformance"
    | "attachments"
    | "signature"
    | "limits"
    | "renditionDefaults"
    | "theme"
    | "name"
): T | undefined {
  const own = (layout as unknown as Record<string, unknown>)[key];
  if (own !== undefined) {
    return own as T;
  }
  const root = isRecord(layout.root.configuration) ? layout.root.configuration : {};
  return root[key] as T | undefined;
}

/**
 * The layout's signature settings as the kernel takes them: the tolerant read,
 * the reason in the document's locale. `undefined` when the layout says nothing.
 */
export function signatureSettings(
  setting: unknown,
  layoutId: string,
  locale: string,
  sources: TextSources,
  knownFields: readonly string[] | undefined,
  warnings: PdfWarning[]
): PdfSignatureSettings | undefined {
  const configuration = resolvePdfSignatureConfiguration(setting);
  if (!configuration) {
    return undefined;
  }
  const { reason, ...rest } = configuration;
  const resolvedReason = layoutText(reason, layoutId, "signature.reason", locale, sources);
  if (configuration.field !== undefined && knownFields !== undefined && !knownFields.includes(configuration.field)) {
    warnings.push({
      code: "signature.fieldMissing",
      message: `The layout signs into the field "${configuration.field}", but no pdf-signature block in it is named so; a new field will be made instead.`
    });
  }
  return { ...rest, ...(resolvedReason !== undefined && resolvedReason !== "" ? { reason: resolvedReason } : {}) };
}

/** The output intent as the kernel takes it: an inline profile resolved to bytes here, any other left for the host. */
function outputIntentFor(configuration: PdfOutputIntentConfiguration): PdfOutputIntent {
  const source = configuration.profile;
  // A built-in profile brings its own names as a set (the kernel has the bytes), unless the
  // layout names the condition itself; an uploaded one is named after its file.
  const builtin = configuration.identifier === undefined ? builtinProfileOf(source) : undefined;
  const identifier = configuration.identifier ?? builtin?.identifier ?? source.name.replace(/\.[^.]+$/, "");
  const registry = configuration.registry ?? builtin?.registry;
  return {
    profile: source.storage === "base64" && typeof source.data === "string" ? { data: source.data } : { source },
    identifier,
    info: configuration.info ?? builtin?.info ?? identifier,
    ...(registry ? { registry } : {})
  };
}

/**
 * The archival profile a layout asks for: the layout's own `conformance`, else the
 * theme's level and output condition — each tier on its own, so a layout may set the level
 * and inherit the theme's profile. `undefined` when neither asks for PDF/A.
 */
function resolveConformanceFor(
  setting: unknown,
  theme: ResolvedPdfTheme,
  warnings: PdfWarning[]
): { resolved: ResolvedPdfConformance; conformance: PdfDocumentConformance } | undefined {
  const declared = resolvePdfConformance(setting);
  const pdfa = declared?.pdfa ?? theme.pdfa;
  if (!pdfa) {
    return undefined;
  }
  const resolved: ResolvedPdfConformance = declared ?? {
    pdfa,
    attachData: false,
    attachment: { name: DEFAULT_PDF_ATTACHMENT_NAME }
  };
  const outputIntent = declared?.outputIntent ?? theme.outputIntent;
  if (isRecord(setting) && setting.attachData === true && pdfAPart(pdfa) !== 3) {
    warnings.push({
      code: "pdfa.attachments",
      message: `The submission data is only embedded under PDF/A-3; the layout asks for PDF/A-${pdfa}, so nothing was attached.`
    });
  }
  return {
    resolved,
    conformance: { pdfa, ...(outputIntent ? { outputIntent: outputIntentFor(outputIntent) } : {}) }
  };
}

/** A value written as the mask: a non-empty answer of a secret type; no answer stays as it is. */
function maskedValue(value: unknown): unknown {
  return value === undefined || value === null || (typeof value === "string" && value.trim() === "")
    ? value
    : ANSWER_MASK;
}

/**
 * The submission values with every secret answer (a password) written as the mask, as the page
 * prints it. A field is found by its data path (`pin`, `billing.pin`, `items[].pin`), whether the
 * values hold its entries as a list of rows or as flat indexed keys (`items[0].pin`).
 */
function maskedSubmissionValues(root: ComponentNode, values: Record<string, unknown>): Record<string, unknown> {
  const masked = new Set<string>();
  const paths = buildDataPaths(root);
  const walk = (node: ComponentNode): void => {
    if (isMaskedAnswerType(node.type)) {
      const path = paths.get(node.id);
      if (path !== undefined) {
        masked.add(path);
      }
    }
    for (const group of Object.values(node.children ?? {})) {
      group.forEach(walk);
    }
  };
  walk(root);
  if (masked.size === 0) {
    return values;
  }
  const visit = (value: unknown, shape: string): unknown => {
    if (masked.has(shape)) {
      return maskedValue(value);
    }
    if (Array.isArray(value)) {
      return value.map((entry) => visit(entry, `${shape}[]`));
    }
    if (isRecord(value)) {
      const out: Record<string, unknown> = Object.create(null) as Record<string, unknown>;
      for (const [key, inner] of Object.entries(value)) {
        out[key] = visit(inner, shape === "" ? key.replace(/\[\d+\]/g, "[]") : `${shape}.${key}`);
      }
      return out;
    }
    return value;
  };
  return visit(values, "") as Record<string, unknown>;
}

/** The submission values as an associated file: stable-key JSON, so the same answers give the same bytes on every host. */
function submissionAttachment(
  root: ComponentNode,
  layoutId: string,
  locale: string,
  values: Record<string, unknown>,
  attachment: ResolvedPdfConformance["attachment"],
  sources: TextSources,
  fallbackDescription: LocalizedText | undefined
): PdfAttachment {
  const json = kernelStableStringify({
    form: root.id,
    layout: layoutId,
    locale,
    values: maskedSubmissionValues(root, values)
  });
  return {
    name: attachment.name,
    mimeType: "application/json",
    // The layout's own description is a string translated under the layout; the theme's fallback is host data.
    description:
      layoutText(attachment.description, layoutId, "conformance.attachment.description", locale, sources) ??
      resolveLocalizedText(fallbackDescription, locale) ??
      "Submission data",
    relationship: "Data",
    data: bytesToBase64(new TextEncoder().encode(json))
  };
}

/** A layout's conformance with the submission attached when it asks for that. */
export function documentConformance(
  layout: PdfGeneratedLayout | PdfTemplateLayout,
  setting: unknown,
  theme: ResolvedPdfTheme,
  root: ComponentNode,
  locale: string,
  values: Record<string, unknown>,
  sources: TextSources,
  warnings: PdfWarning[]
): PdfDocumentConformance | undefined {
  const found = resolveConformanceFor(setting, theme, warnings);
  if (!found) {
    return undefined;
  }
  if (!found.resolved.attachData) {
    return found.conformance;
  }
  return {
    ...found.conformance,
    attachments: [
      submissionAttachment(
        root,
        layout.id,
        locale,
        values,
        found.resolved.attachment,
        sources,
        theme.texts.attachmentDescription
      )
    ]
  };
}

/**
 * What the choice of layout has to say: an id asked for that names no usable layout
 * (the form lacks it, or has it but cannot render it), and each condition that could not be
 * evaluated — counted as not holding, so the next layout, the default or the first printed.
 */
export function layoutSelectionWarnings(selection: PdfLayoutSelection, layoutId: string | undefined): PdfWarning[] {
  const warnings: PdfWarning[] = [];
  if (!selection.layout && layoutId !== undefined) {
    warnings.push({
      code: "layout.notFound",
      message: `The form has no usable PDF layout "${layoutId}"; a layout derived from the form was used.`
    });
  }
  for (const failure of selection.failed) {
    warnings.push(
      failure.reason === "invalid"
        ? {
            code: "layout.conditionInvalid",
            message: `The condition of PDF layout "${failure.layoutId}" is not one the evaluator can run; it counted as not holding.`
          }
        : {
            code: "layout.conditionFailed",
            message: `The condition of PDF layout "${failure.layoutId}" could not be evaluated (${failure.message ?? "unknown error"}); it counted as not holding.`
          }
    );
  }
  return warnings;
}

/**
 * A component whose option source failed (or had not answered) when the PDF was built prints
 * with no options to list: a checklist shows none of them, and a picked answer reads as its
 * stored value rather than its label. `options.unavailable` says so, once per component the PDF
 * does not leave out.
 */
export function optionWarnings(components: readonly RenderComponentModel[]): PdfWarning[] {
  const warnings: PdfWarning[] = [];
  for (const model of components) {
    const status = model.optionState.status;
    if ((status !== "error" && status !== "loading") || readComponentPdfOptions(model.node.configuration).exclude) {
      continue;
    }
    const source = model.optionState.sourceId !== undefined ? ` "${model.optionState.sourceId}"` : "";
    const why =
      status === "loading"
        ? "had not answered"
        : `failed${model.optionState.error !== undefined && model.optionState.error !== "" ? ` (${model.optionState.error})` : ""}`;
    warnings.push({
      code: "options.unavailable",
      message: `The option source${source} of "${model.id}" ${why}; the PDF lists none of its options, and its answer prints as stored.`,
      componentId: model.id
    });
  }
  return warnings;
}
