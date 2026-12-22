/**
 * Uploaded files on their way into a PDF. A `file` component's value is the
 * attachment envelope — the bytes inline when its storage is `base64`, a reference
 * the host resolves otherwise. This module turns those envelopes into the document's
 * `attachments`: one entry per distinct file, the layout's budget applied from the envelope's
 * declared size or its inline bytes' length, whichever is larger, before any bytes are copied
 * — and again over the decoded bytes once a host storage's files are resolved
 * ({@link enforceAttachmentBudget}) — and every decision reported as a warning a host
 * can act on — or, under the `fail` policy, as the `attachment_budget` refusal.
 */
import {
  FILE_COMPONENT_TYPE,
  formatFileSize,
  isBase64FileAttachment,
  readFileAttachments,
  type FileAttachment
} from "../../core/schema/file-upload.js";
import {
  readComponentPdfOptions,
  type PdfAssetSource,
  type PdfAttachmentPolicy
} from "../../core/schema/pdf-layout.js";
import type { ComponentNode } from "../../core/schema/types.js";
import { collectionPathOf } from "../../core/tree/data-scope.js";
import { kernelBase64DecodedLength } from "../../validation/wasm/kernel/field-constraints.js";
import { kernelStableStringify } from "../../validation/wasm/kernel/serialization.js";
import type { RenderComponentModel } from "../core/component-model.js";
import { PdfKernelError } from "./pdf-abi.js";
import {
  isResolvedPdfAttachment,
  type PdfAttachmentRelationship,
  type PdfDocumentAttachment,
  type PdfWarning
} from "./pdf-document.js";
import { pdfMessageText, readCollectionRows } from "./pdf-values.js";
import { attachmentMimeType, sanitizeAttachmentName } from "./pdf-attachment-names.js";
import { refusedAttachmentType } from "./pdf-attachment-sniff.js";

// An embedded file's name and type, and the sniff that refuses one, have their own modules; their importers still find them here.
export { PDF_ATTACHMENT_MIME_FALLBACK, attachmentMimeType, sanitizeAttachmentName } from "./pdf-attachment-names.js";
export { claimedMediaType, refusedAttachmentType } from "./pdf-attachment-sniff.js";

/** The relationship an uploaded file declares to the document: supporting material, not its data. */
export const PDF_UPLOAD_RELATIONSHIP: PdfAttachmentRelationship = "Supplement";

/**
 * The document entry for one uploaded file: its bytes when the value holds them, else the
 * envelope for the host to resolve (`resolvePdfAttachments`) — the same envelope a template or
 * an ICC profile travels in, so the host's template resolver serves it.
 */
export function uploadedAttachment(
  file: FileAttachment,
  componentId: string,
  description?: string,
  relationship: PdfAttachmentRelationship = PDF_UPLOAD_RELATIONSHIP
): PdfDocumentAttachment {
  const common = {
    name: sanitizeAttachmentName(file.name),
    mimeType: attachmentMimeType(file.type),
    ...(description !== undefined && description !== "" ? { description } : {}),
    relationship,
    componentId
  };
  if (isBase64FileAttachment(file)) {
    return { ...common, data: file.data };
  }
  return { ...common, source: file as PdfAssetSource };
}

/** A character no unwrapped base64 string holds: whitespace, a data URL's prefix, anything else. */
const NOT_PLAIN_BASE64 = /[^A-Za-z0-9+/=]/;

/** The byte length a base64 string decodes to, without decoding it: whitespace and padding are not counted. */
export function base64DecodedLength(data: string): number {
  // Unwrapped base64 is measured by its length less its padding, found with native searches, so
  // a sandboxed program does not walk megabytes of upload in interpreted code to learn its size.
  if (NOT_PLAIN_BASE64.test(data)) {
    return kernelBase64DecodedLength(data);
  }
  let padding = 0;
  for (let at = data.indexOf("="); at >= 0; at = data.indexOf("=", at + 1)) {
    padding += 1;
  }
  return Math.floor(((data.length - padding) * 3) / 4);
}

/**
 * The same file picked twice — bound twice in a layout, or once per row of an unchanged repeat — is
 * embedded once. Two keys tell files apart: the whole content (the inline base64 itself, or the
 * storage reference), and the name and size. The content key is the string as it is, so files
 * that differ anywhere in their bytes never meet.
 */
function dedupeKey(file: FileAttachment): { content: string; meta: string } {
  if (isBase64FileAttachment(file)) {
    return { content: file.data, meta: `data:${file.name}:${file.size}` };
  }
  const ref = (file as { ref?: unknown }).ref;
  return {
    content: `ref:${file.storage}:${ref === undefined ? "" : kernelStableStringify(ref)}`,
    meta: `ref:${file.name}:${file.size}`
  };
}

