import { hostCase, type CapabilityModule } from "../case.js";
import { assume, check, expectCode, expectHeader, expectRefusal, expectStatus } from "../expect.js";
import { delivered, envelope, FORM } from "../fixtures.js";
import type { Reply } from "../http.js";
import { CSRF_TOKEN, FIXTURE_FORM, REACHABLE, SUBMIT_ROUTE } from "../preflight.js";

/** Retry-After as a number of whole seconds, at least one. */
const WHOLE_SECONDS = /[1-9][0-9]*/;

/**
 * FLD: the flood limits (the Java kit's FloodContract): asking too often is 429 flood with
 * Retry-After. FLD-01 posts the refused CTL-02 document (no record is made) until the host refuses,
 * at most 120 times, with no pause, then does the same to a print and to a verify when the PDF routes are
 * on, at most 62 times each. FLD-02 posts a body that does not parse, at most 400 times, until the host
 * refuses: the address limit counts a request before its body is read, so a body that never parses is
 * counted too, one of the wrong type is not, a read never is, and the count is one over the routes. FLD-03 then posts to the PDF routes from
 * the same address. They spend the address's budget: the capability always runs last, and the
 * host sets a low per-form limit and an address limit above the rest of a kit run and below FLD-02's
 * 400 tries (Spring Boot: datum.web.throttle.limit=30 and datum.web.throttle.address-limit=300;
 * FastAPI: DATUM_WEB__THROTTLE__LIMIT=30 and DATUM_WEB__THROTTLE__ADDRESS_LIMIT=300).
 */
export const FLOOD: CapabilityModule = {
  capability: "flood",
  probes: [REACHABLE, CSRF_TOKEN, SUBMIT_ROUTE, FIXTURE_FORM],
  cases: [
    hostCase({
      id: "FLD-01",
      capability: "flood",
      order: 1073741823 + 9000, // Order.DEFAULT + 9000
      oracle: "FloodContract#askingTooOftenIs429WithRetryAfter",
      expects:
        "POST <api>/submissions {document: CTL-02} up to 120 times until 429 -> the last answer is 429 flood with a Retry-After of whole seconds; when the PDF routes are on, the same of <api>/pdf {document: CTL-02} and of <api>/pdf/verify with 'hello' as application/pdf (a file that is not a PDF is counted too), each at most 62 times, too few to reach the address limit",
      async run(context) {
        const body = delivered(envelope("CTL-02"));
        let last: Reply | undefined;
        for (let i = 0; i < 120; i += 1) {
          last = await context.http.postJson(context.api("/submissions"), body);
          if (last.status === 429) break;
        }
        check(last !== undefined, "no request was sent");
        expectStatus(last, 429, "after 120 submissions");
        expectHeader(last, "Retry-After", WHOLE_SECONDS);
        expectCode(last, "flood");
        for (const [route, contentType, sent] of [
          ["/pdf", "application/json", body],
          ["/pdf/verify", "application/pdf", "hello"]
        ] as const) {
          const ask = (): Promise<Reply> =>
            context.http.send("POST", context.api(route), { contentType, body: sent, jsonRoute: false });
          let reply = await ask();
          if (reply.status === 404) continue; // The route is off.
          for (let i = 1; i < 62 && reply.status !== 429; i += 1) reply = await ask();
          expectStatus(reply, 429, `after 62 requests to ${route}`);
          expectHeader(reply, "Retry-After");
          expectCode(reply, "flood");
        }
      }
    }),
    hostCase({
      id: "FLD-02",
      capability: "flood",
      order: 1073741823 + 9001, // Order.DEFAULT + 9001
      oracle: "FloodContract#aBodyThatDoesNotParseIsCountedBeforeTheParse",
      expects:
        "POST <api>/submissions as text/plain 400 times -> always 415 (never counted); then as application/json with the body { (it does not parse) up to 400 times until 429 -> the first is 400, the last answer is 429 flood with a Retry-After of whole seconds; then the same body on <api>/submissions/validate, and one over 1 MiB on <api>/submissions, are 429 flood too (counted before they are read), text/plain is still 415, and GET <api>/forms/{fixture form}/definition is not 429",
      async run(context) {
        for (let i = 0; i < 400; i += 1) {
          const wrongType = await context.http.post(context.api("/submissions"), "text/plain", "{");
          expectStatus(wrongType, 415, `text/plain, request ${i + 1}`);
        }
        let last: Reply | undefined;
        for (let i = 0; i < 400; i += 1) {
          last = await context.http.postJson(context.api("/submissions"), "{");
          if (i === 0) expectStatus(last, 400, "the first body that does not parse, after 400 of the wrong type");
          if (last.status === 429) break;
        }
        check(last !== undefined, "no request was sent");
        expectStatus(
          last,
          429,
          "after 400 bodies that do not parse (a host without the address limit answers 400 bad_document every time)"
        );
        expectHeader(last, "Retry-After", WHOLE_SECONDS);
        expectCode(last, "flood");

        // One count for every route the limit covers, taken before the body is read and after its type is.
        const checked = await context.http.postJson(context.api("/submissions/validate"), "{");
        expectRefusal(checked, 429, "flood", "a check from the same address");
        const huge = `{"document":{"pad":"${"x".repeat(1024 * 1024 + 16)}"}}`;
        expectRefusal(await context.http.postJson(context.api("/submissions"), huge), 429, "flood", "a huge body");
        const wrongType = await context.http.post(context.api("/submissions"), "text/plain", "{}");
        expectRefusal(wrongType, 415, "unsupported_media_type", "text/plain past the limit");
        const read = await context.http.get(context.api(`/forms/${FORM}/definition`));
        check(read.status !== 429, () => `only POST routes are throttled: ${read.describe()}`);
      }
    }),
    hostCase({
      id: "FLD-03",
      capability: "flood",
      order: 1073741823 + 9002, // Order.DEFAULT + 9002
      oracle: "FloodContract#thePdfRoutesCountAnAddressBeforeTheyReadABody",
      expects:
        "(skipped when the PDF routes are off) with the address's budget spent by FLD-02: POST <api>/pdf as text/plain -> 415, not counted; the body { -> 429 flood with Retry-After; a body of 1 MiB + 16 bytes of padding -> 429 flood, not 413; <api>/pdf/verify with 'hello' as application/pdf, at most 400 times -> 429 flood with Retry-After",
      async run(context) {
        const wrongType = await context.http.send("POST", context.api("/pdf"), {
          contentType: "text/plain",
          body: "{}",
          jsonRoute: false
        });
        assume(wrongType.status !== 404, "the PDF routes are off");
        expectStatus(wrongType, 415, "another content type from an address over its limit");
        const refused = (reply: Reply, what: string): void => {
          expectStatus(reply, 429, what);
          expectHeader(reply, "Retry-After", /[1-9]\d*/, what);
          expectCode(reply, "flood", what);
        };
        const pdf = context.api("/pdf");
        for (let i = 0; i < 400 && (await context.http.postJson(pdf, "{")).status !== 429; i += 1);
        refused(await context.http.postJson(pdf, "{"), "a print from an address over its limit");
        const huge = `{"document":{"pad":"${"x".repeat(1024 * 1024 + 16)}"}}`;
        refused(await context.http.postJson(pdf, huge), "a huge body from an address over its limit");
        const verify = (): Promise<Reply> => context.http.post(context.api("/pdf/verify"), "application/pdf", "hello");
        let last = await verify();
        for (let i = 0; i < 400 && last.status !== 429; i += 1) last = await verify();
        if (last.status !== 404) refused(last, "a verify from an address over its limit");
      }
    })
  ]
};
