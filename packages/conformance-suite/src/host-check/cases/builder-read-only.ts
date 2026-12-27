import { hostCase, type CapabilityModule, type CaseContext } from "../case.js";
import {
  check,
  expectCode,
  expectContains,
  expectEqual,
  expectHeader,
  expectJsonEqual,
  expectStatus
} from "../expect.js";
import type { Reply } from "../http.js";
import { has, path } from "../json.js";
import { PERSON_CSRF_TOKEN, REACHABLE } from "../preflight.js";
import {
  BUILD_FORM,
  CHANGES,
  NO_SUCH_FORM,
  content,
  copy,
  copyOf,
  formOf,
  load,
  loadCatalog,
  members,
  translationsOf,
  write
} from "./builder.js";

/**
 * BRO: the builder's routes of a host whose form repository cannot save (the Java kit's
 * BuilderReadOnlyContract, @Order 1750-1753). The reads answer as ever, every create and save is 501
 * forms.readOnly and stores nothing, and that answer keeps its place in the order of checks: the path, the
 * type, the length, If-Match and the strict parse are refused before it, and the definition's shape, its id,
 * a form that exists, the language changes and the kernel's check are never reached. A translations write is
 * stored all the same, since the catalogue has a store of its own. Without --build-form the whole group is
 * skipped. Run it against a TEST deployment whose repository is read-only.
 */

/** Past the builder's default limit of 1 MiB, whichever way a megabyte is counted. */
const PAST_THE_LIMIT = JSON.stringify({ tck: "a".repeat(1_100_000) });

/** A write of this text as the person. */
function send(
  context: CaseContext,
  method: "POST" | "PUT",
  url: string,
  body: string,
  headers: Record<string, string> = {},
  contentType = "application/json"
): Promise<Reply> {
  return context.http.send(method, url, {
    contentType,
    body,
    who: "person",
    headers: { Accept: "application/json", ...headers }
  });
}

/** 501 with the one entry forms.readOnly, which belongs to no component. */
function expectReadOnly(reply: Reply, what: string): void {
  expectStatus(reply, 501, what);
  expectCode(reply, "forms.readOnly", what);
  const errors = path(reply.json(), "errors") as unknown[];
  expectEqual(errors.length, 1, `${what}: the errors`);
  check(!has(errors[0], "field"), () => `${what}: the error names a field in ${reply.describe()}`);
}

/** The catalogue of this translations read with one more language, qaa, and its form title. */
function withLanguage(read: Reply, title: string): string {
  const held = path(read.json(), "catalog") as Record<string, unknown>;
  return JSON.stringify({ catalog: { ...held, qaa: { form: { title } } } });
}

/**
 * Runs writes a read-only host stores nothing of, then holds it to that. A host that did store is given the
 * definition back, so that a run against a writable one leaves the form as it found it.
 */
async function storingNothing(context: CaseContext, run: (loaded: Reply) => Promise<void>): Promise<void> {
  const loaded = await load(context);
  const catalog = await loadCatalog(context);
  try {
    await run(loaded);
  } finally {
    if ((await load(context)).header("ETag") !== loaded.header("ETag")) {
      const url = context.api(`/forms/${formOf(context)}`);
      await write(context, "PUT", url, loaded.json(), { "If-Match": "*" });
    }
  }
  const after = await load(context);
  expectEqual(after.header("ETag"), loaded.header("ETag"), "the stored form's ETag");
  expectJsonEqual(after.json(), loaded.json(), "the stored form");
  const texts = await loadCatalog(context);
  expectEqual(texts.header("ETag"), catalog.header("ETag"), "the stored catalogue's ETag");
  expectJsonEqual(texts.json(), catalog.json(), "the stored catalogue");
}

