import { describe, expect, it } from "vitest";
import { createWebAuthnSigningProvider, normalizeSigningFormat, signedCanonicalOf } from "@argusvane/datum-engine";
import {
  DEFAULT_FONT_PACK,
  createInProcessPdfProvider,
  handlePdfRequest,
  loadFontPack
} from "@argusvane/datum-pdf-kernel";

import { createSoftwareAuthenticator } from "../../../engine/tests/render/webauthn-fixture.js";
import {
  InMemorySubmissionStore,
  createKernelValidator,
  createProviderPdfRenderer,
  createServerKeys,
  createSubmissionService,
  extractFromAttachment,
  type SubmissionPdfRenderer
} from "../src/index.js";
import { GOOD_VALUES, INTAKE, envelopeOf } from "./service-receive.test.js";

const fontsPromise = loadFontPack({ entries: DEFAULT_FONT_PACK.filter((entry) => entry.id.startsWith("dejavu-sans")) });

async function renderer(): Promise<SubmissionPdfRenderer> {
  return createProviderPdfRenderer({
    provider: createInProcessPdfProvider(),
    fonts: await fontsPromise,
    build: handlePdfRequest
  });
}

function fixedClock(): () => Date {
  let tick = 0;
  return () => new Date(Date.UTC(2026, 8, 15, 12, 0, tick++));
}

