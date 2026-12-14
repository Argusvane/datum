/**
 * Signing a submission: the host's providers and format, which provider a call asks for, the
 * participants the form's signature fields name, and what the provider's results do to the
 * canonical envelope (signatures inside it, or a wrapper around it). A provider missing or failing
 * refuses the submission: it is never delivered unsigned when signing was asked for.
 */
import { signedCanonicalOf, type CanonicalSubmission } from "../../../core/submission/canonical-submission.js";
import {
  DEFAULT_SUBMISSION_SIGNING_FORMAT,
  normalizeSigningFormat,
  signingStatementOf,
  type SignedSubmissionDocument,
  type SigningProvider,
  type SignatureResult,
  type SignatureParticipant,
  type SubmissionSigningFormat
} from "../../../core/submission/signing.js";
import { SIGNATURE_COMPONENT_TYPE } from "../../../core/schema/signature.js";
import type { FormDefinition } from "../../../core/schema/types.js";
import type { ComponentTree } from "../../../core/tree/component-tree.js";
import type { FormError } from "../../../core/errors/form-error.js";
import type { FormRuntimeDependencies, SubmitOptions } from "../form-runtime-types.js";

/** The envelope after signing, and what the accepted submission reports about it. */
export interface SubmissionSigned {
  canonical: CanonicalSubmission;
  /** The provider's results, when the submission was signed. */
  signatures?: SignatureResult[];
  /** The wrapper around the envelope, when the format places the signatures outside it. */
  signed?: SignedSubmissionDocument;
  /** The format the signatures were made in. */
  format: SubmissionSigningFormat;
  /** The provider that signed: the one the call named, else the host's. */
  signedWith?: string;
}

/** A submission signing refused: the errors to show, and the SUBMISSION_FAILED event's data. */
export interface SubmissionSigningRefused {
  refused: { errors: FormError[]; data: Record<string, unknown> };
}

/** The host's signing configuration for one runtime. */
export class SubmissionSigning {
  private readonly provider: SigningProvider | undefined;
  private readonly providers: SigningProvider[];
  private readonly format: SubmissionSigningFormat;
  private readonly statement: string | undefined;
  /** The provider every submission is signed with, when the host requires one. */
  private readonly defaultSignWith: string | undefined;

  constructor(deps: Pick<FormRuntimeDependencies, "signingProvider" | "signingProviders" | "signing" | "signWith">) {
    this.provider = deps.signingProvider;
    this.providers = deps.signingProviders ?? [];
    this.format = deps.signing
      ? normalizeSigningFormat({ ...DEFAULT_SUBMISSION_SIGNING_FORMAT, ...deps.signing })
      : DEFAULT_SUBMISSION_SIGNING_FORMAT;
    this.statement = signingStatementOf(deps.signing?.statement);
    this.defaultSignWith = deps.signWith !== undefined && deps.signWith !== "" ? deps.signWith : undefined;
  }

  /**
   * Signs `canonical` when the call names a provider (a button's `signature` option), the host
   * requires one, or the mode asks for signing; otherwise hands it back as it is. The format
   * says what the provider sees and where its result lands.
   */
  public async sign(input: {
    canonical: CanonicalSubmission;
    modeId: string;
    modeSigns: boolean;
    options: Pick<SubmitOptions, "signing" | "signWith" | "trigger">;
    participants: () => SignatureParticipant[];
  }): Promise<SubmissionSigned | SubmissionSigningRefused> {
    const { modeId, options } = input;
    const format = options.signing ? normalizeSigningFormat({ ...this.format, ...options.signing }) : this.format;
    // A call's statement replaces the host's; an empty one clears it.
    const statement =
      options.signing?.statement !== undefined ? signingStatementOf(options.signing.statement) : this.statement;
    // The call's provider, else the one the host requires for every submission.
    const signWith = options.signWith ?? this.defaultSignWith;
    if (signWith === undefined && !input.modeSigns) {
      return { canonical: input.canonical, format };
    }
    const provider = this.resolveProvider(signWith);
    if (!provider) {
      return {
        refused: {
          errors: [
            {
              id: "signing_0",
              code: "signing.providerMissing",
              message:
                signWith !== undefined
                  ? `The submission could not be signed: no signing provider "${signWith}" is registered.`
                  : "The submission could not be signed: no signing provider is registered.",
              stage: "signing",
              source: "custom" as const,
              ...(signWith !== undefined ? { parameters: { signWith } } : {})
            }
          ],
          data: { reason: "signing-provider-missing", ...(signWith !== undefined ? { signWith } : {}) }
        }
      };
    }
    let results: SignatureResult[];
    try {
      results = await provider.sign({
        canonical: signedCanonicalOf(input.canonical, format.scope, statement),
        participants: input.participants(),
        modeId,
        format,
        ...(signWith !== undefined ? { signWith } : {}),
        ...(options.trigger ? { trigger: options.trigger } : {}),
        ...(statement !== undefined ? { statement } : {})
      });
    } catch (error) {
      // A provider that could not sign — a dismissed passkey prompt, no token registered —
      // fails the submission the way a missing provider does: never delivered unsigned.
      const message = error instanceof Error ? error.message : String(error);
      const errorCode =
        error && typeof error === "object" && "code" in error ? String((error as { code: unknown }).code) : undefined;
      return {
        refused: {
          errors: [
            {
              id: "signing_1",
              code: "signing.failed",
              message: `The submission could not be signed: ${message}`,
              stage: "signing",
              source: "custom" as const,
              parameters: { providerId: provider.id, message, ...(errorCode ? { errorCode } : {}) }
            }
          ],
          data: { reason: "signing-failed", providerId: provider.id, message, ...(errorCode ? { errorCode } : {}) }
        }
      };
    }
    const signatures = results.map((result) => ({
      ...result,
      format: result.format ?? format,
      ...(statement !== undefined && result.statement === undefined ? { statement } : {})
    }));
    const signedWith = signWith ?? this.provider?.id;
    const reported = { signatures, format, ...(signedWith !== undefined ? { signedWith } : {}) };
    return format.placement === "wrapper"
      ? { canonical: input.canonical, signed: { format, payload: input.canonical, signatures }, ...reported }
      : { canonical: { ...input.canonical, signatures }, ...reported };
  }

  /** The signer for this submission: the id the call named (any provider carries it), else the mode's default. */
  private resolveProvider(signWith: string | undefined): SigningProvider | undefined {
    if (signWith === undefined) {
      return this.provider;
    }
    if (this.provider?.id === signWith) {
      return this.provider;
    }
    return this.providers.find((provider) => provider.id === signWith);
  }
}

/** Who signs: the participants every signature field of the form names. */
export function signatureParticipantsOf(form: FormDefinition, tree: ComponentTree): SignatureParticipant[] {
  const participants: SignatureParticipant[] = [];
  for (const node of [form.root, ...tree.descendantsOf(form.root.id)]) {
    if (node.type !== SIGNATURE_COMPONENT_TYPE) {
      continue;
    }
    const config = node.configuration;
    if (config && typeof config === "object" && !Array.isArray(config)) {
      const raw = (config as Record<string, unknown>).participants;
      if (Array.isArray(raw)) {
        for (const entry of raw) {
          if (
            entry &&
            typeof entry === "object" &&
            typeof (entry as { id?: unknown }).id === "string" &&
            typeof (entry as { role?: unknown }).role === "string"
          ) {
            participants.push({
              id: (entry as { id: string }).id,
              role: (entry as { role: string }).role
            });
          }
        }
      }
    }
  }
  return participants;
}
