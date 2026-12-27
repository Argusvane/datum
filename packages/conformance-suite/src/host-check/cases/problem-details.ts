import { hostCase, type CapabilityModule } from "../case.js";
import { check, expectCode, expectEqual, expectStatus, textAt } from "../expect.js";
import { HOST_MESSAGES } from "../host-messages.js";
import type { Reply } from "../http.js";
import { has, path } from "../json.js";
import { FORM } from "../fixtures.js";
import { CSRF_TOKEN, DEFINITION_ROUTE, FIXTURE_FORM, REACHABLE, SUBMIT_ROUTE } from "../preflight.js";

/**
 * PRB: the RFC 9457 error body (the Java kit's ProblemDetailsContract, @Order 1911-1912), of a host started with
 * problem details on (Spring Boot: datum.web.api.problem-details=true; FastAPI:
 * DATUM_WEB__API__PROBLEM_DETAILS=true). The detail is the first error's sentence, the same as without problem
 * details. Only a 500 is correlated, and no route makes one, so the case holds the refusal to carrying no
 * correlationId.
 */
export const PROBLEM_DETAILS: CapabilityModule = {
  capability: "problem-details",
  probes: [REACHABLE, CSRF_TOKEN, SUBMIT_ROUTE, DEFINITION_ROUTE, FIXTURE_FORM],
  cases: [
    hostCase({
      id: "PRB-01",
      capability: "problem-details",
      order: 1911,
      oracle: "ProblemDetailsContract#aRefusalIsAProblemDocumentWithTheSameErrors",
      expects:
        "GET <api>/forms/datum-tck-no-such-form/definition with X-Request-ID -> 404 application/problem+json: type about:blank, a title, status 404, the code's sentence as the detail, code form.notFound, the same errors list, no correlationId",
      async run(context) {
        const reply = await context.http.get(context.api("/forms/datum-tck-no-such-form/definition"), "visitor", {
          "X-Request-ID": "datum-tck-request"
        });
        expectStatus(reply, 404);
        expectEqual(reply.mediaType(), "application/problem+json", "the media type");
        const body = reply.json();
        expectEqual(textAt(body, "type"), "about:blank", "type");
        expectEqual(path(body, "status"), 404, "status");
        expectEqual(textAt(body, "code"), "form.notFound", "code");
        expectCode(reply, "form.notFound");
        check(textAt(body, "title").trim() !== "", () => `no title: ${reply.describe()}`);
        expectEqual(textAt(body, "detail"), HOST_MESSAGES["404 form.notFound"], "detail");
        check(!has(body, "correlationId"), () => `only a 500 is correlated: ${reply.describe()}`);
      }
    }),
    hostCase({
      id: "PRB-02",
      capability: "problem-details",
      order: 1912,
      oracle: "ProblemDetailsContract#theDetailIsTheSentenceOfTheCode",
      expects: `GET <api>/forms/${FORM}/definition?sha256=<64 zeros> -> 400 bad_request, with another copy's tag in If-Match -> 409 form.outdated, POST <api>/submissions of broken JSON -> 400 bad_document: application/problem+json each, whose detail and first error's message are both the code's sentence`,
      async run(context) {
        const definition = context.api(`/forms/${FORM}/definition`);
        // A read of the public copy, which a visitor reaches with the builder on too.
        const refusals: [string, Reply][] = [
          ["400 bad_request", await context.http.get(`${definition}?sha256=${"0".repeat(64)}`)],
          ["409 form.outdated", await context.http.get(definition, "visitor", { "If-Match": `"${"0".repeat(64)}"` })],
          ["400 bad_document", await context.http.postJson(context.api("/submissions"), "{")]
        ];
        for (const [refusal, reply] of refusals) {
          const sentence = HOST_MESSAGES[refusal];
          expectStatus(reply, Number(refusal.slice(0, 3)), refusal);
          expectEqual(reply.mediaType(), "application/problem+json", `${refusal}: the media type`);
          expectEqual(textAt(reply.json(), "code"), refusal.slice(4), `${refusal}: code`);
          expectEqual(textAt(reply.json(), "detail"), sentence, `${refusal}: detail`);
          expectEqual(textAt(reply.json(), "errors", 0, "message"), sentence, `${refusal}: the error's message`);
        }
      }
    })
  ]
};