export const BUILDER_READ_ONLY: CapabilityModule = {
  capability: "builder-read-only",
  probes: [REACHABLE, PERSON_CSRF_TOKEN, BUILD_FORM],
  assumption: (target) =>
    target.buildForm === undefined ? "the host names no form a person may build (--build-form)" : undefined,
  cases: [
    hostCase({
      id: "BRO-01",
      capability: "builder-read-only",
      order: 1750,
      oracle: "BuilderReadOnlyContract#aReadOnlyHostAnswersTheBuildersReads",
      expects: `GET <api>/forms/<build-form>/definition?public=false -> 200 no-store with an ETag, 304 for that ETag, 409 form.outdated for another in If-Match; GET .../translations -> 200 { catalog } with an ETag; the copy of ${NO_SUCH_FORM} -> 404 form.notFound`,
      async run(context) {
        const url = copyOf(context, formOf(context));
        const loaded = await load(context);
        expectContains(loaded.header("Cache-Control") ?? "", "no-store", "the author's copy's Cache-Control");
        const etag = expectHeader(loaded, "ETag");
        const again = await context.http.get(url, "person", { "If-None-Match": etag });
        expectStatus(again, 304, "If-None-Match");
        expectHeader(again, "ETag", etag, "the 304");
        expectEqual(again.body.length, 0, "the 304's body length");
        const other = await context.http.get(url, "person", { "If-Match": `"${"0".repeat(64)}"` });
        expectStatus(other, 409, "If-Match with another tag");
        expectCode(other, "form.outdated", "If-Match with another tag");
        expectHeader(other, "ETag", etag, "the 409");
        const catalog = await loadCatalog(context);
        expectJsonEqual(members(catalog.json()), ["catalog"], "the members of the translations read");
        const missing = await context.http.get(copyOf(context, NO_SUCH_FORM), "person");
        expectStatus(missing, 404, "a form nobody has");
        expectCode(missing, "form.notFound", "a form nobody has");
      }
    }),
    hostCase({
      id: "BRO-02",
      capability: "builder-read-only",
      order: 1751,
      oracle: "BuilderReadOnlyContract#everyCreateAndSaveIs501FormsReadOnlyAndNothingIsStored",
      expects:
        "over a catalogue with texts in qaa: PUT of a changed definition with no If-Match, *, the current ETag or an X-Datum-Locale-Changes that removes qaa, and POST <api>/forms of a new id -> 501 with the one error forms.readOnly and no field; the stored definition and catalogue are unchanged and the new id is 404",
      async run(context) {
        const form = formOf(context);
        const url = context.api(`/forms/${form}`);
        const translations = translationsOf(context, form);
        const id = `datum-tck-${process.hrtime.bigint()}`;
        const before = await loadCatalog(context);
        try {
          // The language the header below removes has to be there for its removal to show.
          const added = await send(context, "PUT", translations, withLanguage(before, "Read only"));
          expectStatus(added, 200, "the translations write");
          const stored = path((await loadCatalog(context)).json(), "catalog", "qaa", "form", "title");
          expectEqual(stored, "Read only", "the stored text");
          await storingNothing(context, async (loaded) => {
            const changed = copy(loaded);
            changed["version"] = "tck-read-only";
            content(changed).push({ id: "tckro", type: "text", configuration: {} });
            const body = JSON.stringify(changed);
            const etag = expectHeader(loaded, "ETag");
            for (const headers of [
              {},
              { "If-Match": "*" },
              { "If-Match": etag },
              { [CHANGES]: '{"removed":["qaa"]}' }
            ] as Record<string, string>[]) {
              expectReadOnly(await send(context, "PUT", url, body, headers), `PUT with ${JSON.stringify(headers)}`);
            }
            const created = await send(context, "POST", context.api("/forms"), JSON.stringify({ ...changed, id }));
            expectReadOnly(created, "a create");
            expectStatus(await context.http.get(copyOf(context, id), "person"), 404, "the form a create named");
          });
        } finally {
          await write(context, "PUT", translations, before.json(), { "If-Match": "*" });
        }
      }
    }),
    hostCase({
      id: "BRO-03",
      capability: "builder-read-only",
      order: 1752,
      oracle: "BuilderReadOnlyContract#theChecksBeforeTheRepositoryStillRefuseAndThoseAfterItAreNotReached",
      expects: `still refused: PUT of ${NO_SUCH_FORM} and of <build-form>@1 -> 404; PUT and POST as text/plain -> 415, over 1 MiB -> 413; PUT of broken JSON with a stale If-Match -> 409 with the current ETag; PUT and POST of broken JSON -> 400 bad_document. Not reached, so 501: {}, another id, a risky pattern, a language-changes header that is not valid, a create of {} and of an id that exists`,
      async run(context) {
        const form = formOf(context);
        const url = context.api(`/forms/${form}`);
        const forms = context.api("/forms");
        await storingNothing(context, async (loaded) => {
          for (const key of [NO_SUCH_FORM, `${form}@1`]) {
            const refused = await send(context, "PUT", context.api(`/forms/${key}`), "{}");
            expectStatus(refused, 404, `PUT ${key}`);
            expectCode(refused, "form.notFound", `PUT ${key}`);
          }
          for (const [method, to] of [
            ["PUT", url],
            ["POST", forms]
          ] as const) {
            const typed = await send(context, method, to, "{}", {}, "text/plain");
            expectStatus(typed, 415, `${method} as text/plain`);
            expectCode(typed, "unsupported_media_type", `${method} as text/plain`);
            const large = await send(context, method, to, PAST_THE_LIMIT);
            expectStatus(large, 413, `${method} over the limit`);
            expectCode(large, "bad_document", `${method} over the limit`);
            const broken = await send(context, method, to, "{");
            expectStatus(broken, 400, `${method} of broken JSON`);
            expectCode(broken, "bad_document", `${method} of broken JSON`);
          }
          const stale = await send(context, "PUT", url, "{", { "If-Match": `"${"0".repeat(64)}"` });
          expectStatus(stale, 409, "a stale If-Match");
          expectCode(stale, "form.outdated", "a stale If-Match");
          expectHeader(stale, "ETag", loaded.header("ETag"), "the 409");

          const other = { ...copy(loaded), id: `${form}-other` };
          const risky = copy(loaded);
          content(risky).push({
            id: "tckfx",
            type: "text",
            configuration: {},
            rules: { visibleWhen: { run: "both", formula: 'matches(name, "(a|a?)+")' } }
          });
          const same = JSON.stringify(loaded.json());
          for (const [what, reply] of [
            ["a body that is no definition", await send(context, "PUT", url, "{}")],
            ["another id", await send(context, "PUT", url, JSON.stringify(other))],
            ["a risky pattern", await send(context, "PUT", url, JSON.stringify(risky))],
            ["language changes that are not valid", await send(context, "PUT", url, same, { [CHANGES]: "{" })],
            ["a create of no definition", await send(context, "POST", forms, "{}")],
            ["a create of an id that exists", await send(context, "POST", forms, same)]
          ] as const) {
            expectReadOnly(reply, what);
          }
        });
      }
    }),
    hostCase({
      id: "BRO-04",
      capability: "builder-read-only",
      order: 1753,
      oracle: "BuilderReadOnlyContract#aTranslationsWriteIsStoredSinceTheCatalogueHasAStoreOfItsOwn",
      expects:
        "PUT <api>/forms/<build-form>/translations with the catalogue's ETag -> 200 { catalog, savedAt }, read back, the definition's ETag unchanged; the old ETag -> 409 form.outdated; [] -> 422 catalog.invalid; " +
        `${NO_SUCH_FORM} -> 404`,
      async run(context) {
        const form = formOf(context);
        const url = translationsOf(context, form);
        const loaded = await load(context);
        const before = await loadCatalog(context);
        const first = expectHeader(before, "ETag");
        const title = `Read only ${process.hrtime.bigint()}`;
        try {
          const texts = withLanguage(before, title);
          const saved = await send(context, "PUT", url, texts, { "If-Match": first });
          expectStatus(saved, 200, "the translations write");
          expectJsonEqual(members(saved.json()), ["catalog", "savedAt"], "the members of the save");
          const read = await loadCatalog(context);
          expectEqual(read.header("ETag"), expectHeader(saved, "ETag"), "the read's ETag");
          expectJsonEqual(path(read.json(), "catalog"), path(saved.json(), "catalog"), "the catalogue read back");
          expectEqual(path(read.json(), "catalog", "qaa", "form", "title"), title, "the stored text");
          const stale = await send(context, "PUT", url, texts, { "If-Match": first });
          expectStatus(stale, 409, "the old ETag");
          expectCode(stale, "form.outdated", "the old ETag");
          const list = await send(context, "PUT", url, "[]");
          expectStatus(list, 422, "a list");
          expectCode(list, "catalog.invalid", "a list");
          const missing = await send(context, "PUT", translationsOf(context, NO_SUCH_FORM), "{}");
          expectStatus(missing, 404, "a form nobody has");
          expectCode(missing, "form.notFound", "a form nobody has");
          expectEqual((await load(context)).header("ETag"), loaded.header("ETag"), "the stored form's ETag");
        } finally {
          await write(context, "PUT", url, before.json(), { "If-Match": "*" });
        }
      }
    })
  ]
};
