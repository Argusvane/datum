import { hostCase, type CapabilityModule } from "../case.js";
import { assume, check, expectCode, expectHeader, expectRefusal, expectStatus } from "../expect.js";
import { delivered, envelope, FORM } from "../fixtures.js";
import type { Reply } from "../http.js";
import { CSRF_TOKEN, FIXTURE_FORM, PERSON_CSRF_TOKEN, REACHABLE, SUBMIT_ROUTE } from "../preflight.js";

/** Retry-After as a number of whole seconds, at least one. */
const WHOLE_SECONDS = /[1-9][0-9]*/;

/** The longest FLD-04 waits for the address limit's window to end, in seconds (the hosts' default window is 60). */
const LONGEST_WINDOW = 120;

/**
 * FLD: the flood limits (the Java kit's FloodContract): asking too often is 429 flood with
 * Retry-After. FLD-01 posts the refused CTL-02 document (no record is made) until the host refuses,
 * at most 120 times, with no pause, then does the same to an inspect question, a print and a verify where
 * those routes are on, at most 62 times each; a dry run shares the inspect question's limit. FLD-02 posts a body that does not parse, at most 400 times, until the host
 * refuses: the address limit counts a request before its body is read, so a body that never parses is
 * counted too, one of the wrong type is not, a read never is, and the count is one over the routes. FLD-03 then posts to the PDF routes from
 * the same address. FLD-04 waits for the next window and spends its budget on the inspect route alone, so a host that
 * reads the count there and never adds to it is found out. They spend the address's budget: the capability always runs last, and the
 * host sets a low per-form limit and an address limit above the rest of a kit run and below FLD-02's
 * 400 tries (Spring Boot: datum.web.throttle.limit=30 and datum.web.throttle.address-limit=300;
 * FastAPI: DATUM_WEB__THROTTLE__LIMIT=30 and DATUM_WEB__THROTTLE__ADDRESS_LIMIT=300). An address limit of 120 or less
 * would answer FLD-01's submissions in place of a per-form limit that is missing.
 *
 * The questions to the inspect route and the dry run go out as the person (`--person-header`), since a host may keep
 * those two routes for its form authors; every other request is a visitor's, so a host's password check slows none of
 * them. A host that tells nobody apart is given no person, and all of them are a visitor's.
 */
export const FLOOD: CapabilityModule = {
  capability: "flood",
  probes: [REACHABLE, CSRF_TOKEN, PERSON_CSRF_TOKEN, SUBMIT_ROUTE, FIXTURE_FORM],
  cases: [
    hostCase({
      id: "FLD-01",
      capability: "flood",
      order: 1073741823 + 9000, // Order.DEFAULT + 9000
      oracle: "FloodContract#askingTooOftenIs429WithRetryAfter",
      expects:
        "POST <api>/submissions {document: CTL-02} up to 120 times until 429 -> the last answer is 429 flood with a Retry-After of whole seconds; where those routes are on, the same of <api>/inspect {op: check, form: the fixture form} as the person (after which a dry run of CTL-02 on <api>/submissions/test as the person is 429 flood too, where that route is on: one count), of <api>/pdf {document: CTL-02} and of <api>/pdf/verify with 'hello' as application/pdf (a file that is not a PDF is counted too), each at most 62 times, too few to reach the address limit",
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
        for (const [route, contentType, sent, who] of [
          ["/inspect", "application/json", JSON.stringify({ op: "check", form: FORM }), "person"],
          ["/pdf", "application/json", body, "visitor"],
          ["/pdf/verify", "application/pdf", "hello", "visitor"]
        ] as const) {
          const ask = (): Promise<Reply> =>
            context.http.send("POST", context.api(route), { contentType, body: sent, who, jsonRoute: false });
          let reply = await ask();
          if (reply.status === 404) continue; // The route is off.
          for (let i = 1; i < 62 && reply.status !== 429; i += 1) reply = await ask();
          expectStatus(reply, 429, `after 62 requests to ${route}`);
          expectHeader(reply, "Retry-After");
          expectCode(reply, "flood");
          if (route === "/inspect") {
            const dryRun = await context.http.postJson(context.api("/submissions/test"), body, "person");
            if (dryRun.status !== 404) {
              expectRefusal(dryRun, 429, "flood", "a dry run of the form whose limit the questions spent");
            }
          }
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
    }),
    hostCase({
      id: "FLD-04",
      capability: "flood",
      order: 1073741823 + 9003, // Order.DEFAULT + 9003
      oracle: "FloodContract#theInspectRouteCountsAnAddressBeforeItReadsABody",
      expects:
        "(skipped when the inspect route is off) as the person, POST <api>/inspect as text/plain -> 415, not counted; then, in a window with budget left (while the address is over its limit the case waits the Retry-After, at most 120 s), the body { -> 400, and again up to 400 times until 429 -> 429 flood with a Retry-After of whole seconds; a body of 1 MiB + 16 bytes of padding -> 429 flood, not 413; one body { on <api>/submissions as a visitor -> 429 flood (the questions alone spent the budget the routes share)",
      async run(context) {
        const inspect = context.api("/inspect");
        const wrongType = await context.http.send("POST", inspect, {
          contentType: "text/plain",
          body: "{}",
          who: "person",
          jsonRoute: false
        });
        assume(wrongType.status !== 404, "the inspect route is off");
        expectStatus(wrongType, 415, "a question of another content type");
        const ask = (): Promise<Reply> => context.http.postJson(inspect, "{", "person");
        let last = await ask();
        if (last.status === 429) {
          // Only a window the questions spend themselves shows that they add to the count and do not just read it.
          const wait = Number(expectHeader(last, "Retry-After", WHOLE_SECONDS));
          check(wait <= LONGEST_WINDOW, `the limit's window ends in ${wait} s: this case waits ${LONGEST_WINDOW} s`);
          // A second over, for a host that rounds the time left down.
          await new Promise((resolve) => setTimeout(resolve, (wait + 1) * 1000));
          last = await ask();
        }
        expectStatus(last, 400, "a question that does not parse, from an address with budget left");
        for (let i = 0; i < 400 && last.status !== 429; i += 1) last = await ask();
        const what = "after 400 questions that do not parse";
        expectRefusal(last, 429, "flood", what);
        expectHeader(last, "Retry-After", WHOLE_SECONDS, what);
        const huge = await context.http.postJson(
          inspect,
          `{"op":"check","definition":{"pad":"${"x".repeat(1024 * 1024 + 16)}"}}`,
          "person"
        );
        expectRefusal(huge, 429, "flood", "a huge question from an address over its limit");
        const submission = await context.http.postJson(context.api("/submissions"), "{");
        expectRefusal(submission, 429, "flood", "a submission from an address whose questions spent its budget");
      }
    })
  ]
};
