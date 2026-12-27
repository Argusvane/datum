import { createHash } from "node:crypto";

import { hostCase, type CapabilityModule, type CaseContext } from "../case.js";
import {
  check,
  expectEqual,
  expectJsonEqual,
  expectMatches,
  expectRefusal,
  expectSet,
  expectStatus,
  textAt
} from "../expect.js";
import {
  controlValues,
  CTL01_DIGEST,
  envelope,
  envelopeOf,
  golden,
  journeyEnvelope,
  signedDocuments,
  wrapped
} from "../fixtures.js";
import type { Reply } from "../http.js";
import { isRecord, path, shown } from "../json.js";
import { DRY_RUN_SWITCH, FIXTURE_FORM, PERSON_CSRF_TOKEN, REACHABLE } from "../preflight.js";

/**
 * DRY: the dry-run route (`POST /submissions/test`, off unless the host switches it on; Spring Boot:
 * datum.web.api.endpoints.test=true). The report holds the values the kernel kept for the golden
 * valid document, exactly as the golden file has them (the Java kit's SubmissionsDryRunContract), and is one flat report of
 * exactly fourteen members in one order, accepted or refused, the same on every host. What a delivery is refused for
 * before any run (400, 404, 409, 413, 415, 503 signing.not_set_up) the dry run is refused for too. The body is `{document}` and nothing else, as a
 * delivery's is: a bare document and a member beside the document (a `logLevel`, say) are 400. Every dry
 * run goes out as the person (`--person-header`), since a host may keep the route for its form authors.
 */
const dryRun = (context: CaseContext, body: string): Promise<Reply> =>
  context.http.postJson(context.api("/submissions/test"), body, "person");

/** The report's members, in the order they come and the wire page lists them. No other member is allowed. */
export const DRY_RUN_MEMBERS = [
  "outcome",
  "stage",
  "errors",
  "sent",
  "values",
  "clientDerived",
  "clockDependent",
  "serverRules",
  "visibilitySkipped",
  "document",
  "digest",
  "logs",
  "sandbox",
  "signature"
];

const DIGEST = /[0-9a-f]{64}/;

/**
 * The one shape of a dry-run report: exactly {@link DRY_RUN_MEMBERS}, in that order (no `accepted`, no nested `report`, no `notes`);
 * `errors` entries with all six keys (null where unknown, severity never null); the four lists string arrays; `logs` an
 * array; `sandbox` and `signature` null or an object.
 */
export function expectDryRunShape(report: unknown): void {
  check(isRecord(report), () => `the report is an object: ${shown(report)}`);
  expectSet(Object.keys(report), DRY_RUN_MEMBERS, "the report's members, in their order");
  check(
    ["accepted", "rejected"].includes(textAt(report, "outcome")),
    () => `outcome is accepted or rejected: ${shown(report)}`
  );
  const stage = path(report, "stage");
  check(
    stage === null || ["journey", "sandbox", "signature", "server"].includes(textAt(report, "stage")),
    () => `stage is null or journey, sandbox, signature or server: ${shown(stage)}`
  );
  const errors = path(report, "errors");
  check(Array.isArray(errors), () => `errors is an array: ${shown(errors)}`);
  for (const error of errors as unknown[]) {
    check(isRecord(error), () => `an error is an object: ${shown(error)}`);
    expectSet(
      Object.keys(error).sort(),
      ["code", "field", "message", "severity", "source", "stage"],
      `the keys of ${shown(error)}`
    );
    check(typeof error["code"] === "string", () => `an error's code is text: ${shown(error)}`);
    check(typeof error["severity"] === "string", () => `severity defaults to error: ${shown(error)}`);
  }
  check(isRecord(path(report, "sent")), () => `sent is an object: ${shown(path(report, "sent"))}`);
  const values = path(report, "values");
  check(values === null || isRecord(values), () => `values is null or an object: ${shown(values)}`);
  for (const list of ["clientDerived", "clockDependent", "serverRules", "visibilitySkipped"]) {
    const ids = path(report, list);
    check(
      Array.isArray(ids) && ids.every((id) => typeof id === "string"),
      () => `${list} is an array of strings: ${shown(ids)}`
    );
  }
  const document = path(report, "document");
  check(document === null || typeof document === "string", () => `document is null or text: ${shown(document)}`);
  const digest = path(report, "digest");
  check(digest === null || typeof digest === "string", () => `digest is null or text: ${shown(digest)}`);
  if (typeof digest === "string") {
    expectMatches(digest, DIGEST, "digest");
    const hashed = createHash("sha256").update(textAt(report, "document")).digest("hex");
    expectEqual(digest, hashed, "digest is the SHA-256 of document");
  }
  check(Array.isArray(path(report, "logs")), () => `logs is an array: ${shown(path(report, "logs"))}`);
  const sandbox = path(report, "sandbox");
  check(sandbox === null || isRecord(sandbox), () => `sandbox is null or an object: ${shown(sandbox)}`);
  if (isRecord(sandbox)) {
    expectSet(Object.keys(sandbox).sort(), ["elapsedMs", "logLevel", "rules", "unknownFields"], "the keys of sandbox");
    const { elapsedMs, rules } = sandbox;
    check(typeof elapsedMs === "number" && elapsedMs >= 0, () => `elapsedMs is a run's time: ${shown(sandbox)}`);
    check(
      Array.isArray(rules) && rules.every((id) => typeof id === "string"),
      () => `rules is an array of strings: ${shown(sandbox)}`
    );
  }
  const signature = path(report, "signature");
  check(signature === null || isRecord(signature), () => `signature is null or an object: ${shown(signature)}`);
  if (isRecord(signature)) {
    check(
      typeof signature["status"] === "string" && Array.isArray(signature["errors"]),
      () => `signature is {status, errors}: ${shown(signature)}`
    );
  }
}

