import { hostCase, type CapabilityModule } from "../case.js";
import {
  assume,
  check,
  expectCode,
  expectEqual,
  expectHeadRefused,
  expectHeader,
  expectNotContains,
  expectSha256Tag,
  expectStatus,
  textAt
} from "../expect.js";
import type { Reply } from "../http.js";
import { canonicalJson, has, isRecord, path } from "../json.js";
import { FORM, SECRET_MARKER, VERSION } from "../fixtures.js";
import { CSRF_TOKEN, DEFINITION_ROUTE, FIXTURE_FORM, REACHABLE } from "../preflight.js";
import type { Who } from "../target.js";

/**
 * FRM: the definition reads of the fixture form (the Java kit's FormsContract): the public copy
 * (never the server-secret rule) under the plain key and the catalog key `id@version` (as the
 * security suite's SEC-02 asks), its ETag and the 304 it earns, 404 form.notFound for a version
 * that is not current and for a form that does not exist, and, with the builder off, a 404 for the
 * author's copy (`?public=false`) that carries no ETag and none of the secret rule, and no route that writes a form
 * or its translations: a route the host has switched off is the framework's own answer. The translations the form has
 * (an empty catalogue when it has none) are read as the public copy is, by the form's id alone, another site's page
 * gets no CORS header, and a parameter the host cannot read is named. A read answers no HEAD, takes If-None-Match by
 * its grammar and refuses an If-Match that names another copy. A version asked for by its hash (`?sha256=`) is refused,
 * never answered with the current one as though it were that.
 */
const definition = (api: (path: string) => string, key: string): string => api(`/forms/${key}/definition`);
const translations = (api: (path: string) => string, key: string): string => api(`/forms/${key}/translations`);

/** A site no host lets in. */
const OTHER_SITE = "https://datum-tck.invalid";

