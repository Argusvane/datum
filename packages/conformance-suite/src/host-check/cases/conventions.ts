import { hostCase, type CapabilityModule, type CaseContext } from "../case.js";
import { assume, expectCacheDirective, expectCode, expectNotContains, expectStatus } from "../expect.js";
import { checked, delivered, envelopeOf, form, validValues, VERSION, wrapped } from "../fixtures.js";
import type { Reply, SendOptions } from "../http.js";
import type { JsonValue } from "../json.js";
import { PERSON_CSRF_TOKEN, REACHABLE } from "../preflight.js";
import type { HostTarget } from "../target.js";

/**
 * CNV: the reading rules every JSON write route shares (the Java kit's ConventionsContract, @Order
 * 1171-1175): the content types it takes, what is strict JSON, the body limit and the order those are
 * judged in. The routes are those of the capabilities the run names, so one case holds the submission, check,
 * dry-run, inspect, PDF and builder routes alike. Every body is refused as it is read, so nothing is
 * judged by the kernel, stored or counted against a form; the address limit counts each one that is read. Every
 * request goes out as the person (`--person-header`), since a host may ask for a sign-in on any of these routes.
 */

/** A text no reply may carry: a refusal never echoes the body. */
const ECHO = "ZZECHOZZ";

/** The default `datum.web.api.max-body-size` and `datum.builder.max-definition-size`. */
const MAX_BODY_BYTES = 1024 * 1024;

/** The one member of a good body that a fault is put into: an answer, or a definition's label. */
const MARKED = (name: string): string => `"${name}":"${ECHO}"`;

/**
 * One fault each, put into a body the route reads and accepts (or, on the builder's create, refuses as no definition,
 * 422): a host that reads JSON less strictly answers something else than the 400. `good` holds the text
 * `MARKED(name)` once. A submission document is also refused past 64 levels (400 bad_document), so on those routes the
 * nested arrays hold the refusal but not that it comes from the 256 levels of the reader.
 */
const NOT_STRICT_JSON: readonly { what: string; body: (good: string, name: string) => string | Uint8Array }[] = [
  { what: "an empty body", body: () => "" },
  { what: "a truncated body", body: (good) => good.slice(0, -1) },
  { what: "a second value after the first", body: (good) => `${good} {}` },
  { what: "a repeated member", body: (good, name) => beside(good, name, MARKED(name)) },
  { what: "the number 1e999", body: (good, name) => beside(good, name, '"n":1e999') },
  { what: "a lone surrogate", body: (good) => good.replace(ECHO, `${ECHO}\\ud800`) },
  { what: "300 nested arrays", body: (good, name) => beside(good, name, `"n":${"[".repeat(300)}${"]".repeat(300)}`) },
  { what: "a NUL in a member's name", body: (good, name) => beside(good, name, '"n\\u0000":1') },
  { what: "a NUL byte in a text", body: (good) => good.replace(ECHO, `${ECHO}\0`) },
  {
    what: "a byte that is not UTF-8",
    body: (good) => {
      const at = good.indexOf(ECHO) + ECHO.length;
      return bytes(good.slice(0, at), [0xff], good.slice(at));
    }
  },
  { what: "a byte order mark", body: (good) => bytes("", [0xef, 0xbb, 0xbf], good) }
];

/** `good` with another member right after the marked one. */
function beside(good: string, name: string, member: string): string {
  return good.replace(MARKED(name), `${MARKED(name)},${member}`);
}

/** The route that creates a form. */
const BUILDER_CREATE = "/forms";

/** A JSON write route, and a good body for it with the member that holds {@link ECHO}. */
interface WriteRoute {
  path: string;
  good: string;
  marked: string;
}

/** The JSON write routes of the capabilities the run names; each capability's own probes say whether its switch is on. */
function writeRoutes(target: HostTarget): WriteRoute[] {
  const named = new Set(target.capabilities);
  const routes: WriteRoute[] = [];
  const document = envelopeOf(VERSION, { ...validValues(), name: ECHO });
  const add = (path: string, good: string, marked = "name"): void => void routes.push({ path, good, marked });
  if (named.has("submissions")) {
    add("/submissions", delivered(document));
    add("/submissions/validate", checked(document, "journey"));
  }
  if (named.has("submissions-test")) add("/submissions/test", wrapped(document));
  if (named.has("inspect")) {
    const definition = form();
    const root = definition["root"] as Record<string, JsonValue>;
    root["configuration"] = { ...(root["configuration"] as Record<string, JsonValue>), label: ECHO };
    add("/inspect", JSON.stringify({ op: "inspect", definition }), "label");
  }
  if (named.has("pdf")) add("/pdf", wrapped(document));
  if (named.has("builder") && target.buildForm !== undefined) {
    // No definition, so a host that reads a faulty one stores no form.
    add(BUILDER_CREATE, `{${MARKED("label")}}`, "label");
  }
  return routes;
}

function bytes(before: string, middle: readonly number[], after: string): Uint8Array {
  return new Uint8Array([...Buffer.from(before), ...middle, ...Buffer.from(after)]);
}

function send(context: CaseContext, route: WriteRoute, options: SendOptions): Promise<Reply> {
  return context.http.send("POST", context.api(route.path), { who: "person", ...options });
}

function routesOf(context: CaseContext): readonly WriteRoute[] {
  const routes = writeRoutes(context.target);
  assume(
    routes.length > 0,
    "the run names no capability with a JSON write route (submissions, submissions-test, inspect, pdf, or builder with --build-form)"
  );
  return routes;
}

