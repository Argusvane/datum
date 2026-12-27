import { hostCase, type CapabilityModule, type CaseContext } from "../case.js";
import { check, expectEqual, expectNotContains, expectRefusal, expectStatus, textAt } from "../expect.js";
import { FORM, form, SECRET_MARKER } from "../fixtures.js";
import { asBoolean, path, type JsonValue } from "../json.js";
import { FIXTURE_FORM, INSPECT_ROUTE, PERSON_CSRF_TOKEN, REACHABLE } from "../preflight.js";
import type { Reply } from "../http.js";

/**
 * INS: the inspect route (`POST /inspect`, off unless the host switches it on; Spring Boot:
 * datum.web.api.endpoints.inspect=true), the Java kit's InspectContract. The body is an `op` and one of `definition` or
 * `form`, and nothing else. The answer is the sandbox program's as it gave it, its own refusal included, in a 200.
 * Every question goes out as the person (`--person-header`), since a host may keep the route for its form authors.
 */
const inspect = (context: CaseContext, body: JsonValue): Promise<Reply> =>
  context.http.postJson(context.api("/inspect"), JSON.stringify(body), "person");

/** A definition whose components nest past the kernel's 32 levels. */
function tooDeep(): Record<string, JsonValue> {
  let component: Record<string, JsonValue> = { id: "leaf", type: "text", configuration: {} };
  for (let level = 0; level < 40; level += 1) {
    component = { id: `c${level}`, type: "container", configuration: {}, children: { content: [component] } };
  }
  const definition = form();
  ((definition["root"] as Record<string, JsonValue>)["children"] as Record<string, JsonValue>)["content"] = [component];
  return definition;
}

export const INSPECT: CapabilityModule = {
  capability: "inspect",
  probes: [REACHABLE, PERSON_CSRF_TOKEN, INSPECT_ROUTE, FIXTURE_FORM],
  cases: [
    hostCase({
      id: "INS-01",
      capability: "inspect",
      order: 1161,
      oracle: "InspectContract#everyOpAnswersForAPostedDefinition",
      expects:
        "as the person, POST <api>/inspect {op, definition: the fixture form} for op public, check, inspect and test -> 200 {ok: true, op} each, and the public answer never carries the server-secret rule",
      async run(context) {
        for (const op of ["public", "check", "inspect", "test"]) {
          const reply = await inspect(context, { op, definition: form() });
          expectStatus(reply, 200, op);
          check(asBoolean(path(reply.json(), "ok")), () => `${op}: ok is not true: ${reply.describe()}`);
          expectEqual(textAt(reply.json(), "op"), op, "op");
          if (op === "public") expectNotContains(reply.text(), SECRET_MARKER, "the public copy");
        }
      }
    }),
    hostCase({
      id: "INS-02",
      capability: "inspect",
      order: 1162,
      oracle: "InspectContract#aFormTheHostServesIsAskedAboutByItsKey",
      expects: `as the person, POST <api>/inspect {op: inspect, form: ${FORM}} -> 200 ok true with the server-secret rule listed; a form the host does not serve -> 404 form.notFound`,
      async run(context) {
        const served = await inspect(context, { op: "inspect", form: FORM });
        expectStatus(served, 200, "a form the host serves");
        check(asBoolean(path(served.json(), "ok")), () => `ok is not true: ${served.describe()}`);
        const rules = path(served.json(), "rules");
        check(
          Array.isArray(rules) && rules.some((rule) => textAt(rule as JsonValue, "run") === "server-secret"),
          () => `the definition asked about has no server-secret rule: ${served.describe()}`
        );
        const unknown = await inspect(context, { op: "check", form: "datum-tck-no-such-form" });
        expectRefusal(unknown, 404, "form.notFound", "an unknown form");
      }
    }),
    hostCase({
      id: "INS-03",
      capability: "inspect",
      order: 1163,
      oracle: "InspectContract#aBodyThatIsNotOneQuestionIsRefused",
      expects:
        "as the person, POST <api>/inspect with a list, no op, an op that is a number or none of the four, no subject, both a definition and a form, a definition that is text, or a member beside them (tests) -> 400 bad_document each",
      async run(context) {
        const definition = form();
        for (const [what, body] of [
          ["a list", []],
          ["no op", { definition }],
          ["an op that is a number", { op: 5, definition }],
          ["an op that is none of the four", { op: "format", definition }],
          ["no subject", { op: "check" }],
          ["a definition and a form", { op: "check", definition, form: FORM }],
          ["a definition that is text", { op: "check", definition: "x" }],
          ["another member", { op: "test", definition, tests: [] }]
        ] as [string, JsonValue][]) {
          expectRefusal(await inspect(context, body), 400, "bad_document", what);
        }
      }
    }),
    hostCase({
      id: "INS-04",
      capability: "inspect",
      order: 1164,
      oracle: "InspectContract#theProgramsOwnRefusalIsRelayedInA200",
      expects:
        "as the person, POST <api>/inspect {op: inspect, definition: {}} -> 200 {ok: false, error: {code: invalid_request}}, the program's answer, never a 503",
      async run(context) {
        const reply = await inspect(context, { op: "inspect", definition: {} });
        expectStatus(reply, 200, "a definition the program refuses");
        check(path(reply.json(), "ok") === false, () => `ok is not false: ${reply.describe()}`);
        expectEqual(textAt(reply.json(), "error", "code"), "invalid_request", "error.code");
      }
    }),
    hostCase({
      id: "INS-05",
      capability: "inspect",
      order: 1165,
      oracle: "InspectContract#aDefinitionTooDeepTheWrongTypeAndAHugeBodyAreRefused",
      expects:
        "as the person, POST <api>/inspect with a definition whose components nest 40 deep -> 422 definition.tooDeep; text/plain -> 415 unsupported_media_type; a body over 1 MiB -> 413 bad_document",
      async run(context) {
        const deep = await inspect(context, { op: "check", definition: tooDeep() });
        expectRefusal(deep, 422, "definition.tooDeep", "a definition nested too deep");
        const wrongType = await context.http.post(context.api("/inspect"), "text/plain", "{}", "person");
        expectRefusal(wrongType, 415, "unsupported_media_type", "text/plain");
        const huge = await inspect(context, { op: "check", definition: { pad: "x".repeat(1024 * 1024 + 16) } });
        expectRefusal(huge, 413, "bad_document", "a huge body");
      }
    })
  ]
};
