import { hostCase, type CapabilityModule } from "../case.js";
import { assume, check, expectCode, expectStatus } from "../expect.js";
import { checked, envelope, delivered, wrapped } from "../fixtures.js";
import type { Reply } from "../http.js";
import { has } from "../json.js";
import { CSRF_TOKEN, REACHABLE, SUBMIT_ROUTE, VALIDATE_ROUTE } from "../preflight.js";

/**
 * RDN: a runtime that could not prove its program (fail-fast off, the program unreadable, or a
 * program below the host's ABI floor such as the kit's stale-program.js, refused with abi_mismatch):
 * the host still starts, and every submission is answered 503, never accepted unchecked (the Java
 * kit's RuntimeDownContract, @Order 1900-1902). The check is no verdict either: a runtime that is down answers it 503, never a 200 with a code in
 * the errors. Nor does the host print or verify a PDF. Only server.busy carries a Retry-After, so none of these does. Run it against a TEST deployment started with the
 * stale program as its sandbox program; the fixture-form probe is left out on purpose, since a host with
 * its runtime down can only answer a check with 503.
 */
function unavailable(reply: Reply, what?: string): void {
  expectStatus(reply, 503, what);
  expectCode(reply, "server.unavailable", what);
  check(reply.header("Retry-After") === undefined, () => `only server.busy carries Retry-After: ${reply.describe()}`);
}

export const RUNTIME_DOWN: CapabilityModule = {
  capability: "runtime-down",
  probes: [REACHABLE, CSRF_TOKEN, SUBMIT_ROUTE, VALIDATE_ROUTE],
  cases: [
    hostCase({
      id: "RDN-01",
      capability: "runtime-down",
      order: 1900,
      oracle: "RuntimeDownContract#aRuntimeThatCannotProveItsProgramAnswers503ToEverySubmission",
      expects: "POST <api>/submissions {document: CTL-01} -> 503 server.unavailable, no Retry-After",
      async run(context) {
        const reply = await context.http.postJson(context.api("/submissions"), delivered(envelope("CTL-01")));
        unavailable(reply);
      }
    }),
    hostCase({
      id: "RDN-02",
      capability: "runtime-down",
      order: 1901,
      oracle: "RuntimeDownContract#aRuntimeThatCannotProveItsProgramAnswers503ToAJourneyCheck",
      expects:
        "POST <api>/submissions/validate {document: CTL-01, scope: journey} -> 503 server.unavailable, no Retry-After, and no accepted member",
      async run(context) {
        const reply = await context.http.postJson(
          context.api("/submissions/validate"),
          checked(envelope("CTL-01"), "journey")
        );
        unavailable(reply);
        check(
          !has(reply.json(), "accepted"),
          () => `a runtime that is down gives no verdict, but the answer has an accepted member: ${reply.describe()}`
        );
      }
    }),
    hostCase({
      id: "RDN-03",
      capability: "runtime-down",
      order: 1902,
      oracle: "RuntimeDownContract#aRuntimeThatCannotProveItsProgramPrintsAndVerifiesNothing",
      expects:
        "(skipped when the PDF routes are off) POST <api>/pdf {document: CTL-01}, and <api>/pdf/verify with a file that starts %PDF- -> 503 server.unavailable with no Retry-After",
      async run(context) {
        const probe = await context.http.send("POST", context.api("/pdf"), {
          contentType: "text/plain",
          body: "{}",
          jsonRoute: false
        });
        assume(probe.status !== 404, "the PDF routes are off");
        const print = await context.http.postJson(context.api("/pdf"), wrapped(envelope("CTL-01")));
        const verify = await context.http.post(context.api("/pdf/verify"), "application/pdf", "%PDF-1.7\n%%EOF\n");
        for (const [reply, what] of [
          [print, "a print"],
          [verify, "a verify"]
        ] as const) {
          unavailable(reply, what);
        }
      }
    })
  ]
};