export const FORMS: CapabilityModule = {
  capability: "forms",
  probes: [REACHABLE, CSRF_TOKEN, DEFINITION_ROUTE, FIXTURE_FORM],
  cases: [
    hostCase({
      id: "FRM-01",
      capability: "forms",
      order: 1201,
      oracle: "FormsContract#thePublicCopyOfTheFormAnswers200WithoutTheServerSecretRule",
      expects: `GET <api>/forms/{${FORM}%40${VERSION} | ${FORM} | ${FORM}@${VERSION}}/definition -> 200 JSON with id ${FORM}, with a Cache-Control header, without "server-secret" or the fixture's secret marker; ${FORM}%402 -> 404 form.notFound`,
      async run(context) {
        for (const key of [`${FORM}%40${VERSION}`, FORM, `${FORM}@${VERSION}`]) {
          const reply = await context.http.get(definition(context.api, key));
          expectStatus(reply, 200, key);
          check(
            reply.mediaType().endsWith("json"),
            () => `${key}: the media type ${JSON.stringify(reply.mediaType())} does not end with json`
          );
          expectHeader(reply, "Cache-Control", undefined, key);
          expectNotContains(reply.text(), "server-secret", key);
          expectNotContains(reply.text(), SECRET_MARKER, key);
          expectEqual(textAt(reply.json(), "id"), FORM, `${key}: id`);
        }
        const otherVersion = await context.http.get(definition(context.api, `${FORM}%402`));
        expectStatus(otherVersion, 404, "a version that is not current");
        expectCode(otherVersion, "form.notFound", "a version that is not current");
      }
    }),
    hostCase({
      id: "FRM-02",
      capability: "forms",
      order: 1202,
      oracle: "FormsContract#theDefinitionCarriesAnETagThatEarnsA304",
      expects:
        'GET the definition -> 200 with ETag "<the SHA-256 of its canonical JSON, 64 hex>"; again with If-None-Match: <etag> -> 304, the same ETag, an empty body; with another tag -> 200 and the same ETag',
      async run(context) {
        const reply = await context.http.get(definition(context.api, FORM));
        expectStatus(reply, 200);
        const etag = expectSha256Tag(reply, canonicalJson(reply.json()), "the definition");
        const again = await context.http.get(definition(context.api, FORM), "visitor", { "If-None-Match": etag });
        expectStatus(again, 304, "If-None-Match");
        expectHeader(again, "ETag", etag, "the 304");
        expectEqual(again.body.length, 0, "the 304's body length");
        const stale = await context.http.get(definition(context.api, FORM), "visitor", {
          "If-None-Match": `"${"0".repeat(64)}"`
        });
        expectStatus(stale, 200, "If-None-Match with another tag");
        expectHeader(stale, "ETag", etag, "If-None-Match with another tag");
      }
    }),
    hostCase({
      id: "FRM-03",
      capability: "forms",
      order: 1203,
      oracle: "FormsContract#aFormThatDoesNotExistIs404",
      expects:
        "GET <api>/forms/{datum-tck-no-such-form | bad%20key}/definition -> 404 form.notFound, and the error names no field",
      async run(context) {
        for (const key of ["datum-tck-no-such-form", "bad%20key"]) {
          const reply = await context.http.get(definition(context.api, key));
          expectStatus(reply, 404, key);
          expectCode(reply, "form.notFound", key);
          check(
            !has(path(reply.json(), "errors", 0), "field"),
            () => `${key}: the error is about no field: ${reply.describe()}`
          );
        }
      }
    }),
    hostCase({
      id: "FRM-04",
      capability: "forms",
      order: 1204,
      oracle: "FormsContract#theAuthorsCopyIsNotServedWithTheBuilderOff",
      expects: `with the builder off (no --builder-enabled; skipped when it is on): GET <api>/forms/{${FORM} | ${FORM}@${VERSION} | datum-tck-no-such-form}/definition?public=false -> 404, no ETag header, a body without "server-secret" or the fixture's secret marker`,
      async run(context) {
        assume(!context.target.builderEnabled, "the builder is on: the builder contract reads the author's copy");
        for (const key of [FORM, `${FORM}@${VERSION}`, "datum-tck-no-such-form"]) {
          const reply = await context.http.get(`${definition(context.api, key)}?public=false`);
          expectStatus(reply, 404, key);
          expectNotContains(reply.text(), SECRET_MARKER, key);
          expectNotContains(reply.text(), "server-secret", key);
          check(reply.header("ETag") === undefined, () => `${key}: a 404 carries an ETag header: ${reply.describe()}`);
        }
      }
    }),
    hostCase({
      id: "FRM-05",
      capability: "forms",
      order: 1205,
      oracle: "FormsContract#noFormCanBeWrittenWithTheBuilderOff",
      expects: `with the builder off (no --builder-enabled; skipped when it is on): POST <api>/forms, PUT <api>/forms/${FORM} and PUT <api>/forms/${FORM}/translations -> 404 or 405, or 401 or 403 from the application's security, with no Datum form.* or definition.* code, and no Datum errors list on a 404 or 405`,
      async run(context) {
        assume(!context.target.builderEnabled, "the builder is on: the builder contract writes");
        for (const [method, route] of [
          ["POST", "/forms"],
          ["PUT", `/forms/${FORM}`],
          ["PUT", `/forms/${FORM}/translations`]
        ] as const) {
          const reply = await context.http.send(method, context.api(route), {
            contentType: "application/json",
            body: "{}",
            who: "person",
            headers: { Accept: "application/json" }
          });
          expectStatus(reply, [401, 403, 404, 405], `${method} ${route}`);
          check(
            ![404, 405].includes(reply.status) || !(reply.isJson() && has(reply.json(), "errors")),
            () => `a route that is off is not Datum's to answer: ${reply.describe()}`
          );
          for (const word of ["form.", "definition."]) expectNotContains(reply.text(), word, `${method} ${route}`);
        }
      }
    }),
    hostCase({
      id: "FRM-06",
      capability: "forms",
      order: 1206,
      oracle: "FormsContract#theTranslationsAreACatalogWithAnETagThatEarnsA304",
      expects: `GET <api>/forms/${FORM}/translations -> 200 {catalog: {...}} with a quoted ETag and Cache-Control: no-cache; again with If-None-Match -> 304, the same two headers, an empty body; <api>/forms/{datum-tck-no-such-form | ${FORM}@${VERSION}}/translations -> 404 form.notFound`,
      async run(context) {
        const url = translations(context.api, FORM);
        const reply = await context.http.get(url);
        expectStatus(reply, 200);
        check(isRecord(path(reply.json(), "catalog")), () => `no catalog object: ${reply.describe()}`);
        const etag = expectHeader(reply, "ETag", /"[^"]+"/);
        expectHeader(reply, "Cache-Control", "no-cache");
        const again = await context.http.get(url, "visitor", { "If-None-Match": etag });
        expectStatus(again, 304, "If-None-Match");
        expectHeader(again, "ETag", etag, "the 304");
        expectHeader(again, "Cache-Control", "no-cache", "the 304");
        expectEqual(again.body.length, 0, "the 304's body length");
        // A catalogue belongs to the form, not to a version of it.
        for (const key of ["datum-tck-no-such-form", `${FORM}@${VERSION}`]) {
          const missing = await context.http.get(translations(context.api, key));
          expectStatus(missing, 404, key);
          expectCode(missing, "form.notFound", key);
        }
      }
    }),
    hostCase({
      id: "FRM-07",
      capability: "forms",
      order: 1207,
      oracle: "FormsContract#theHostAddsNoCorsHeaderOfItsOwn",
      expects: `GET <api>/forms/${FORM}/definition with Origin: ${OTHER_SITE} -> 200 and no Access-Control-Allow-Origin that lets it in`,
      async run(context) {
        const reply = await context.http.get(definition(context.api, FORM), "visitor", { Origin: OTHER_SITE });
        expectStatus(reply, 200);
        const allowed = reply.header("Access-Control-Allow-Origin");
        check(
          allowed === undefined || (allowed !== "*" && allowed !== OTHER_SITE),
          () => `a page of ${OTHER_SITE} is let in: Access-Control-Allow-Origin is ${JSON.stringify(allowed)}`
        );
      }
    }),
    hostCase({
      id: "FRM-08",
      capability: "forms",
      order: 1208,
      oracle: "FormsContract#aParameterThatIsNotValidIsNamed",
      expects: `GET <api>/forms/${FORM}/definition?public=banana -> 400 bad_request with field public (as the person who may build when the builder is on; skipped then without --build-form)`,
      async run(context) {
        // With the builder on, the application's security may take any copy but the public one for the author's and
        // answer first, so the request is someone's who may build.
        const { builderEnabled, buildForm } = context.target;
        assume(
          !builderEnabled || buildForm !== undefined,
          "the builder is on: this needs a person who may build (--build-form)"
        );
        const reply = await context.http.get(
          `${definition(context.api, FORM)}?public=banana`,
          builderEnabled ? "person" : "visitor"
        );
        expectStatus(reply, 400);
        expectCode(reply, "bad_request");
        expectEqual(textAt(reply.json(), "errors", 0, "field"), "public", "field");
      }
    }),
    hostCase({
      id: "FRM-09",
      capability: "forms",
      order: 1209,
      oracle: "FormsContract#aReadDoesNotAnswerHead",
      expects: `HEAD <api>/forms/${FORM}/{definition | translations} -> 405 with an Allow header that names GET and not HEAD`,
      async run(context) {
        for (const url of [definition(context.api, FORM), translations(context.api, FORM)]) {
          expectHeadRefused(await context.http.send("HEAD", url), url);
        }
      }
    }),
    hostCase({
      id: "FRM-10",
      capability: "forms",
      order: 1210,
      oracle: "FormsContract#aConditionalReadTakesTagsByTheirGrammar",
      expects: `GET <api>/forms/${FORM}/{definition | translations}, each reply with the current ETag: If-None-Match with the tag but no quotes, or in quotes beside what is no tag (a bare x, a *) -> 200, with a list that holds it as a weak tag, or * -> 304; If-Match with the tag or * -> 200, with another tag, the tag without its quotes or as a weak tag -> 409 form.outdated, though If-None-Match names the copy`,
      async run(context) {
        const other = `"${"0".repeat(64)}"`;
        for (const url of [definition(context.api, FORM), translations(context.api, FORM)]) {
          const etag = expectHeader(await context.http.get(url), "ETag", undefined, url);
          const bare = etag.replaceAll('"', "");
          const conditional = async (headers: Record<string, string>, status: number): Promise<Reply> => {
            const what = `${url} ${JSON.stringify(headers)}`;
            const reply = await context.http.get(url, "visitor", headers);
            expectStatus(reply, status, what);
            expectHeader(reply, "ETag", etag, what);
            return reply;
          };
          for (const outside of [bare, `${etag}, x`, `*, ${etag}`]) {
            await conditional({ "If-None-Match": outside }, 200);
          }
          await conditional({ "If-None-Match": `${other}, W/${etag}` }, 304);
          await conditional({ "If-None-Match": "*" }, 304);
          await conditional({ "If-Match": etag }, 200);
          await conditional({ "If-Match": "*" }, 200);
          for (const tag of [other, bare, `W/${etag}`]) {
            const refused = await conditional({ "If-Match": tag, "If-None-Match": etag }, 409);
            expectCode(refused, "form.outdated", `${url} If-Match ${tag}`);
          }
        }
      }
    }),
    hostCase({
      id: "FRM-11",
      capability: "forms",
      order: 1211,
      oracle: "FormsContract#aVersionIsNotServedByItsHash",
      expects: `GET <api>/forms/${FORM}/definition?sha256=<the current ETag's hash | 64 zeros | empty> -> 400 bad_request with field sha256, never a definition; with --builder-enabled and --build-form, the author's copy of that form (?public=false&sha256=), asked for by the person who may build, answers the same`,
      async run(context) {
        const refused = async (url: string, query: string, who: Who): Promise<void> => {
          const current = (await context.http.get(`${url}${query}`, who)).header("ETag") ?? "";
          for (const hash of [current.replaceAll('"', ""), "0".repeat(64), ""]) {
            const asked = `${query === "" ? "?" : `${query}&`}sha256=${hash}`;
            const reply = await context.http.get(`${url}${asked}`, who);
            expectStatus(reply, 400, asked);
            expectCode(reply, "bad_request", asked);
            expectEqual(textAt(reply.json(), "errors", 0, "field"), "sha256", `${asked}: field`);
          }
        };
        // Without `public` this is a read of the public copy, which a visitor reaches with the builder on too.
        await refused(definition(context.api, FORM), "", "visitor");
        const { builderEnabled, buildForm } = context.target;
        if (builderEnabled && buildForm !== undefined) {
          await refused(definition(context.api, buildForm), "?public=false", "person");
        }
      }
    })
  ]
};
