import { hostCase, type CapabilityModule } from "../case.js";
import { check, expectCode, expectEqual, expectStatus, textAt } from "../expect.js";
import { HOST_MESSAGES } from "../host-messages.js";
import { has, path } from "../json.js";
import { DEFINITION_ROUTE, REACHABLE } from "../preflight.js";

/**
 * PRB: the RFC 9457 error body (the Java kit's ProblemDetailsContract, @Order 1911), of a host started with
 * problem details on (Spring Boot: datum.web.api.problem-details=true; FastAPI:
 * DATUM_WEB__API__PROBLEM_DETAILS=true). Only a 500 is correlated, and no route makes one, so the case
 * holds the refusal to carrying no correlationId.
 */
export const PROBLEM_DETAILS: CapabilityModule = {
  capability: "problem-details",
  probes: [REACHABLE, DEFINITION_ROUTE],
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
    })
  ]
};
