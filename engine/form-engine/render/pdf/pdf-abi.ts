/**
 * The PDF program ABI: the messages a host exchanges with the portable PDF
 * program, whether it imports the program in-process or evaluates it inside QuickJS-WASM on
 * a JVM. Versioned on its own, apart from the validation ABI (`WASM_ABI_VERSION`), because the
 * two programs ship and evolve separately.
 *
 * Everything here is plain JSON. Bytes travel as base64. Time and identity come from the host
 * in `env`; the program never reads a clock or a random source, which is what makes the same
 * request yield the same bytes on every host.
 */
import type { TranslationCatalog, LocalizedText, ResolvedDataSourceItem } from "../../core/schema/contracts.js";
import type { FormTranslations } from "../../core/localization/translations.js";
import type { ComponentNode } from "../../core/schema/types.js";
import type { FormulaErrorPolicy } from "../../core/expressions/expression.js";
import type { EffectiveNodeState } from "../../core/state/effective-state.js";
import type {
  PdfAClaim,
  PdfAConformance,
  PdfAttachmentPolicy,
  PdfAttachmentPolicyOptions,
  PdfConfiguration,
  PdfLayoutChoice,
  PdfLayoutDocument,
  PdfTemplateFillOptions
} from "../../core/schema/pdf-layout.js";
import type { PdfDocument, PdfDocumentAttachment, PdfDocumentConformance, PdfWarning } from "./pdf-document.js";
import type { PdfThemeDefinition, PdfThemeColors, PdfTypography } from "./pdf-theme.js";
import type { PdfFillArea, PdfFillPlan, PdfFillValue } from "./pdf-template.js";
import type {
  PdfSignatureCompletion,
  PdfSignatureReport,
  PdfSignatureSpec,
  PdfSigningHandoff
} from "./pdf-abi-signature.js";

// The signature messages have their own module; their importers still find them here.
export { PDF_SIGNATURE_COMMITMENT_TYPES } from "./pdf-abi-signature.js";
export type {
  PdfLaterChange,
  PdfLaterChangeKind,
  PdfLaterRevisionsReport,
  PdfSignatureAlgorithm,
  PdfSignatureAppearance,
  PdfSignatureCertify,
  PdfSignatureChanges,
  PdfSignatureCommitment,
  PdfSignatureCommitmentType,
  PdfSignatureCompletion,
  PdfSignatureDetails,
  PdfSignatureReport,
  PdfSignatureSettings,
  PdfSignatureSigner,
  PdfSignatureSpec,
  PdfSignatureSubFilter,
  PdfSigningHandoff,
  PdfTimestampReport
} from "./pdf-abi-signature.js";

/**
 * The version of this contract. A host and a program speak to each other only within one major
 * ({@link pdfAbiCompatible}); the program's `capabilities` reply names its version and its
 * kernel's, and each operation's message shapes are the types below.
 */
export const PDF_ABI_VERSION = "1.1.0";

export type PdfKernelOp =
  | "capabilities"
  | "document"
  | "build"
  | "render"
  | "layout"
  | "fill"
  | "inspect"
  | "sign"
  | "complete"
  | "timestampRequest"
  | "verify";

/** A font the kernel may embed: TrueType or OpenType bytes and what they are. */
export interface PdfFontResource {
  id: string;
  family: string;
  /** CSS weight; 400 regular, 700 bold. Default 400. */
  weight?: number;
  style?: "normal" | "italic";
  /** The font file, base64. */
  data: string;
  /** Unicode script tags (`Latn`, `Arab`, `Hani`, …) the font covers, when the host knows. */
  coverage?: string[];
}

/** What only the host knows: when this is, and what to call the document. */
export interface PdfKernelEnv {
  /** ISO 8601 instant used for the creation and modification dates. */
  createdAt: string;
  /** Stable identity of the document; hashed into the trailer `/ID`. */
  documentId: string;
  producer?: string;
  creator?: string;
}

