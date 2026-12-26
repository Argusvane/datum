import { hostCase, type CapabilityModule, type CaseContext } from "../case.js";
import {
  check,
  expectCode,
  expectEqual,
  expectRefusal,
  expectSet,
  expectSignatureRefused,
  expectStatus,
  textAt
} from "../expect.js";
import {
  checked,
  codes,
  controlValues,
  CTL01_DIGEST,
  delivered,
  envelope,
  envelopeOf,
  golden,
  goldenErrors,
  journeyEnvelope,
  nestedObjects,
  FORGED,
  signedDocuments,
  signedWrapper,
  STOP,
  VERSION,
  type Control
} from "../fixtures.js";
import { asBoolean, asString, has, isRecord, path, type JsonValue } from "../json.js";
import { CSRF_TOKEN, FIXTURE_FORM, REACHABLE, SUBMIT_ROUTE, VALIDATE_ROUTE } from "../preflight.js";
import type { Reply } from "../http.js";

/**
 * SUB: story one, the receiving routes, over the kit's fixture form with the host's real kernel
 * (the Java kit's SubmissionsContract, @Order 1101-1116). The golden control documents (CTL-01
 * accepted, CTL-02 to CTL-04 refused with the kernel's errors), the journey check, the refusals that
 * come before the kernel is asked (409 stale version, 415, 413, 400, 404), and every delivery a new
 * record: the same document twice is two receipts. The body is `{document}`: a bare document, and any other
 * member beside the document, is a 400. A journey check has the one verdict shape (errors blocking only, notes for the
 * rest, no null field) and a strict request (400 for a bare document, a missing scope, a page beside
 * a journey scope, a page check with no page). A document out of shape, a locale that is no language tag, a document
 * nested past 64 levels and a check's members inside the envelope are 400 on every route that reads one; a signed
 * document is 503 signing.not_set_up on a host with no passkey verification, and one that has it judges the answers
 * before the signature; and a journey is judged by the path its
 * answers take. The fixture's `born` is a type only the definition's `kinds`
 * map gives a base, so a host that leaves the map out of the run accepts any text there. The host serves the fixture form at version 1 and
 * allows at least 20 submissions a minute from one address.
 */
const submit = (context: CaseContext, body: string): Promise<Reply> =>
  context.http.postJson(context.api("/submissions"), body);

/** A whole-journey check of `document`. */
const validate = (context: CaseContext, document: JsonValue): Promise<Reply> =>
  context.http.postJson(context.api("/submissions/validate"), JSON.stringify({ document, scope: "journey" }));

/** CTL-01's document with `change` applied to it. */
function changed(change: (document: Record<string, JsonValue>) => void): Record<string, JsonValue> {
  const document = envelope("CTL-01");
  change(document);
  return document;
}

const formOf = (document: Record<string, JsonValue>): Record<string, JsonValue> =>
  (document["versionContext"] as Record<string, JsonValue>)["form"] as Record<string, JsonValue>;
const submissionOf = (document: Record<string, JsonValue>): Record<string, JsonValue> =>
  document["submission"] as Record<string, JsonValue>;

/** CTL-01's document with this locale; undefined leaves the member out. */
const inLocale = (locale: JsonValue | undefined): Record<string, JsonValue> =>
  changed((document) => {
    delete submissionOf(document)["locale"];
    if (locale !== undefined) submissionOf(document)["locale"] = locale;
  });

/** `field` is left out when a finding names none, never `null`. */
function checkFieldIsLeftOut(entry: Record<string, unknown>): void {
  check(
    !(has(entry, "field") && entry["field"] === null),
    () => `field is left out, not null: ${JSON.stringify(entry)}`
  );
}

function checkKeys(entry: Record<string, unknown>, allowed: readonly string[], what: string): void {
  const extra = Object.keys(entry).filter((key) => !allowed.includes(key));
  check(
    extra.length === 0,
    () =>
      `${what} holds ${extra.map((key) => JSON.stringify(key)).join(", ")} beside ${allowed.join(", ")}: ${JSON.stringify(entry)}`
  );
}