/**
 * Gathers the uploaded files one document embeds. The budget charges each file the larger of its
 * envelope's declared size and its inline bytes' length; a file that would take the total past it
 * is skipped with a warning (a later, smaller one may still fit) or, under `fail`, refuses the
 * document. A file a host storage keeps is charged its declared size here and its real one once
 * its bytes are resolved ({@link enforceAttachmentBudget}).
 */
export class PdfAttachmentCollector {
  private readonly entries: PdfDocumentAttachment[] = [];
  /** Content key -> the name-and-size keys seen with it. */
  private readonly seen = new Map<string, Set<string>>();
  private used = 0;

  /**
   * `storageOf` names the storage a file field keeps its uploads in (its `configuration.storage`),
   * by the field's id: an upload whose envelope names another storage is the person's choice, not
   * the author's, and is never attached (nor handed to the host's resolver to fetch).
   */
  public constructor(
    private readonly policy: PdfAttachmentPolicy,
    private readonly warn: (warning: PdfWarning) => void,
    private readonly storageOf?: (componentId: string) => string | undefined
  ) {}

  public add(
    file: FileAttachment,
    componentId: string,
    description?: string,
    relationship?: PdfAttachmentRelationship
  ): void {
    const key = dedupeKey(file);
    if (this.seen.get(key.content)?.has(key.meta)) {
      return;
    }
    const configured = this.storageOf?.(componentId);
    if (configured !== undefined && file.storage !== configured) {
      this.warn({
        code: "attachment.unresolved",
        message: `"${pdfMessageText(file.name)}" from "${componentId}" is not attached: its storage "${file.storage}" is not the field's "${configured}".`,
        componentId
      });
      return;
    }
    // Executable, script and HTML content is never embedded.
    const refusedWhy = refusedAttachmentType(
      file.type,
      isBase64FileAttachment(file) ? file.data : undefined,
      file.name
    );
    if (refusedWhy !== undefined) {
      const message = `"${pdfMessageText(file.name)}" from "${componentId}" is not attached: ${refusedWhy} (attachment.refusedType).`;
      if (this.policy.onExceeded === "fail") {
        throw new PdfKernelError("attachment_budget", message);
      }
      this.warn({ code: "attachment.refusedType", message, componentId });
      return;
    }
    // Charge the larger of the declared size and the inline bytes' decoded length, so a
    // lying envelope cannot slip past the budget.
    const declared = Number.isFinite(file.size) && file.size > 0 ? file.size : 0;
    const decoded = isBase64FileAttachment(file) ? base64DecodedLength(file.data) : 0;
    const size = Math.max(declared, decoded);
    // Inline bytes well past the declared size are a lie, not rounding: refused like an over-budget file.
    if (decoded > declared * 1.01 + 1024) {
      const message = `"${pdfMessageText(file.name)}" from "${componentId}" holds ${formatFileSize(decoded)} but declares ${formatFileSize(declared)} (file.sizeMismatch).`;
      if (this.policy.onExceeded === "fail") {
        throw new PdfKernelError("attachment_budget", message);
      }
      this.warn({ code: "file.sizeMismatch", message: message + " It was not attached.", componentId });
      return;
    }
    if (this.used + size > this.policy.budgetBytes) {
      const budget = formatFileSize(this.policy.budgetBytes);
      if (this.policy.onExceeded === "fail") {
        throw new PdfKernelError(
          "attachment_budget",
          `Attaching "${pdfMessageText(file.name)}" (${formatFileSize(size)}) from "${componentId}" takes the document past its ${budget} attachment budget; raise attachments.budgetMb or set attachments.onExceeded to "skip".`
        );
      }
      this.warn({
        code: "attachment.skipped",
        message: `"${pdfMessageText(file.name)}" (${formatFileSize(size)}) from "${componentId}" was not attached: the document's ${budget} attachment budget is used up.`,
        componentId
      });
      return;
    }
    const metas = this.seen.get(key.content) ?? new Set<string>();
    metas.add(key.meta);
    this.seen.set(key.content, metas);
    this.used += size;
    this.entries.push(uploadedAttachment(file, componentId, description, relationship));
  }

  /** The entries so far, in the order they were added. */
  public list(): PdfDocumentAttachment[] {
    return [...this.entries];
  }
}

/**
 * Whether the bytes a host storage returned for an envelope are not the file it declares: any
 * byte more than its declared `size` (the budget charged that size before the bytes were
 * fetched), or fewer by more than 1 % and 1 KiB. A size that is not a finite, non-negative number
 * declares nothing, so any bytes disagree with it.
 */