export interface PdfRenderOptions {
  /** Object streams and compressed cross-reference; smaller files, slower to write. Default off. */
  compact?: boolean;
  /** Overrides the document's own `accessibility.tagged`. */
  tagged?: boolean;
  /**
   * Overrides the document's own `conformance.pdfa`: a level to declare, or `false`
   * for an ordinary PDF whatever the layout says. The document's output intent and attachments
   * still apply when a level is in force.
   */
  pdfa?: PdfAClaim | false;
}

/**
 * What to do with a bound component whose type offers no PDF rendition at all — not built in,
 * not registered by a plugin module, not in a definition the host wired. `ignore`
 * draws it with the generic rendition for its shape and says nothing; `warn` (the default)
 * does the same and reports `component.unknown`; `fail` refuses the document with the
 * `unknown_component` failure. The verdict is about the schema and the layout, not the
 * answers: a component hidden by a rule counts, one the author excluded from PDFs does not.
 */
export type PdfUnknownComponentPolicy = "ignore" | "warn" | "fail";

export const DEFAULT_PDF_UNKNOWN_COMPONENT_POLICY: PdfUnknownComponentPolicy = "warn";

/** The inputs the model-building layer needs; a non-JS host sends exactly these for `document`. */
export interface PdfDocumentInputs {
  form: ComponentNode;
  /** The layout to render, or the definition's block plus an id to pick from. Either wins over every layout's `when`. */
  layout?: PdfLayoutDocument;
  pdf?: PdfConfiguration;
  layoutId?: string;
  /**
   * The answers, keyed by value path as a submission carries them: what prints, and — when
   * neither `layout` nor `layoutId` is given — what a layout's `when` reads to choose one.
   * Send the sandbox's validated `values`, so the choice is the browser's.
   */
  values: Record<string, unknown>;
  locale: string;
  /** The host's translation catalog (host data: an entry here wins over the definition's own). */
  translations?: TranslationCatalog;
  /**
   * The definition's own translations, `FormDefinition.translations`: the program
   * resolves the form's texts and a layout's (`pdf › <layoutId> › …`) from them, as the
   * browser's render does. A non-JS host sends the map with the definition it prints.
   */
  formTranslations?: FormTranslations;
  /**
   * The definition's `kinds` map, `FormDefinition.kinds`: each plugin or design-system type the
   * form uses → the engine type it is read as. The program prints such a component as its base
   * (a `gcds-date` as a date) without the plugin's or the binding's code. A non-JS host sends the
   * map with the definition it prints.
   */
  kinds?: Record<string, string>;
  /** Resolved data-source options per component id (the host resolves sources; the program never fetches). */
  optionSnapshot?: Record<string, ResolvedDataSourceItem[]>;
  /** Effective visibility per component id. Absent: rules are evaluated inside the program. */
  effectiveStates?: Record<string, EffectiveNodeState>;
  /**
   * The states of the nodes inside a repeating section (a data grid's rows among them) whose
   * rules are read per entry, keyed as the shared fold's `rows` (the validation program's
   * `effectiveRowState`): entry key prefix (`items[0]`) -> component id -> its effective state in
   * that entry. A node or an entry not listed prints by {@link effectiveStates}. Absent: worked
   * out inside the program from the rules when `effectiveStates` is absent too; with
   * `effectiveStates` present, every entry prints by the form-level state. Since ABI 1.1.0.
   */
  effectiveRowStates?: Record<string, Record<string, EffectiveNodeState>>;
  /**
   * Each entry's requiredness of the fields in a section with a `requiredWhen`, keyed as the
   * fold's `rowRequired`: entry key prefix -> component id -> required. Read and worked out as
   * {@link effectiveRowStates} is. Since ABI 1.1.0.
   */
  effectiveRowRequired?: Record<string, Record<string, boolean>>;
  /**
   * Each component's requiredness, keyed as the fold's `required`: component id ->
   * `configuration.required` or its `requiredWhen` holding — what the required marker reads.
   * Read and worked out as {@link effectiveRowStates} is: absent with `effectiveStates` sent, only
   * `configuration.required` marks a field. Since ABI 1.1.0.
   */
  effectiveRequired?: Record<string, boolean>;
  theme?: PdfThemeDefinition;
  title?: LocalizedText;
  hostContext?: Record<string, unknown>;
  /** Default `warn`. */
  unknownComponents?: PdfUnknownComponentPolicy;
  /** The budget for the uploaded files the document embeds. Default 4 MiB, `skip`. */
  attachments?: PdfAttachmentPolicyOptions;
  /**
   * The host's calendar day, `YYYY-MM-DD`, read by `today()` in a layout's `when`, a rule and
   * an expression source. Absent: a clock-reading rule is treated as unevaluable and
   * never holds. A server sends its own day; the browser's PDF sends the same snapshot the
   * runtime computed with.
   */
  today?: string;
  /**
   * What to do with a rule the program cannot parse: `fail` (the default)
   * refuses with the `formula_invalid` code; `warn`, the explicit opt-in, drops it and reports
   * `formula.invalid`. Overrides the form's own `configuration.formulaErrors`.
   */
  formulaErrors?: FormulaErrorPolicy;
  /**
   * What to do with a `matches` pattern of a catastrophic shape in a layout or field formula (a
   * repeat of a repeat such as `(x+)+`, a repeated back-reference): `refuse` (the
   * default) reads it as a `pattern.risky` problem, judged by `formulaErrors`; `allow` compiles it.
   *
   */
  riskyPatterns?: "refuse" | "allow";
}