/**
 * The verdict's one wire shape, on every host: `errors` holds only what blocks, each entry `{field?, code, message?}`
 * (no severity, and no `field` member when the finding names none, never null); `notes` (warnings and info, each with
 * its severity) is left out or a non-empty list. Nothing in either list is null-valued.
 */
function checkVerdictShape(verdict: unknown): void {
  check(isRecord(verdict), () => `the verdict is not an object: ${JSON.stringify(verdict)}`);
  checkKeys(verdict as Record<string, unknown>, ["accepted", "errors", "notes"], "the verdict");
  const errors = (verdict as Record<string, unknown>)["errors"];
  check(Array.isArray(errors), () => `the verdict's errors is not an array: ${JSON.stringify(verdict)}`);
  for (const error of errors as unknown[]) {
    check(isRecord(error), () => `an errors entry that is not an object: ${JSON.stringify(error)}`);
    checkKeys(error as Record<string, unknown>, ["field", "code", "message"], "an errors entry");
    check(
      typeof (error as Record<string, unknown>)["code"] === "string",
      () => `an errors entry with no code: ${JSON.stringify(error)}`
    );
    checkFieldIsLeftOut(error as Record<string, unknown>);
  }
  if (has(verdict, "notes")) {
    const notes = (verdict as Record<string, unknown>)["notes"];
    check(Array.isArray(notes), () => `notes is not an array: ${JSON.stringify(verdict)}`);
    check((notes as unknown[]).length > 0, () => `notes is left out when empty: ${JSON.stringify(verdict)}`);
    for (const note of notes as unknown[]) {
      check(isRecord(note), () => `a notes entry that is not an object: ${JSON.stringify(note)}`);
      checkKeys(note as Record<string, unknown>, ["field", "code", "severity", "message"], "a notes entry");
      const severity = asString((note as Record<string, unknown>)["severity"]);
      check(
        severity === "warning" || severity === "info",
        () => `a note's severity is warning or info, got ${JSON.stringify(severity)}: ${JSON.stringify(note)}`
      );
      checkFieldIsLeftOut(note as Record<string, unknown>);
    }
  }
  if (asBoolean(path(verdict, "accepted"))) {
    check(
      (errors as unknown[]).length === 0,
      () => `an accepted verdict has no blocking error: ${JSON.stringify(verdict)}`
    );
  }
}