export function resolvedSizeMismatch(declared: unknown, actual: number): boolean {
  const size = typeof declared === "number" && Number.isFinite(declared) && declared >= 0 ? declared : 0;
  return actual > size || actual < size - (size * 0.01 + 1024);
}

/**
 * The budget charged again over uploaded files whose bytes are in hand, in order: each resolved
 * file is charged its decoded length. A file that carries the size its envelope declared
 * (`declaredSize`: the bytes came from a host storage) and disagrees with it
 * ({@link resolvedSizeMismatch}) is left out with `file.sizeMismatch`, and one that takes the
 * total past `policy.budgetBytes` with `attachment.skipped`; under `fail` either refuses the
 * document with the `attachment_budget` code. An entry still waiting for its bytes is kept and
 * charged nothing (it embeds nothing). Without a policy only the size check applies, as `skip`.
 * Returns the entries kept.
 */
export function enforceAttachmentBudget(
  attachments: readonly PdfDocumentAttachment[],
  policy: PdfAttachmentPolicy | undefined,
  warn: (warning: PdfWarning) => void
): PdfDocumentAttachment[] {
  const kept: PdfDocumentAttachment[] = [];
  const fail = policy?.onExceeded === "fail";
  let used = 0;
  for (const attachment of attachments) {
    if (!isResolvedPdfAttachment(attachment)) {
      kept.push(attachment);
      continue;
    }
    const from = attachment.componentId !== undefined ? ` from "${attachment.componentId}"` : "";
    const componentId = attachment.componentId !== undefined ? { componentId: attachment.componentId } : {};
    const actual = base64DecodedLength(attachment.data);
    if (attachment.declaredSize !== undefined && resolvedSizeMismatch(attachment.declaredSize, actual)) {
      const declared =
        typeof attachment.declaredSize === "number" && Number.isFinite(attachment.declaredSize)
          ? Math.max(0, attachment.declaredSize)
          : 0;
      // The real size stays out of the message: the bytes came from the host's storage, and a
      // caller who chose the envelope must not learn the size of a file it cannot read.
      const message = `"${pdfMessageText(attachment.name)}"${from} does not hold the ${formatFileSize(declared)} it declares (file.sizeMismatch).`;
      if (fail) {
        throw new PdfKernelError("attachment_budget", message);
      }
      warn({ code: "file.sizeMismatch", message: message + " It was not attached.", ...componentId });
      continue;
    }
    if (policy && used + actual > policy.budgetBytes) {
      const budget = formatFileSize(policy.budgetBytes);
      if (fail) {
        throw new PdfKernelError(
          "attachment_budget",
          `Attaching "${pdfMessageText(attachment.name)}" (${formatFileSize(actual)})${from} takes the document past its ${budget} attachment budget; raise attachments.budgetMb or set attachments.onExceeded to "skip".`
        );
      }
      warn({
        code: "attachment.skipped",
        message: `"${pdfMessageText(attachment.name)}" (${formatFileSize(actual)})${from} was not attached: the document's ${budget} attachment budget is used up.`,
        ...componentId
      });
      continue;
    }
    used += actual;
    kept.push(attachment);
  }
  return kept;
}

/**
 * The uploaded files a template layout embeds: every visible, non-excluded `file` component
 * with `pdf.attach` on — a template layout has no `pdf-field` bindings, so the instance rung
 * decides alone. Inside a collection, each row's files; a nested collection follows its own
 * rows only through the outermost path the state keys them under.
 */
export function collectFormAttachments(
  root: ComponentNode,
  modelsById: ReadonlyMap<string, RenderComponentModel>,
  values: Record<string, unknown>,
  collector: PdfAttachmentCollector
): void {
  const visit = (node: ComponentNode, collectionPath: string | undefined): void => {
    if (node.type === FILE_COMPONENT_TYPE) {
      const model = modelsById.get(node.id);
      const options = readComponentPdfOptions(node.configuration);
      if (model && model.visible && options.attach === true && !options.exclude) {
        // An entry names the field by its key within the entry.
        const rowKey = model.rowKey ?? node.id;
        const files = collectionPath
          ? readCollectionRows(values, collectionPath).flatMap((row) => readFileAttachments(row[rowKey]))
          : (model.file?.attachments ?? []);
        for (const file of files) {
          collector.add(file, model.id, model.label);
        }
      }
    }
    const nextPath = collectionPathOf(node) ?? collectionPath;
    for (const children of Object.values(node.children ?? {})) {
      for (const child of children) {
        visit(child, nextPath);
      }
    }
  };
  visit(root, undefined);
}