export const SUBMISSIONS_TEST: CapabilityModule = {
  capability: "submissions-test",
  probes: [REACHABLE, PERSON_CSRF_TOKEN, DRY_RUN_SWITCH, FIXTURE_FORM],
  cases: [
    hostCase({
      id: "DRY-01",
      capability: "submissions-test",
      order: 1150,
      oracle: "SubmissionsDryRunContract#aDryRunReportsTheValuesTheKernelKeptForTheGoldenDocument",
      expects:
        "as the person, POST <api>/submissions/test {document: CTL-01} -> 200, outcome accepted, values equal to the golden file's CTL-01 values",
      async run(context) {
        const reply = await dryRun(context, wrapped(envelope("CTL-01")));
        expectStatus(reply, 200);
        const report = reply.json();
        expectEqual(textAt(report, "outcome"), "accepted", "outcome");
        expectJsonEqual(path(report, "values"), path(golden(), "controls", "CTL-01", "values"), "values");
      }
    }),
    hostCase({
      id: "DRY-02",
      capability: "submissions-test",
      order: 1151,
      oracle: "SubmissionsDryRunContract#anAcceptedDryRunIsOneFlatReportOfFourteenMembers",
      expects:
        "as the person, POST <api>/submissions/test {document: CTL-01} -> 200, a report of exactly the 14 members in their order, stage null, no findings, values and sandbox objects, serverRules [secret], document text, digest its SHA-256 and the one a delivery of CTL-01 answers",
      async run(context) {
        const reply = await dryRun(context, wrapped(envelope("CTL-01")));
        expectStatus(reply, 200);
        const report = reply.json();
        expectDryRunShape(report);
        expectEqual(textAt(report, "outcome"), "accepted", "outcome");
        check(path(report, "stage") === null, () => `stage is null when accepted: ${shown(report)}`);
        check(isRecord(path(report, "values")), () => `values is an object: ${shown(report)}`);
        check(
          typeof path(report, "document") === "string",
          () => `a run happened, so there is a document: ${shown(report)}`
        );
        expectEqual(textAt(report, "digest"), CTL01_DIGEST, "digest");
        expectJsonEqual(path(report, "serverRules"), ["secret"], "serverRules");
        expectJsonEqual(path(report, "errors"), [], "errors");
        check(isRecord(path(report, "sandbox")), () => `a run happened, so there is a sandbox: ${shown(report)}`);
      }
    }),
    hostCase({
      id: "DRY-03",
      capability: "submissions-test",
      order: 1152,
      oracle: "SubmissionsDryRunContract#aRefusedDryRunKeepsTheSameShapeAndNamesTheStage",
      expects:
        "as the person, POST <api>/submissions/test {document: CTL-02} -> 200, the same 14 members, outcome rejected, stage sandbox, findings with all six keys and severity error, digest 64 hex",
      async run(context) {
        const reply = await dryRun(context, wrapped(envelope("CTL-02")));
        expectStatus(reply, 200);
        const report = reply.json();
        expectDryRunShape(report);
        expectEqual(textAt(report, "outcome"), "rejected", "outcome");
        expectEqual(textAt(report, "stage"), "sandbox", "stage");
        const errors = path(report, "errors");
        check(Array.isArray(errors) && errors.length > 0, () => `a refusal lists its findings: ${shown(report)}`);
        expectEqual(textAt(report, "errors", 0, "severity"), "error", "a blocking finding's severity");
        expectMatches(textAt(report, "digest"), DIGEST, "digest");
      }
    }),
    hostCase({
      id: "DRY-04",
      capability: "submissions-test",
      order: 1153,
      oracle: "SubmissionsDryRunContract#aDryRunTakesTheDocumentAndNothingElse",
      expects:
        "as the person, POST <api>/submissions/test {document: CTL-01} with logLevel debug, or scope journey, beside the document -> 400 bad_document; the bare CTL-01 document, no {document} wrapper -> 400 bad_document",
      async run(context) {
        const document = envelope("CTL-01");
        for (const member of [{ logLevel: "debug" }, { scope: "journey" }]) {
          const beside = await dryRun(context, JSON.stringify({ document, ...member }));
          expectRefusal(beside, 400, "bad_document", "a dry run with another member");
        }
        const bare = await dryRun(context, JSON.stringify(document));
        expectRefusal(bare, 400, "bad_document", "a bare document");
      }
    }),
    hostCase({
      id: "DRY-05",
      capability: "submissions-test",
      order: 1154,
      oracle: "SubmissionsDryRunContract#aRefusalBeforeAnyRunReportsWhatWasSentAndNoRun",
      expects:
        "as the person, POST <api>/submissions/test with CTL-01's answers, one key the form does not define and a journey it does not have -> 200, outcome rejected, stage journey, the one finding journey.unknown with a null field, sent equal to the answers as sent; values, document, digest, sandbox and signature null, the lists and logs empty",
      async run(context) {
        const sent = { ...controlValues("CTL-01"), not_a_field: "kept" };
        const reply = await dryRun(context, wrapped(journeyEnvelope(sent, { id: "no-such" })));
        expectStatus(reply, 200);
        const report = reply.json();
        expectDryRunShape(report);
        expectEqual(textAt(report, "outcome"), "rejected", "outcome");
        expectEqual(textAt(report, "stage"), "journey", "stage");
        expectEqual((path(report, "errors") as unknown[]).length, 1, "the number of findings");
        expectEqual(textAt(report, "errors", 0, "code"), "journey.unknown", "the finding's code");
        check(path(report, "errors", 0, "field") === null, () => `the finding names no field: ${shown(report)}`);
        expectJsonEqual(path(report, "sent"), sent, "sent");
        for (const member of ["values", "document", "digest", "sandbox", "signature"]) {
          check(path(report, member) === null, () => `${member} is null, no run happened: ${shown(report)}`);
        }
        for (const member of ["clientDerived", "clockDependent", "serverRules", "visibilitySkipped", "logs"]) {
          expectJsonEqual(path(report, member), [], member);
        }
      }
    }),
    hostCase({
      id: "DRY-06",
      capability: "submissions-test",
      order: 1155,
      oracle: "SubmissionsDryRunContract#aDryRunIsRefusedAsADeliveryIs",
      expects:
        "as the person, POST <api>/submissions/test: a document with no version -> 400 bad_document; a form that does not exist -> 404 form.notFound; version 0 -> 409 form.outdated; text/plain -> 415 unsupported_media_type; a body over 1 MiB -> 413 bad_document",
      async run(context) {
        const named = (form: Record<string, string>): string => {
          const document = envelope("CTL-01");
          (document["versionContext"] as Record<string, unknown>)["form"] = form;
          return wrapped(document);
        };
        const { id, version } = (envelope("CTL-01")["versionContext"] as { form: { id: string; version: string } })
          .form;
        for (const [what, status, code, body] of [
          ["no version", 400, "bad_document", named({ id })],
          ["an unknown form", 404, "form.notFound", named({ id: "datum-tck-no-such-form", version })],
          ["a stale version", 409, "form.outdated", wrapped(envelopeOf("0", controlValues("CTL-01")))],
          ["a huge body", 413, "bad_document", `{"document":{"pad":"${"x".repeat(1024 * 1024 + 16)}"}}`]
        ] as const) {
          expectRefusal(await dryRun(context, body), status, code, what);
        }
        const wrongType = await context.http.post(context.api("/submissions/test"), "text/plain", "{}", "person");
        expectRefusal(wrongType, 415, "unsupported_media_type", "text/plain");
      }
    }),
    hostCase({
      id: "DRY-07",
      capability: "submissions-test",
      order: 1156,
      oracle: "SubmissionsDryRunContract#aSignedDocumentIsNotDryRunUnchecked",
      expects:
        "as the person, POST <api>/submissions/test with the wrapper {format, payload: CTL-01, signatures}, one entry in its list and none, and with CTL-01 carrying a signatures list of one entry, none of them made by a passkey -> on a host with no passkey verification 503 signing.not_set_up each; on one that has it (--capabilities names passkeys) 200 with outcome rejected at stage signature",
      async run(context) {
        const verifies = context.target.capabilities.includes("passkeys");
        for (const [what, document] of signedDocuments()) {
          const reply = await dryRun(context, wrapped(document));
          if (verifies) {
            expectStatus(reply, 200, what);
            expectEqual(textAt(reply.json(), "outcome"), "rejected", `${what}: outcome`);
            expectEqual(textAt(reply.json(), "stage"), "signature", `${what}: stage`);
          } else expectRefusal(reply, 503, "signing.not_set_up", what);
        }
      }
    })
  ]
};