export const SUBMISSIONS: CapabilityModule = {
  capability: "submissions",
  probes: [REACHABLE, CSRF_TOKEN, SUBMIT_ROUTE, VALIDATE_ROUTE, FIXTURE_FORM],
  cases: [
    hostCase({
      id: "SUB-01",
      capability: "submissions",
      order: 1101,
      oracle: "SubmissionsContract#theGoldenValidDocumentIsAcceptedWithADigestAndAReceipt",
      expects:
        "POST <api>/submissions {document: CTL-01} -> 200 JSON, status accepted, the SHA-256 of the canonical document as its digest, an id and a reference, receipt and warnings left out or an object and a list, and no handled member",
      async run(context) {
        const reply = await submit(context, delivered(envelope("CTL-01")));
        expectStatus(reply, 200);
        check(
          reply.mediaType().endsWith("json"),
          () => `the media type ${JSON.stringify(reply.mediaType())} does not end with json`
        );
        const body = reply.json();
        expectEqual(textAt(body, "status"), "accepted", "status");
        expectEqual(textAt(body, "digest"), CTL01_DIGEST, "digest");
        check(textAt(body, "id").trim() !== "", "the receipt's id is blank");
        check(textAt(body, "reference").trim() !== "", "the receipt's reference is blank");
        check(
          !has(body, "receipt") || isRecord(path(body, "receipt")),
          () => `receipt is left out or an object: ${JSON.stringify(body)}`
        );
        check(
          !has(body, "warnings") || Array.isArray(path(body, "warnings")),
          () => `warnings is left out or a list: ${JSON.stringify(body)}`
        );
        check(!has(body, "handled"), () => `the receipt holds handled: ${JSON.stringify(body)}`);
      }
    }),
    hostCase({
      id: "SUB-02",
      capability: "submissions",
      order: 1102,
      oracle: "SubmissionsContract#theGoldenInvalidDocumentsAreRefusedWithTheKernelsErrors",
      expects:
        "POST <api>/submissions {document: CTL-02 | CTL-03 | CTL-04} -> 422 each, with exactly the golden code@field set (required@name, maxLength@name, pattern@code)",
      async run(context) {
        for (const control of ["CTL-02", "CTL-03", "CTL-04"] as const) {
          const reply = await submit(context, delivered(envelope(control)));
          expectStatus(reply, 422, control);
          expectSet(codes(path(reply.json(), "errors")), goldenErrors(control), control);
        }
      }
    }),
    hostCase({
      id: "SUB-03",
      capability: "submissions",
      order: 1103,
      oracle: "SubmissionsContract#aJourneyCheckAnswersTheSuitesVerdict",
      expects:
        "POST <api>/submissions/validate {document (journey main), scope: journey} for CTL-01 and CTL-02 -> 200, accepted as the golden file says; CTL-02's errors hold required@name; the verdict is {accepted, errors, notes?} only: errors blocking, entries {field?, code, message?} with no severity and no null field, notes (when any) {field?, code, severity, message?}",
      async run(context) {
        for (const control of ["CTL-01", "CTL-02"] as const satisfies readonly Control[]) {
          const document = envelope(control);
          (document["submission"] as Record<string, unknown>)["journey"] = { id: "main" };
          const reply = await context.http.postJson(
            context.api("/submissions/validate"),
            JSON.stringify({ document, scope: "journey" })
          );
          expectStatus(reply, 200, control);
          const verdict = reply.json();
          expectEqual(
            asBoolean(path(verdict, "accepted")),
            asBoolean(path(golden(), "controls", control, "accepted")),
            `${control} accepted`
          );
          if (control === "CTL-02") {
            const found = codes(path(verdict, "errors"));
            check(
              found.includes("required@name"),
              () => `${control}: errors [${found.join(", ")}] do not contain required@name`
            );
          }
          checkVerdictShape(verdict);
        }
      }
    }),
    hostCase({
      id: "SUB-04",
      capability: "submissions",
      order: 1104,
      oracle: "SubmissionsContract#aStaleVersionTheWrongTypeAndAHugeBodyAreRefusedBeforeTheKernelIsAsked",
      expects:
        "version 0 -> 409 form.outdated; Content-Type text/plain -> 415 unsupported_media_type; a body of 1 MiB + 16 bytes of padding -> 413 bad_document",
      async run(context) {
        const stale = await submit(context, delivered(envelopeOf("0", controlValues("CTL-01"))));
        expectStatus(stale, 409, "a stale version");
        expectCode(stale, "form.outdated", "a stale version");

        const wrongType = await context.http.post(context.api("/submissions"), "text/plain", "{}");
        expectStatus(wrongType, 415, "text/plain");
        expectCode(wrongType, "unsupported_media_type", "text/plain");

        const huge = await submit(context, `{"document":{"pad":"${"x".repeat(1024 * 1024 + 16)}"}}`);
        expectStatus(huge, 413, "a huge body");
        expectCode(huge, "bad_document", "a huge body");
      }
    }),
    hostCase({
      id: "SUB-05",
      capability: "submissions",
      order: 1105,
      oracle: "SubmissionsContract#notJsonIs400AndAnUnknownFormIs404",
      expects:
        'a body cut off after {"document": -> 400 bad_document; CTL-01 naming the form datum-tck-no-such-form -> 404 form.notFound',
      async run(context) {
        const notJson = await submit(context, '{"document":');
        expectStatus(notJson, 400, "not JSON");
        expectCode(notJson, "bad_document", "not JSON");

        const unknown = envelope("CTL-01");
        ((unknown["versionContext"] as Record<string, unknown>)["form"] as Record<string, unknown>)["id"] =
          "datum-tck-no-such-form";
        const missing = await submit(context, delivered(unknown));
        expectStatus(missing, 404, "an unknown form");
        expectCode(missing, "form.notFound", "an unknown form");
      }
    }),
    hostCase({
      id: "SUB-06",
      capability: "submissions",
      order: 1106,
      oracle: "SubmissionsContract#everyDeliveryIsANewSubmission",
      expects: "one document no other case sends, posted twice -> 200 both, another id each time and the same digest",
      async run(context) {
        // A document no other case sends: the name differs from every golden control and from earlier runs
        // (Long.toString(System.nanoTime() % 100000, 36), as the Java kit makes it).
        const values = controlValues("CTL-01");
        values["name"] = `Grace Hopper ${Number(process.hrtime.bigint() % 100000n).toString(36)}`;
        const body = delivered(envelopeOf(VERSION, values));
        const first = await submit(context, body);
        expectStatus(first, 200, "the first delivery");
        const again = await submit(context, body);
        expectStatus(again, 200, "the second delivery");
        const firstBody = first.json();
        check(!has(firstBody, "handled"), () => `the receipt holds handled: ${JSON.stringify(firstBody)}`);
        const againBody = again.json();
        // Judged and handed on again: another record, with the same digest.
        check(
          textAt(againBody, "id") !== textAt(firstBody, "id"),
          "the second delivery was answered with the first record"
        );
        expectEqual(textAt(againBody, "digest"), textAt(firstBody, "digest"), "digest");
      }
    }),
    hostCase({
      id: "SUB-07",
      capability: "submissions",
      order: 1107,
      oracle: "SubmissionsContract#aCheckIsStrictAboutItsRequest",
      expects:
        "POST <api>/submissions/validate with the bare CTL-01 document (journey main) -> 400 bad_document; {document} with no scope -> 400; scope all -> 400; scope journey with a pageId, null included -> 400 and no accepted member; scope page with no pageId, a blank one or one that is no page of the journey -> 400; each with bad_document. The body is the {document, scope, pageId?} wrapper, answered before the kernel is asked",
      async run(context) {
        const document = envelope("CTL-01");
        (document["submission"] as Record<string, unknown>)["journey"] = { id: "main" };
        const url = context.api("/submissions/validate");

        const bare = await context.http.postJson(url, JSON.stringify(document));
        expectStatus(bare, 400, "a bare document");
        expectCode(bare, "bad_document", "a bare document");

        for (const [what, members] of [
          ["no scope", {}],
          ["another scope", { scope: "all" }],
          ["pageId with scope journey", { scope: "journey", pageId: "p1" }],
          ["a null pageId with scope journey", { scope: "journey", pageId: null }],
          ["scope page with no pageId", { scope: "page" }],
          ["scope page with a blank pageId", { scope: "page", pageId: "" }],
          ["a page the journey does not have", { scope: "page", pageId: "no-such-page" }]
        ] as const) {
          const refused = await context.http.postJson(url, JSON.stringify({ document, ...members }));
          expectRefusal(refused, 400, "bad_document", what);
          check(!has(refused.json(), "accepted"), () => `a refused request is no verdict: ${refused.describe()}`);
        }
      }
    }),
    hostCase({
      id: "SUB-08",
      capability: "submissions",
      order: 1108,
      oracle: "SubmissionsContract#aTypeTheDefinitionMapsIsCheckedAsItsBase",
      expects:
        'POST <api>/submissions with CTL-01\'s answers and born, a gcds-date the definition\'s kinds map reads as a date: "not a date" -> 422 with exactly date@born; "1990-05-01" -> 200',
      async run(context) {
        const born = (answer: string): string =>
          delivered(envelopeOf(VERSION, { ...controlValues("CTL-01"), born: answer }));
        const refused = await submit(context, born("not a date"));
        expectStatus(refused, 422, "an answer that is no date");
        expectSet(codes(path(refused.json(), "errors")), ["date@born"], "an answer that is no date");
        expectStatus(await submit(context, born("1990-05-01")), 200, "a date");
      }
    }),
    hostCase({
      id: "SUB-09",
      capability: "submissions",
      order: 1109,
      oracle: "SubmissionsContract#aMemberBesideTheDocumentIsRefused",
      expects:
        "POST <api>/submissions {document: CTL-01, other: 1} -> 400 bad_document; POST <api>/submissions/validate {document: CTL-01, scope: journey, other: 1} -> 400 bad_document",
      async run(context) {
        const document = envelope("CTL-01");
        const submitted = await submit(context, JSON.stringify({ document, other: 1 }));
        expectStatus(submitted, 400, "a delivery with another member");
        expectCode(submitted, "bad_document", "a delivery with another member");
        const answered = await context.http.postJson(
          context.api("/submissions/validate"),
          JSON.stringify({ document, scope: "journey", other: 1 })
        );
        expectStatus(answered, 400, "a check with another member");
        expectCode(answered, "bad_document", "a check with another member");
      }
    }),
    hostCase({
      id: "SUB-10",
      capability: "submissions",
      order: 1110,
      oracle: "SubmissionsContract#aBareDocumentIsNoDelivery",
      expects: "POST <api>/submissions with the bare CTL-01 document, no {document} wrapper -> 400 bad_document",
      async run(context) {
        const bare = await submit(context, JSON.stringify(envelope("CTL-01")));
        expectStatus(bare, 400, "a bare document");
        expectCode(bare, "bad_document", "a bare document");
      }
    }),
    hostCase({
      id: "SUB-11",
      capability: "submissions",
      order: 1111,
      oracle: "SubmissionsContract#aDocumentOutOfShapeIsRefusedBeforeItsFormIsLookedUp",
      expects:
        "a body that is a list or null, a document that is null or a list, one with no form id, no version, a version that is a number, no values or values that are a list, and one with no values for a form that does not exist -> 400 bad_document on POST <api>/submissions; the missing and the numeric version are 400 on <api>/submissions/validate too, never 409",
      async run(context) {
        const noVersion = changed((document) => delete formOf(document)["version"]);
        const numericVersion = changed((document) => (formOf(document)["version"] = 1));
        const noValues = changed((document) => delete submissionOf(document)["values"]);
        const unknownAndEmpty = structuredClone(noValues);
        formOf(unknownAndEmpty)["id"] = "datum-tck-no-such-form";
        for (const [what, body] of [
          ["a list for a body", []],
          ["null for a body", null],
          ["a null document", { document: null }],
          ["a list for a document", { document: [] }],
          ["no form id", { document: changed((document) => delete formOf(document)["id"]) }],
          ["no version", { document: noVersion }],
          ["a number for a version", { document: numericVersion }],
          ["no values", { document: noValues }],
          ["a list for values", { document: changed((document) => (submissionOf(document)["values"] = [])) }],
          ["no values for an unknown form", { document: unknownAndEmpty }]
        ] as [string, JsonValue][]) {
          expectRefusal(await submit(context, JSON.stringify(body)), 400, "bad_document", what);
        }
        expectRefusal(await validate(context, noVersion), 400, "bad_document", "a check with no version");
        expectRefusal(await validate(context, numericVersion), 400, "bad_document", "a check with a numeric version");
      }
    }),
    hostCase({
      id: "SUB-12",
      capability: "submissions",
      order: 1112,
      oracle: "SubmissionsContract#aLocaleIsAShortLanguageTagOnADeliveryAndACheck",
      expects:
        "submission.locale en_CA! and null -> 400 bad_document on POST <api>/submissions and <api>/submissions/validate, and 33 letters on the check; a check with no locale, and one of 32 characters, -> 200 accepted",
      async run(context) {
        for (const [what, locale] of [
          ["a locale that is no tag", "en_CA!"],
          ["a null locale", null]
        ] as const) {
          const document = inLocale(locale);
          expectRefusal(await submit(context, delivered(document)), 400, "bad_document", `a delivery with ${what}`);
          expectRefusal(await validate(context, document), 400, "bad_document", `a check with ${what}`);
        }
        expectRefusal(await validate(context, inLocale("a".repeat(33))), 400, "bad_document", "a locale of 33 letters");
        for (const [what, locale] of [
          ["no locale", undefined],
          ["a locale of 32 characters", `en-${"a".repeat(29)}`]
        ] as const) {
          const reply = await validate(context, inLocale(locale));
          expectStatus(reply, 200, what);
          check(asBoolean(path(reply.json(), "accepted")), () => `${what}: not accepted: ${reply.describe()}`);
        }
      }
    }),
    hostCase({
      id: "SUB-13",
      capability: "submissions",
      order: 1113,
      oracle: "SubmissionsContract#aDocumentNestsAtMostSixtyFourLevels",
      expects:
        "CTL-01 with a pad beside versionContext of 62 objects one in the other (64 levels, the empty innermost counting two) -> 200 on <api>/submissions/validate; of 63 -> 400 bad_document there and on POST <api>/submissions",
      async run(context) {
        const padded = (levels: number): Record<string, JsonValue> => ({
          ...envelope("CTL-01"),
          pad: nestedObjects(levels)
        });
        expectStatus(await validate(context, padded(62)), 200, "64 levels");
        expectRefusal(await validate(context, padded(63)), 400, "bad_document", "a check of 65 levels");
        expectRefusal(await submit(context, delivered(padded(63))), 400, "bad_document", "a delivery of 65 levels");
      }
    }),
    hostCase({
      id: "SUB-14",
      capability: "submissions",
      order: 1114,
      oracle: "SubmissionsContract#aSignedDocumentIsNeverTakenUnchecked",
      expects:
        "the wrapper {format, payload: CTL-01, signatures} with one entry in its list and with none, and CTL-01 with a signatures list of one entry, none of them made by a passkey -> on a host with no passkey verification 503 signing.not_set_up without Retry-After, on POST <api>/submissions and <api>/submissions/validate; on one that has it (--capabilities names passkeys; the fixture form takes no signature) 422 signature.invalid on POST <api>/submissions, and 422 required for the answers of CTL-02 signed so (the answers are judged before the signature); signatures [] on the envelope itself is unsigned (200), and a signatures member that is no list is 400 bad_document, in a wrapper's payload too",
      async run(context) {
        const verifies = context.target.capabilities.includes("passkeys");
        const withSignatures = (signatures: JsonValue): Record<string, JsonValue> => ({
          ...envelope("CTL-01"),
          signatures
        });
        for (const [what, document] of signedDocuments()) {
          if (verifies) {
            expectSignatureRefused(await submit(context, delivered(document)), what);
            continue;
          }
          for (const reply of [await submit(context, delivered(document)), await validate(context, document)]) {
            expectRefusal(reply, 503, "signing.not_set_up", what);
            check(
              reply.header("retry-after") === undefined,
              () => `${what}: only server.busy carries Retry-After, got ${reply.describe()}`
            );
          }
        }
        if (verifies) {
          const wrongTwice = { ...envelope("CTL-02"), signatures: [FORGED] };
          expectRefusal(
            await submit(context, delivered(wrongTwice)),
            422,
            "required",
            "refused answers with a signature"
          );
        }
        expectStatus(await validate(context, withSignatures([])), 200, "an envelope with no signature in its list");
        expectRefusal(await validate(context, withSignatures({})), 400, "bad_document", "signatures that are no list");
        expectRefusal(
          await validate(context, signedWrapper(withSignatures({}), [])),
          400,
          "bad_document",
          "a payload whose signatures are no list"
        );
      }
    }),
    hostCase({
      id: "SUB-15",
      capability: "submissions",
      order: 1115,
      oracle: "SubmissionsContract#aJourneyIsJudgedByThePathItsAnswersTake",
      expects: `an unknown journey -> 422 journey.unknown with no field on a delivery; a journey id that is no string -> 200 accepted false with journey.unknown on a check; name "${STOP}", which leads journey main to its exit page -> 422 journey.exit on a delivery, accepted false with journey.exit on a journey check, accepted true on a check of page p1; a blank name -> accepted false with required@name on a check of page p1`,
      async run(context) {
        const url = context.api("/submissions/validate");
        const unknown = await submit(context, delivered(journeyEnvelope(controlValues("CTL-01"), { id: "no-such" })));
        expectRefusal(unknown, 422, "journey.unknown", "an unknown journey");
        checkFieldIsLeftOut(path(unknown.json(), "errors", 0) as Record<string, unknown>);

        const verdictOf = async (what: string, body: string, accepted: boolean, found: string): Promise<void> => {
          const reply = await context.http.postJson(url, body);
          expectStatus(reply, 200, what);
          checkVerdictShape(reply.json());
          expectEqual(asBoolean(path(reply.json(), "accepted")), accepted, `${what}: accepted`);
          if (found !== "") expectSet(codes(path(reply.json(), "errors")), [found], what);
        };
        await verdictOf(
          "a journey id that is no string",
          checked(journeyEnvelope(controlValues("CTL-01"), { id: 5 }), "journey"),
          false,
          "journey.unknown@"
        );
        const stopped = journeyEnvelope({ ...controlValues("CTL-01"), name: STOP });
        expectRefusal(await submit(context, delivered(stopped)), 422, "journey.exit", "a path that ends at an exit");
        await verdictOf("a journey that ends at an exit", checked(stopped, "journey"), false, "journey.exit@");
        await verdictOf("the page before the exit", checked(stopped, "page", "p1"), true, "");
        await verdictOf(
          "a page with a required answer left blank",
          checked(journeyEnvelope(controlValues("CTL-02")), "page", "p1"),
          false,
          "required@name"
        );
      }
    }),
    hostCase({
      id: "SUB-16",
      capability: "submissions",
      order: 1116,
      oracle: "SubmissionsContract#aCheckIsRefusedAsADeliveryIs",
      expects:
        "POST <api>/submissions/validate for a form that does not exist -> 404 form.notFound, version 0 -> 409 form.outdated, text/plain -> 415 unsupported_media_type, a body over 1 MiB -> 413 bad_document; a scope or a pageId inside the envelope, a signed wrapper's payload included, -> 400 bad_document there, and a scope inside it -> 400 on POST <api>/submissions",
      async run(context) {
        const unknown = changed((document) => (formOf(document)["id"] = "datum-tck-no-such-form"));
        expectRefusal(await validate(context, unknown), 404, "form.notFound", "a check for an unknown form");
        const stale = envelopeOf("0", controlValues("CTL-01"));
        expectRefusal(await validate(context, stale), 409, "form.outdated", "a check of a stale version");
        const url = context.api("/submissions/validate");
        const wrongType = await context.http.post(url, "text/plain", "{}");
        expectRefusal(wrongType, 415, "unsupported_media_type", "a check as text/plain");
        const huge = await context.http.postJson(url, `{"document":{"pad":"${"x".repeat(1024 * 1024 + 16)}"}}`);
        expectRefusal(huge, 413, "bad_document", "a huge check");

        const scoped = changed((document) => (document["scope"] = "journey"));
        expectRefusal(await validate(context, scoped), 400, "bad_document", "a check with a scope in its envelope");
        const paged = changed((document) => (document["pageId"] = "p1"));
        expectRefusal(await validate(context, paged), 400, "bad_document", "a check with a pageId in its envelope");
        const signed = signedWrapper(scoped, []);
        expectRefusal(await validate(context, signed), 400, "bad_document", "a check with a scope in a signed payload");
        expectRefusal(
          await submit(context, delivered(scoped)),
          400,
          "bad_document",
          "a delivery with a scope in its envelope"
        );
      }
    })
  ]
};