describe("a PDF back into a record", () => {
  it("imports a server PDF through its record.json: the same document, the same digest, where it came from, and the PDF's signature verdict", async () => {
    const store = new InMemorySubmissionStore();
    const clock = fixedClock();
    const keys = createServerKeys(store, { commonName: "Import test", clock });
    let n = 0;
    const service = createSubmissionService({
      store,
      validator: createKernelValidator(),
      pdf: await renderer(),
      keys,
      clock,
      ids: () => `rec-${++n}`
    });
    await service.register(INTAKE, { pdf: { enabled: true, sign: true, attachSubmission: true } });
    const original = await service.receive({ document: envelopeOf(GOOD_VALUES, "fr") }, { source: "renderer" });
    const pdf = (await service.getPdf(original.record.id))!;

    // The kernel hands the file back with its bytes when asked.
    const info = await (await renderer()).inspect(pdf.bytes, { attachments: "data" });
    expect(info.attachments?.map((entry) => entry.name)).toEqual(["record.json"]);
    expect(info.attachments?.[0]).toMatchObject({ relationship: "Data", mimeType: "application/json" });
    expect(extractFromAttachment(info)).toMatchObject({
      method: "attachment",
      formId: "intake",
      formVersion: "1.0.0",
      locale: "fr",
      digest: original.record.digest
    });
    // ...and lists nothing when not asked, as a 3.7 caller expects.
    expect((await (await renderer()).inspect(pdf.bytes)).attachments).toBeUndefined();

    // Imported while the original is still here: a note says so; imported after it is gone: the record comes back.
    const duplicate = await service.importPdf(pdf.bytes, { fileName: "copy.pdf" });
    expect(duplicate.notes).toEqual([`a record with the same digest is already here: ${original.record.id}`]);
    await service.deleteRecord(original.record.id);
    await service.deleteRecord(duplicate.record.id);

    const imported = await service.importPdf(pdf.bytes, { fileName: "intake-rec-1.pdf" });
    expect(imported.method).toBe("attachment");
    expect(imported.notes).toEqual([]);
    expect(imported.record).toMatchObject({
      status: "accepted",
      source: "pdf-import",
      locale: "fr",
      digest: original.record.digest,
      document: original.record.document,
      importedFrom: { fileName: "intake-rec-1.pdf", method: "attachment", signatureStatus: "valid" }
    });
    expect(imported.receipt?.details?.[0]).toEqual({ label: "Record", value: imported.record.id });
    // The form still renders PDFs, so the imported record got a fresh one of its own, signed.
    expect(imported.record.pdf).toMatchObject({ signed: true, attached: true });
    expect(imported.record.pdf?.sha256).not.toBe(original.record.pdf?.sha256);

    // A form that renders no PDF keeps the imported one, so the record shows what it was read from.
    await service.updateSettings("intake@1.0.0", { pdf: null });
    await service.deleteRecord(imported.record.id);
    const kept = await service.importPdf(pdf.bytes, { fileName: "again.pdf" });
    expect(kept.record.pdf).toMatchObject({
      fileName: "again.pdf",
      layoutId: "imported",
      signed: true,
      attached: true
    });
    expect(kept.record.signatures?.pdf).toEqual({ count: 1, status: "valid" });
    expect((await service.inspectRecord(kept.record.id)).pdf?.signatures[0]).toMatchObject({
      status: "valid",
      trust: "this-server"
    });
  });

  it("finds the accepted record behind newer refused ones, and notes a refused one when it is all there is", async () => {
    const store = new InMemorySubmissionStore();
    let n = 0;
    const service = createSubmissionService({
      store,
      validator: createKernelValidator(),
      pdf: await renderer(),
      clock: fixedClock(),
      ids: () => `rec-${++n}`
    });
    await service.register(INTAKE, { pdf: { enabled: true, sign: false, attachSubmission: true } });
    const original = await service.receive({ document: envelopeOf(GOOD_VALUES) });
    const pdf = (await service.getPdf(original.record.id))!;
    // The same delivery refused later, by a check that has since changed.
    await store.putRecord({
      ...original.record,
      id: "refused",
      status: "rejected",
      receivedAt: "2026-09-16T00:00:00.000Z"
    });

    const found = await service.importPdf(pdf.bytes);
    expect(found.record.id).toBe(original.record.id);
    expect(found.notes).toEqual([`a record with the same digest is already here: ${original.record.id}`]);
    expect(await store.countRecords()).toBe(2);

    await store.deleteRecord(original.record.id);
    const imported = await service.importPdf(pdf.bytes);
    expect(imported.notes).toEqual(["a record with the same digest is already here: refused"]);
    expect(imported.record).toMatchObject({ status: "accepted", source: "pdf-import" });
    expect(imported.record.id).not.toBe("refused");
  });

  it("finds the record of a delivery however many came after it, in an import and in both inspections", async () => {
    const store = new InMemorySubmissionStore();
    const service = createSubmissionService({
      store,
      validator: createKernelValidator(),
      pdf: await renderer(),
      clock: fixedClock(),
      ids: () => "original"
    });
    await service.register(INTAKE, { pdf: { enabled: true, sign: false, attachSubmission: true } });
    const document = envelopeOf(GOOD_VALUES);
    const original = await service.receive({ document });
    const pdf = (await service.getPdf("original"))!;
    const { pdf: _pdf, ...plain } = original.record;
    for (let index = 0; index <= 5000; index += 1) {
      await store.putRecord({
        ...plain,
        id: `later-${index}`,
        digest: `digest-${index}`,
        receivedAt: "2026-09-16T00:00:00.000Z"
      });
    }
    const text = JSON.stringify(document);
    expect(await service.inspectDocument({ kind: "json", text })).toMatchObject({ recordId: "original" });
    expect(await service.inspectDocument({ kind: "pdf", bytes: pdf.bytes })).toMatchObject({ recordId: "original" });
    expect((await service.importPdf(pdf.bytes)).record.id).toBe("original");
    expect(await store.countRecords()).toBe(5002);

    // A store that does not filter by digest answers another delivery's record: that is no match.
    const list = store.listRecords.bind(store);
    store.listRecords = ({ filter: { digest: _digest, ...filter } = {}, ...options } = {}) =>
      list({ ...options, filter });
    expect(await service.inspectDocument({ kind: "json", text })).not.toHaveProperty("recordId");
  });

  it("takes a signed one only from the person whose passkey signed it, as a delivery is taken", async () => {
    const [rpId, origin] = ["localhost", "http://localhost:5173"];
    const authenticator = await createSoftwareAuthenticator({ rpId, origin, userVerified: true });
    const provider = createWebAuthnSigningProvider({
      rpId,
      credentials: () => [authenticator.record()],
      credentialsContainer: authenticator.container()
    });
    const pdf = await renderer();
    const server = async () => {
      const service = createSubmissionService({
        store: new InMemorySubmissionStore(),
        validator: createKernelValidator(),
        pdf,
        envelopeVerifier: {
          credentials: () => ({
            ...authenticator.record(),
            owner: "ada",
            formId: null,
            revoked: false,
            userHandle: null
          }),
          expectedOrigins: [origin],
          rpId
        }
      });
      await service.register(INTAKE, {
        signing: { mode: "required" },
        pdf: { enabled: true, sign: false, attachSubmission: true }
      });
      return service;
    };
    const document = envelopeOf(GOOD_VALUES);
    const signatures = await provider.sign({
      canonical: signedCanonicalOf(document, "envelope"),
      participants: [],
      modeId: "m",
      format: normalizeSigningFormat({})
    });
    const first = await server();
    const { record } = await first.receive({ document: { ...document, signatures } }, { person: "ada" });
    const { bytes } = (await first.getPdf(record.id))!;

    const second = await server();
    await expect(second.importPdf(bytes)).rejects.toMatchObject({ code: "signature.sign_in" });
    await expect(second.importPdf(bytes, { person: "bo" })).rejects.toMatchObject({ code: "signature.unusable" });
    const imported = await second.importPdf(bytes, { person: "ada" });
    expect(imported.record).toMatchObject({ status: "accepted", signatures: { envelope: { status: "valid" } } });
  });

  it("takes an unsigned one of a form that requires a signature only as its delivery was taken", async () => {
    const pdf = await renderer();
    const server = async () => {
      const service = createSubmissionService({
        store: new InMemorySubmissionStore(),
        validator: createKernelValidator(),
        pdf,
        envelopeVerifier: { credentials: () => undefined, expectedOrigins: [], rpId: "localhost" }
      });
      await service.register(INTAKE, {
        signing: { mode: "required", unavailable: "accept" },
        pdf: { enabled: true, sign: false, attachSubmission: true }
      });
      return service;
    };
    const without = { person: "ada", passkeysUnavailable: true };
    const first = await server();
    const { record } = await first.receive({ document: envelopeOf(GOOD_VALUES) }, without);
    const { bytes } = (await first.getPdf(record.id))!;

    const second = await server();
    await expect(second.importPdf(bytes, { person: "ada" })).rejects.toMatchObject({ code: "signature.required" });
    expect((await second.importPdf(bytes, without)).record).toMatchObject({
      status: "accepted",
      signatures: { envelope: { status: "none" } }
    });
  });

  it("refuses a PDF with neither record.json nor form fields, and one from an unknown form", async () => {
    const store = new InMemorySubmissionStore();
    const service = createSubmissionService({ store, validator: createKernelValidator(), pdf: await renderer() });
    await service.register(INTAKE, { pdf: { enabled: true, sign: false, attachSubmission: false } });
    const plain = await service.receive({ document: envelopeOf(GOOD_VALUES) });
    const pdf = (await service.getPdf(plain.record.id))!;
    await expect(service.importPdf(pdf.bytes)).rejects.toMatchObject({
      code: "not_extractable",
      message: expect.stringContaining("has no form fields")
    });

    // The attachment names a form the server does not know.
    await service.updateSettings("intake@1.0.0", { pdf: { attachSubmission: true } });
    const carrying = await service.receive({
      document: envelopeOf({ ...GOOD_VALUES, notes: "carrying the document" })
    });
    const bytes = (await service.getPdf(carrying.record.id))!.bytes;
    const other = createSubmissionService({
      store: new InMemorySubmissionStore(),
      validator: createKernelValidator(),
      pdf: await renderer()
    });
    await expect(other.importPdf(bytes)).rejects.toMatchObject({ code: "unknown_form" });

    const none = createSubmissionService({ store: new InMemorySubmissionStore(), validator: createKernelValidator() });
    await expect(none.importPdf(bytes)).rejects.toMatchObject({ code: "pdf_unavailable" });
  });
});