export interface PdfTemplateBytes {
  /** The template PDF, base64. */
  data: string;
}

/** Any PDF, base64 — what `sign`, `complete` and `verify` take. */
export interface PdfBytes {
  data: string;
}

/** An embedded file as `verify` reports it, so a host can check what the signature sealed. */
export interface PdfAttachmentReport {
  name: string;
  /** SHA-256 of the file's bytes, base64. */
  sha256: string;
  relationship?: string;
  size: number;
}

/** What `inspect` says about embedded files: nothing, their digests, or their bytes as well. */
export type PdfInspectAttachments = "none" | "digest" | "data";

/** An embedded file as `inspect` reports it: the digest report, its type and description, and its bytes when asked. */
export interface PdfEmbeddedFileInfo extends PdfAttachmentReport {
  /** The stream's `/Subtype`, a MIME type. */
  mimeType?: string;
  description?: string;
  /** The file's bytes, base64 — only for `attachments: "data"`. */
  data?: string;
}

export type PdfKernelRequest =
  | { abi: string; op: "capabilities" }
  | ({
      abi: string;
      op: "document";
      fonts: PdfFontResource[];
      env: PdfKernelEnv;
      options?: PdfRenderOptions;
      /** For a template layout whose source is not inline: the bytes the host resolved. */
      template?: PdfTemplateBytes;
      /** Prepare a signature over the result: the layout's settings, these keys over them, the certificates from here. */
      signature?: PdfSignatureSpec;
    } & PdfDocumentInputs)
  | ({ abi: string; op: "build" } & PdfDocumentInputs)
  | {
      abi: string;
      op: "render";
      document: PdfDocument;
      fonts: PdfFontResource[];
      env: PdfKernelEnv;
      options?: PdfRenderOptions;
      signature?: PdfSignatureSpec;
    }
  | { abi: string; op: "layout"; document: PdfDocument; fonts: PdfFontResource[]; env: PdfKernelEnv }
  | {
      abi: string;
      op: "fill";
      template: PdfTemplateBytes;
      values: Record<string, PdfFillValue>;
      /** Answers drawn onto the pages; absent or empty, none. */
      areas?: PdfFillArea[];
      fonts: PdfFontResource[];
      env: PdfKernelEnv;
      options: Required<PdfTemplateFillOptions>;
      /** The archival profile to keep through the fill; absent, the template is filled as any PDF. */
      conformance?: PdfDocumentConformance;
      /** Uploaded files to embed; absent or empty, none. */
      attachments?: PdfDocumentAttachment[];
      /** The attachment budget, charged over the files' decoded bytes; absent, none is applied. */
      attachmentPolicy?: PdfAttachmentPolicy;
      /** Prepare a signature over the filled PDF. */
      signature?: PdfSignatureSpec;
      /**
       * The theme the plan was built under: what a content area draws with when its `draw` says
       * nothing. The plan always carries both; a request with `areas` and without them is an `invalid_request`.
       */
      typography?: PdfTypography;
      colors?: PdfThemeColors;
    }
  /** What a PDF holds; `attachments` lists its embedded files, by digest or with their bytes. */
  | { abi: string; op: "inspect"; template: PdfTemplateBytes; attachments?: PdfInspectAttachments }
  /** Prepare a signature over any PDF: the field, the placeholder, the digest and what to sign. */
  | {
      abi: string;
      op: "sign";
      pdf: PdfBytes;
      signature: PdfSignatureSpec;
      fonts?: PdfFontResource[];
      env: PdfKernelEnv;
    }
  /** Embed the host's signature value (and a timestamp token) into a prepared PDF. */
  | { abi: string; op: "complete"; pdf: PdfBytes; signing: PdfSignatureCompletion }
  /** The RFC 3161 request a host posts to its timestamp authority, over a signature value (base64). */
  | { abi: string; op: "timestampRequest"; signature: string }
  /** Every signature in a PDF: structure, digest and certificate binding checked. */
  | {
      abi: string;
      op: "verify";
      pdf: PdfBytes;
      /**
       * Certificates the host already knows, DER base64: its timestamp authority's,
       * say. When a timestamp token or a signature names its signer and carries no matching
       * certificate (a token asked for without `certReq`), the signer is looked for among
       * these, and the report says so in `signerSource`. Knowing a certificate is not trusting
       * it: the host still judges the signer. At most 64 certificates of at most 16 KiB each;
       * more is an `invalid_request`.
       */
      knownCertificates?: string[];
    };

