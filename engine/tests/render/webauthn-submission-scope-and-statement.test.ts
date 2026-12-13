import { describe, expect, it } from "vitest";

import { signedCanonicalOf, type CanonicalSubmission } from "../../form-engine/core/submission/canonical-submission.js";
import { normalizeSigningFormat, type SubmissionSigningScope } from "../../form-engine/core/submission/signing.js";
import {
  createWebAuthnSigningProvider,
  verifyWebAuthnSubmission
} from "../../form-engine/render/webauthn/signing-provider.js";
import { createSoftwareAuthenticator, type SoftwareAuthenticator } from "./webauthn-fixture.js";

/*
 * verifyWebAuthnSubmission judges the signer's choices, not only the assertion: a signature must
 * have been made under the scope the verifier expects (`expectedScope`, default "envelope", the
 * scope that names the form), so one moved to a submission of another form does not verify, and
 * it must cover the statement the verifier expects (`expectedStatement`) when one is given.
 * `participantId` is a label the signature does not cover: the verdict reports it as given.
 */

const RP = "localhost";
const ORIGIN = "http://localhost:5173";

const envelopeFor = (formId: string): CanonicalSubmission => ({
  versionContext: {
    form: { id: formId, version: "1" },
    client: { runtimeVersion: "1", rendererVersion: "1", schemaVersion: "1" }
  },
  submission: { locale: "en", values: { consent: true } }
});

const optionsFor = (authenticator: SoftwareAuthenticator) => ({
  expectedOrigins: [ORIGIN],
  rpId: RP,
  publicKeyFor: () => ({ publicKey: authenticator.publicKey })
});

async function signed(
  envelope: CanonicalSubmission,
  scope: SubmissionSigningScope,
  statement?: string,
  participants: Array<{ id: string; role: string }> = []
) {
  const authenticator = await createSoftwareAuthenticator({ rpId: RP, origin: ORIGIN });
  const provider = createWebAuthnSigningProvider({
    rpId: RP,
    credentials: () => [authenticator.record()],
    credentialsContainer: authenticator.container()
  });
  const [signature] = await provider.sign({
    canonical: signedCanonicalOf(envelope, scope, statement),
    participants,
    modeId: "m",
    format: normalizeSigningFormat({ scope }),
    ...(statement !== undefined ? { statement } : {})
  });
  return { authenticator, signature: signature! };
}

describe("verifyWebAuthnSubmission and the signature's scope", () => {
  it("refuses a values-scoped signature by default, and holds it when values is expected", async () => {
    const envelope = envelopeFor("petition-a");
    const { authenticator, signature } = await signed(envelope, "values");
    const document = { ...envelope, signatures: [signature] };

    const [byDefault] = await verifyWebAuthnSubmission(document, optionsFor(authenticator));
    expect(byDefault).toMatchObject({ valid: false, checks: { challenge: true, scope: false } });
    expect(byDefault?.reason).toMatch(/scope "values"/);

    const [expected] = await verifyWebAuthnSubmission(document, {
      ...optionsFor(authenticator),
      expectedScope: "values"
    });
    expect(expected).toMatchObject({ valid: true, checks: { scope: true } });
  });

  it("refuses an envelope signature moved to a submission of another form", async () => {
    const { authenticator, signature } = await signed(envelopeFor("petition-a"), "envelope");
    const [own] = await verifyWebAuthnSubmission(
      { ...envelopeFor("petition-a"), signatures: [signature] },
      optionsFor(authenticator)
    );
    expect(own).toMatchObject({ valid: true, checks: { scope: true } });

    const [moved] = await verifyWebAuthnSubmission(
      { ...envelopeFor("petition-b"), signatures: [signature] },
      optionsFor(authenticator)
    );
    expect(moved).toMatchObject({ valid: false, checks: { challenge: false } });
  });

  it("refuses a values-scoped signature moved to another form under the default scope", async () => {
    const { authenticator, signature } = await signed(envelopeFor("petition-a"), "values");
    const [moved] = await verifyWebAuthnSubmission(
      { ...envelopeFor("petition-b"), signatures: [signature] },
      optionsFor(authenticator)
    );
    expect(moved).toMatchObject({ valid: false, checks: { scope: false } });
  });
});

describe("verifyWebAuthnSubmission and the signing statement", () => {
  const asked = "I agree to the terms of this petition.";

  it("holds a signature over the expected statement", async () => {
    const envelope = envelopeFor("petition");
    const { authenticator, signature } = await signed(envelope, "envelope", asked);
    const [verdict] = await verifyWebAuthnSubmission(
      { ...envelope, signatures: [signature] },
      { ...optionsFor(authenticator), expectedStatement: asked }
    );
    expect(verdict).toMatchObject({ valid: true, statement: asked, checks: { statement: true } });
  });

  it("refuses a signature over another statement, or over none", async () => {
    const envelope = envelopeFor("petition");
    for (const statement of ["Not the words the form asked me to agree to", undefined]) {
      const { authenticator, signature } = await signed(envelope, "envelope", statement);
      const [verdict] = await verifyWebAuthnSubmission(
        { ...envelope, signatures: [signature] },
        { ...optionsFor(authenticator), expectedStatement: asked }
      );
      expect(verdict, String(statement)).toMatchObject({ valid: false, checks: { challenge: true, statement: false } });
      expect(verdict?.reason).toMatch(/signing statement/);
    }
  });
});

describe("verifyWebAuthnSubmission and the participant", () => {
  it("reports participantId as given: a label the signature does not cover", async () => {
    const envelope = envelopeFor("loan");
    const { authenticator, signature } = await signed(envelope, "envelope", undefined, [
      { id: "applicant", role: "primary" }
    ]);
    expect(signature.participantId).toBe("applicant");
    const [verdict] = await verifyWebAuthnSubmission(
      { ...envelope, signatures: [{ ...signature, participantId: "guarantor" }] },
      optionsFor(authenticator)
    );
    expect(verdict).toMatchObject({ valid: true, participantId: "guarantor" });
  });
});