const EACH = "as the person, for each JSON write route of the named capabilities";

export const CONVENTIONS: CapabilityModule = {
  capability: "conventions",
  probes: [REACHABLE, PERSON_CSRF_TOKEN],
  cases: [
    hostCase({
      id: "CNV-01",
      capability: "conventions",
      order: 1171,
      oracle: "ConventionsContract#onlyApplicationJsonInUtf8IsRead",
      expects: `${EACH}: the body { as APPLICATION/JSON; Charset="UTF-8"; foo=bar is read (400 bad_document); as application/json; charset=iso-8859-1, application/problem+json, text/plain and with no Content-Type -> 415 unsupported_media_type`,
      async run(context) {
        for (const route of routesOf(context)) {
          const read = await send(context, route, {
            contentType: 'APPLICATION/JSON; Charset="UTF-8"; foo=bar',
            body: "{"
          });
          expectStatus(read, 400, `${route.path}: letter case and parameters`);
          expectCode(read, "bad_document", `${route.path}: letter case and parameters`);
          for (const contentType of [
            "application/json; charset=iso-8859-1",
            "application/problem+json",
            "text/plain",
            undefined
          ]) {
            const what = `${route.path} as ${contentType ?? "no Content-Type"}`;
            const refused = await send(context, route, {
              ...(contentType !== undefined ? { contentType } : {}),
              body: "{}"
            });
            expectStatus(refused, 415, what);
            expectCode(refused, "unsupported_media_type", what);
          }
        }
      }
    }),
    hostCase({
      id: "CNV-02",
      capability: "conventions",
      order: 1172,
      oracle: "ConventionsContract#aBodyThatIsNotStrictJsonIs400AndIsNeverEchoed",
      expects: `${EACH}, a body the route accepts with one fault in it: ${NOT_STRICT_JSON.map(({ what }) => what).join(", ")} -> 400 bad_document, and the reply holds none of the body`,
      async run(context) {
        for (const route of routesOf(context)) {
          for (const { what, body } of NOT_STRICT_JSON) {
            const reply = await send(context, route, {
              contentType: "application/json",
              body: body(route.good, route.marked)
            });
            expectStatus(reply, 400, `${route.path}: ${what}`);
            expectCode(reply, "bad_document", `${route.path}: ${what}`);
            expectNotContains(reply.text(), ECHO, `${route.path}: ${what}`);
          }
        }
      }
    }),
    hostCase({
      id: "CNV-03",
      capability: "conventions",
      order: 1173,
      oracle: "ConventionsContract#aBodyThatIsNotAnObjectIs400",
      expects: `${EACH}: the bodies null and [] -> 400 bad_document; on the builder's create 422 definition.notRecord`,
      async run(context) {
        for (const route of routesOf(context)) {
          for (const body of ["null", "[]"]) {
            const reply = await send(context, route, { contentType: "application/json", body });
            const what = `${route.path}: the body ${body}`;
            // The builder's body is the definition itself, so its shape is a finding of the definition.
            const definition = route.path === BUILDER_CREATE;
            expectStatus(reply, definition ? 422 : 400, what);
            expectCode(reply, definition ? "definition.notRecord" : "bad_document", what);
          }
        }
      }
    }),
    hostCase({
      id: "CNV-04",
      capability: "conventions",
      order: 1174,
      oracle: "ConventionsContract#theLimitIsJudgedAfterTheContentTypeAndBeforeTheParse",
      expects: `${EACH}, at the default limit of 1 MiB: { and spaces to 1 MiB + 16 bytes -> 413 bad_document, with a Content-Length and chunked; as text/plain -> 415; { and spaces to exactly 1 MiB -> 400 bad_document`,
      async run(context) {
        const over = "{".padEnd(MAX_BODY_BYTES + 16, " ");
        const atTheLimit = "{".padEnd(MAX_BODY_BYTES, " ");
        for (const route of routesOf(context)) {
          for (const chunked of [false, true]) {
            const what = `${route.path}: a body over the limit${chunked ? ", chunked" : ""}`;
            const refused = await send(context, route, { contentType: "application/json", body: over, chunked });
            expectStatus(refused, 413, what);
            expectCode(refused, "bad_document", what);
          }
          const wrongType = await send(context, route, { contentType: "text/plain", body: over });
          expectStatus(wrongType, 415, `${route.path}: the wrong type, over the limit`);
          const read = await send(context, route, { contentType: "application/json", body: atTheLimit });
          expectStatus(read, 400, `${route.path}: a body at the limit`);
          expectCode(read, "bad_document", `${route.path}: a body at the limit`);
        }
      }
    }),
    hostCase({
      id: "CNV-05",
      capability: "conventions",
      order: 1175,
      oracle: "ConventionsContract#theAuthorsCopyIsNeverStored",
      expects:
        "with --builder-enabled and --build-form (else skipped): the person's GET <api>/forms/{build-form}/definition?public=false -> 200 with Cache-Control no-store",
      async run(context) {
        const form = context.target.buildForm;
        assume(
          context.target.builderEnabled && form !== undefined,
          "the author's copy needs --builder-enabled and --build-form"
        );
        const reply = await context.http.get(context.api(`/forms/${form}/definition?public=false`), "person");
        expectStatus(reply, 200, "the author's copy");
        expectCacheDirective(reply, "no-store", "the author's copy");
      }
    })
  ]
};