export type PdfRenderRequest = Extract<PdfKernelRequest, { op: "render" }>;
export type PdfLayoutRequest = Extract<PdfKernelRequest, { op: "layout" }>;
export type PdfFillRequest = Extract<PdfKernelRequest, { op: "fill" }>;
export type PdfInspectRequest = Extract<PdfKernelRequest, { op: "inspect" }>;
export type PdfDocumentRequest = Extract<PdfKernelRequest, { op: "document" }>;
export type PdfBuildRequest = Extract<PdfKernelRequest, { op: "build" }>;
export type PdfSignRequest = Extract<PdfKernelRequest, { op: "sign" }>;
export type PdfCompleteRequest = Extract<PdfKernelRequest, { op: "complete" }>;
export type PdfTimestampRequest = Extract<PdfKernelRequest, { op: "timestampRequest" }>;
export type PdfVerifyRequest = Extract<PdfKernelRequest, { op: "verify" }>;

/** One page as the kernel laid it out: its size and the blocks that landed on it. */
export interface PdfPageReport {
  index: number;
  width: number;
  height: number;
  blockIds: string[];
}

export interface PdfFillReport {
  pdfField: string;
  status: "filled" | "cleared" | "missing" | "unsupported";
  kind?: string;
  message?: string;
}

/**
 * What became of one area: drawn (or its field filled), nothing to draw (an empty field stays),
 * drawn but clipped, on a page the PDF lacks, or a field that could not be made (`unsupported`).
 */
export interface PdfAreaReport {
  id: string;
  page: number;
  status: "filled" | "empty" | "overflow" | "missing" | "unsupported";
  /** For a fillable area: the AcroForm field name the widget was created under. */
  field?: string;
  message?: string;
}

export type PdfTemplateFieldKind =
  "text" | "checkbox" | "radio" | "dropdown" | "listbox" | "signature" | "button" | "unknown";

export interface PdfTemplateFieldInfo {
  name: string;
  kind: PdfTemplateFieldKind;
  /** 1-based page of the first widget. */
  page?: number;
  /** Points from the page's left and bottom edges (PDF space). */
  rect?: { x: number; y: number; width: number; height: number };
  options?: string[];
  /** For checkboxes and radios: the export values that mean "on". */
  exportValues?: string[];
  maxLength?: number;
  multiline?: boolean;
  readOnly: boolean;
  required: boolean;
  value?: string | boolean | string[];
  /** For a signature field: whether it carries a signature. */
  signed?: boolean;
  /** The words a reader announces for the field (`/TU`); absent when it has none. */
  tooltip?: string;
}

/**
 * What an encrypted template's owner allows without the owner password (ISO 32000-1 Table 22,
 * decoded from /P). `fillForms` is true when the document may be filled at all: bit 6
 * (annotate and fill, all revisions) or, from revision 3, bit 9.
 */
export interface PdfTemplatePermissions {
  print: boolean;
  /** Printing at full quality: false when only a low-resolution print is allowed (revision 3 and later). */
  printHighQuality: boolean;
  /** Changing the document's content (bit 4). */
  modify: boolean;
  /** Copying or extracting text and graphics (bit 5). */
  copy: boolean;
  /** Adding or changing annotations (bit 6). */
  annotate: boolean;
  fillForms: boolean;
  /** Inserting, rotating or deleting pages (bit 11, revision 3 and later; below that, `modify`). */
  assemble: boolean;
}

export interface PdfTemplateInfo {
  pageCount: number;
  /** One per page; `index` is 1-based, matching each field's `page`. */
  pages: Array<{ index: number; width: number; height: number }>;
  fields: PdfTemplateFieldInfo[];
  hasXfa: boolean;
  /** Whether the template as supplied is encrypted; it is read decrypted when its user password is empty, and a fill of it is written unencrypted. */
  encrypted: boolean;
  /** The owner's permissions, decoded from the encryption dictionary; present only when `encrypted`. */
  permissions?: PdfTemplatePermissions;
  /** The PDF/A level the template declares in its XMP; absent when it declares none. */
  pdfa?: PdfAConformance;
  /** The embedded files, when the request asked for them; absent otherwise. */
  attachments?: PdfEmbeddedFileInfo[];
  /** What could not be read while listing attachments. */
  warnings?: PdfWarning[];
  /** How many signature fields are signed. */
  signatures?: number;
}

export interface PdfCapabilities {
  abi: string;
  kernelVersion: string;
}

/**
 * `conformance`: a PDF/A claim the kernel could not honour without lying — an
 * encrypted template, appearances it could not regenerate — where an ordinary render would
 * have warned and carried on. `attachment_budget`: the uploaded files outgrew the
 * layout's budget and its policy is `fail`. `signature`: a signature could not be
 * prepared, completed or read — a certificate the kernel cannot use, a certification over a
 * signed file, a value that does not fit, a token that vouches for something else.
 * `formula_invalid`: a rule the program could not parse under a `fail` policy.
 * `render_limit`: the document ran past its page cap (message begins `render.pageCap`).
 */
export type PdfKernelErrorCode =
  | "abi_mismatch"
  | "invalid_request"
  | "font"
  | "template"
  | "layout"
  | "unknown_component"
  | "conformance"
  | "attachment_budget"
  | "signature"
  | "formula_invalid"
  | "render_limit"
  | "internal";

export interface PdfKernelFailure {
  ok: false;
  error: { code: PdfKernelErrorCode; message: string };
}

/** The file a `document` or `render` produced, and what the kernel had to say about it. */
export interface PdfProducedReply {
  bytes: string;
  pageCount: number;
  pages: PdfPageReport[];
  warnings: PdfWarning[];
  fields?: PdfFillReport[];
  areas?: PdfAreaReport[];
  pdfa?: PdfAConformance;
  attachments?: string[];
  /** Present when the request carried `signature`: `bytes` are then the prepared file. */
  signing?: PdfSigningHandoff;
}

/**
 * Which layout a `document` printed and how it was chosen — so a host that
 * named none learns what the answers chose.
 */
export interface PdfLayoutReply {
  layoutId?: string;
  layoutKind?: "generated" | "template" | "derived";
  layoutChoice?: PdfLayoutChoice;
}

export type PdfKernelResponse =
  | ({ ok: true; op: "capabilities" } & PdfCapabilities)
  | ({ ok: true; op: "document" } & PdfProducedReply & PdfLayoutReply)
  /** `render` is handed a document already built: no layout was chosen, and none is named. */
  | ({ ok: true; op: "render" } & PdfProducedReply)
  | {
      ok: true;
      op: "build";
      layoutId: string;
      layoutKind: "generated" | "template" | "derived";
      /** How the layout was chosen. */
      layoutChoice?: PdfLayoutChoice;
      document?: PdfDocument;
      fill?: PdfFillPlan;
      warnings: PdfWarning[];
    }
  | { ok: true; op: "layout"; pages: PdfPageReport[]; warnings: PdfWarning[] }
  | {
      ok: true;
      op: "fill";
      bytes: string;
      pageCount: number;
      fields: PdfFillReport[];
      areas?: PdfAreaReport[];
      warnings: PdfWarning[];
      pdfa?: PdfAConformance;
      attachments?: string[];
      signing?: PdfSigningHandoff;
    }
  | { ok: true; op: "inspect"; info: PdfTemplateInfo }
  | { ok: true; op: "sign"; bytes: string; signing: PdfSigningHandoff; warnings: PdfWarning[] }
  | { ok: true; op: "complete"; bytes: string; field: string; cms: string; timestamped: boolean }
  | { ok: true; op: "timestampRequest"; request: string }
  | {
      ok: true;
      op: "verify";
      signatures: PdfSignatureReport[];
      attachments: PdfAttachmentReport[];
      warnings: PdfWarning[];
      /**
       * The first element of the last trailer `/ID`, lowercase hex, or `null` when the file has
       * none. A document the program rendered carries
       * the first 16 bytes of SHA-256 over the `env.documentId` it was rendered with. This is
       * the file's current claim and nothing authenticates it: any update appended after the
       * last signature can set it. The identity a signature vouches for is that signature's
       * `signedDocumentId`.
       */
      documentId?: string | null;
    }
  | PdfKernelFailure;

/** A failure the program reported, as an error a host can branch on. */
export class PdfKernelError extends Error {
  public readonly code: PdfKernelErrorCode;

  constructor(code: PdfKernelErrorCode, message: string) {
    super(message);
    this.name = "PdfKernelError";
    this.code = code;
  }
}

export function isPdfKernelFailure(response: PdfKernelResponse): response is PdfKernelFailure {
  return response.ok === false;
}

/**
 * Whether a host and a program speak the same PDF ABI: both plain `major.minor.patch` versions of
 * one major. Anything else (another major, a malformed version, no version) is refused.
 */
export function pdfAbiCompatible(hostVersion: unknown, programVersion: unknown): boolean {
  const host = typeof hostVersion === "string" ? /^(\d+)\.\d+\.\d+$/.exec(hostVersion) : null;
  const program = typeof programVersion === "string" ? /^(\d+)\.\d+\.\d+$/.exec(programVersion) : null;
  return host !== null && program !== null && host[1] === program[1];
}

/** Throws a `PdfKernelError` for a failure response, else returns the success. */
export function unwrapPdfResponse<T extends PdfKernelResponse>(response: T): Exclude<T, PdfKernelFailure> {
  if (isPdfKernelFailure(response)) {
    throw new PdfKernelError(response.error.code, response.error.message);
  }
  return response as Exclude<T, PdfKernelFailure>;
}
