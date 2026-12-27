import {
  hostCase,
  type CapabilityModule,
  type CaseContext,
  type Probe,
  type ProbeContext,
  type ProbeOutcome
} from "../case.js";
import {
  check,
  expectCode,
  expectContains,
  expectEqual,
  expectHeader,
  expectJsonEqual,
  expectMatches,
  expectNotContains,
  expectSet,
  expectStatus,
  textAt
} from "../expect.js";
import { asString, isRecord, path } from "../json.js";
import { TransportError, type Reply } from "../http.js";
import { CSRF_TOKEN, PERSON_CSRF_TOKEN, REACHABLE } from "../preflight.js";
import type { Who } from "../target.js";

/**
 * BLD: the builder's write routes over a form the host lets the PERSON persona build (--build-form;
 * the Java kit's BuilderContract, @Order 1701-1714). Only someone who may build saves (the visitor and
 * the other person are refused 401 or 403 by the host's own security, body unchecked, since the framework owns
 * access refusals; Datum's JSON handlers answer access.denied), a save names its version with If-Match and
 * answers the new ETag, a page that fell behind is told 409 form.outdated, the kernel refuses a risky
 * pattern and a duplicate id (422) before anything is stored, a body whose id is not the key is 422,
 * and creating an id that exists is 409 form.exists. The rest holds the parts every host must agree on:
 * what the author's copy and a save answer, how If-Match is read, where a finding is, what a warning
 * says, what X-Datum-Locale-Changes may hold, and the translations read and write. A case that stores
 * something puts the form and its translations back; BLD-07 creates a form with an id of its own, which
 * stays (there is no route that deletes one). The host's own storage checks stay with the host.
 * Without --build-form the whole group is skipped (the Java assumeTrue), and the host is not touched.
 */
type Definition = Record<string, unknown>;

export function formOf(context: CaseContext): string {
  const form = context.target.buildForm;
  if (form === undefined)
    throw new Error("--build-form is missing; the capability's assumption should have skipped the group");
  return form;
}

export const NO_SUCH_FORM = "datum-tck-no-such-form";

/** One character, two UTF-16 units. */
const EMOJI = "\u{1f600}";
export const CHANGES = "X-Datum-Locale-Changes";
const REMOVED = "X-Datum-Removed-Locales";

export const copyOf = (context: CaseContext, key: string): string =>
  context.api(`/forms/${key}/definition?public=false`);
export const translationsOf = (context: CaseContext, key: string): string => context.api(`/forms/${key}/translations`);

/** A JSON write with the headers given. */
export function write(
  context: CaseContext,
  method: "POST" | "PUT",
  url: string,
  body: unknown,
  headers: Record<string, string> = {},
  who: Who = "person"
): Promise<Reply> {
  return context.http.send(method, url, {
    contentType: "application/json",
    body: JSON.stringify(body),
    who,
    headers: { Accept: "application/json", ...headers }
  });
}

/** `GET <api>/forms/{form}/translations` as the person: 200 with an ETag. */
export async function loadCatalog(context: CaseContext): Promise<Reply> {
  const loaded = await context.http.get(translationsOf(context, formOf(context)), "person");
  expectStatus(loaded, 200, "the translations");
  expectHeader(loaded, "ETag", undefined, "the translations");
  return loaded;
}

/** This many language codes that no form declares: xaa, xab and so on. */
const languages = (count: number): string[] =>
  Array.from({ length: count }, (_, at) => `x${String.fromCharCode(97 + Math.floor(at / 26), 97 + (at % 26))}`);

/** The names of an object's members, sorted. */
export const members = (value: unknown): string[] => (isRecord(value) ? Object.keys(value).sort() : []);

/** What every host says of an id that cannot be a form's address. */
export const UNUSABLE_ID =
  "A new form's id is 1 to 128 letters, digits, dots, hyphens or underscores: it is the form's address.";

/** What every host says of a PDF layout id that cannot be part of an address; it shows 64 characters of the id. */
export const unusableLayoutId = (id: string): string =>
  `The PDF layout id "${id.slice(0, 64)}" may hold only letters, digits, "_", ".", ":" and "-", at most 128: it is part of the PDF's address.`;

/** What every host says of each problem of a catalogue: fixed words, since `field` says where. */
export const CATALOG_PROBLEMS = {
  list: "A catalog is an object of locale codes.",
  languages: "A catalog holds at most 64 locales.",
  texts: "A catalog holds at most 10000 texts.",
  locale: "A top-level key is not a locale code (a language and optional subtags).",
  kinds: "A locale holds an object of kinds.",
  kind: "A kind is form, components, chrome, journeys, pdf or texts.",
  owners: "A kind holds an object of owner ids.",
  owner: "An owner holds an object of property keys.",
  branch: "A branch of the catalog is an object of keys.",
  name: "This name cannot be a key of a catalog.",
  key: "A key is at most 190 characters.",
  nesting: "A catalog nests at most 12 levels below the form or an owner.",
  size: "A translation is at most 16384 bytes of UTF-8 text.",
  text: "A translation is text."
} as const;

/** What a refusal refuses with: 422, the code first, one `kernel` place for each error, and a sentence. */
function expectRefused(reply: Reply, code: string, where: string | undefined): void {
  expectStatus(reply, 422, code);
  expectCode(reply, code);
  const errors = path(reply.json(), "errors") as unknown[];
  const places = path(reply.json(), "kernel");
  check(
    Array.isArray(places) && places.length === errors.length,
    () => `${code}: kernel does not list one place for each error in ${reply.describe()}`
  );
  expectEqual(textAt(places, 0, "code"), code, `${code}: kernel[0].code`);
  if (where !== undefined) expectEqual(textAt(places, 0, "where"), where, `${code}: kernel[0].where`);
  check(textAt(errors, 0, "message").trim() !== "", () => `${code}: no message in ${reply.describe()}`);
}

/** Runs a case that stores something, then puts back the definition and the translations it found. */
async function puttingBack(context: CaseContext, run: (loaded: Reply) => Promise<void>): Promise<void> {
  const loaded = await load(context);
  const catalog = await loadCatalog(context);
  try {
    await run(loaded);
  } finally {
    const headers = { "If-Match": "*" };
    await write(context, "PUT", context.api(`/forms/${formOf(context)}`), loaded.json(), headers);
    await write(context, "PUT", translationsOf(context, formOf(context)), catalog.json(), headers);
  }
}

/** `GET <api>/forms/{form}/definition?public=false` as the person, 200 with an ETag (BuilderContract.load). */
export async function load(context: CaseContext): Promise<Reply> {
  const loaded = await context.http.get(context.api(`/forms/${formOf(context)}/definition?public=false`), "person");
  expectStatus(loaded, 200, "load");
  expectHeader(loaded, "ETag", undefined, "load");
  return loaded;
}

/** An editable copy of the loaded definition (the cached parse is shared by the Reply). */
export function copy(reply: Reply): Definition {
  return structuredClone(reply.json()) as Definition;
}

function put(
  context: CaseContext,
  key: string,
  definition: Definition,
  who: Who,
  ifMatch: string | undefined
): Promise<Reply> {
  const headers: Record<string, string> = { Accept: "application/json" };
  if (ifMatch !== undefined) headers["If-Match"] = ifMatch;
  return context.http.send("PUT", context.api(`/forms/${key}`), {
    contentType: "application/json",
    body: JSON.stringify(definition),
    who,
    headers
  });
}

/** `root.children.content` (an array the cases add to). */
export function content(definition: Definition): unknown[] {
  const found = path(definition, "root", "children", "content");
  check(
    Array.isArray(found),
    () =>
      `the form has no root.children.content array: ${JSON.stringify(path(definition, "root", "children")).slice(0, 200)}`
  );
  return found as unknown[];
}

function codes(reply: Reply): string[] {
  const errors = path(reply.json(), "errors");
  return [...new Set(Array.isArray(errors) ? errors.map((error) => asString(path(error, "code"))) : [])].sort();
}

/**
 * The person can read the build form's author copy. A host that serves it only to signed-in people
 * answers 401/403 for the wrong persona headers, which is the run's set-up (--person-header), not the
 * host's wire contract.
 */
export const BUILD_FORM: Probe = {
  id: "build-form",
  checks:
    "GET <api>/forms/<build-form>/definition?public=false as the person answers 200 (the builder is on, the form is installed, the person may build)",
  async run(context: ProbeContext): Promise<ProbeOutcome> {
    const form = context.target.buildForm;
    if (form === undefined) return { status: "missing", message: "--build-form is not given" };
    let reply;
    try {
      reply = await context.probe("GET", context.api(`/forms/${form}/definition?public=false`), { who: "person" });
    } catch (error) {
      if (error instanceof TransportError)
        return { status: "missing", message: `cannot reach ${context.target.baseUrl}: ${error.message}` };
      throw error;
    }
    const code = reply.isJson() ? asString(path(reply.json(), "errors", 0, "code")) : "";
    if (reply.status === 200) return { status: "ok", message: `the person reads ${form}'s author copy` };
    if (reply.status === 404 && code === "") {
      return {
        status: "missing",
        message: `the definition route is off (GET ${reply.path} -> 404): switch it on for this test deployment (Spring Boot: datum.web.api.endpoints.definition=true, datum.builder.enabled=true) or leave builder out of --capabilities`
      };
    }
    if (reply.status === 404)
      return {
        status: "missing",
        message: `the build form ${form} is not installed (GET ${reply.path} -> 404 ${code}): install it or name another with --build-form`
      };
    if (reply.status === 401 || reply.status === 403) {
      return {
        status: "missing",
        message: `the person may not read ${form}'s author copy (GET ${reply.path} -> ${reply.status}): give --person-header the credentials of someone who may build, and switch the builder on (Spring Boot: datum.builder.enabled=true)`
      };
    }
    return {
      status: "unknown",
      message: `GET ${reply.path} -> ${reply.status}${code !== "" ? ` ${code}` : ""}, not 200; the cases will tell`
    };
  }
};

export const BUILDER: CapabilityModule = {
  capability: "builder",
  probes: [REACHABLE, CSRF_TOKEN, PERSON_CSRF_TOKEN, BUILD_FORM],
  assumption: (target) =>
    target.buildForm === undefined ? "the host names no form a person may build (--build-form)" : undefined,
  cases: [
    hostCase({
      id: "BLD-01",
      capability: "builder",
      order: 1701,
      oracle: "BuilderContract#onlySomeoneWhoMayBuildSaves",
      expects:
        "PUT <api>/forms/<build-form> with the loaded definition and If-Match as the visitor and as the other person -> 401 or 403 each (the host's security; body unchecked); the stored form's ETag is unchanged",
      async run(context) {
        const loaded = await load(context);
        const definition = copy(loaded);
        const etag = expectHeader(loaded, "ETag");
        for (const who of ["visitor", "other-person"] as const) {
          const refused = await put(context, formOf(context), definition, who, etag);
          // The host's own security refuses (the framework owns access refusals): 401 or 403, the body unchecked, since a
          // framework's default handler writes none (Datum's JSON handlers write access.denied when installed).
          expectStatus(refused, [401, 403], `${who}`);
        }
        expectEqual(
          (await load(context)).header("ETag"),
          loaded.header("ETag"),
          "the stored form's ETag after the refusals"
        );
      }
    }),
    hostCase({
      id: "BLD-02",
      capability: "builder",
      order: 1702,
      oracle: "BuilderContract#aSaveAnswersItsTagAndAPageThatFellBehindIsTold409",
      expects:
        'PUT with a new version and If-Match as the person -> 200, sha256 (64 hex) and ETag "<sha256>", the next load carries it; the same If-Match again -> 409 form.outdated with the current ETag',
      async run(context) {
        await puttingBack(context, async (loaded) => {
          const definition = copy(loaded);
          const etag = expectHeader(loaded, "ETag");
          definition["version"] = `tck-${process.hrtime.bigint()}`;
          const saved = await put(context, formOf(context), definition, "person", etag);
          expectStatus(saved, 200, "the save");
          const sha = textAt(saved.json(), "sha256");
          expectMatches(sha, /[0-9a-f]{64}/, "sha256");
          expectEqual(saved.header("ETag"), `"${sha}"`, "the save's ETag");
          expectEqual((await load(context)).header("ETag"), saved.header("ETag"), "the next load's ETag");

          const stale = await put(context, formOf(context), definition, "person", etag);
          expectStatus(stale, 409, "the stale save");
          expectCode(stale, "form.outdated", "the stale save");
          expectEqual(stale.header("ETag"), saved.header("ETag"), "the stale save's ETag");
        });
      }
    }),
    hostCase({
      id: "BLD-03",
      capability: "builder",
      order: 1703,
      oracle: "BuilderContract#theKernelRefusesARiskyPatternAndDuplicateIdsAndNothingIsStored",
      expects:
        'PUT a text component whose visibleWhen formula is matches(name, "(a|a?)+") -> 422 pattern.risky, kernel[0].where rules:tckfx:visibleWhen; two components with id tckdup -> 422 component.id.duplicate; the stored ETag is unchanged',
      async run(context) {
        const loaded = await load(context);
        const etag = expectHeader(loaded, "ETag");
        const risky = copy(loaded);
        content(risky).push({
          id: "tckfx",
          type: "text",
          configuration: {},
          rules: { visibleWhen: { run: "both", formula: 'matches(name, "(a|a?)+")' } }
        });
        const refused = await put(context, formOf(context), risky, "person", etag);
        expectStatus(refused, 422, "the risky pattern");
        expectCode(refused, "pattern.risky", "the risky pattern");
        expectEqual(textAt(refused.json(), "kernel", 0, "where"), "rules:tckfx:visibleWhen", "kernel[0].where");

        const duplicates = copy(loaded);
        for (let i = 0; i < 2; i += 1) content(duplicates).push({ id: "tckdup", type: "text", configuration: {} });
        const duplicate = await put(context, formOf(context), duplicates, "person", etag);
        expectStatus(duplicate, 422, "the duplicate id");
        expectCode(duplicate, "component.id.duplicate", "the duplicate id");
        expectEqual(
          (await load(context)).header("ETag"),
          loaded.header("ETag"),
          "the stored form is the one from before"
        );
      }
    }),
    hostCase({
      id: "BLD-04",
      capability: "builder",
      order: 1704,
      oracle: "BuilderContract#aBodyWhoseIdIsNotTheKeyIs422AndCreatingAnIdThatExistsIs409",
      expects:
        "PUT <build-form> with id <build-form>-other -> 422 with definition.id.mismatch among its codes; POST <api>/forms with the existing definition -> 409 form.exists",
      async run(context) {
        const loaded = await load(context);
        const other = copy(loaded);
        other["id"] = `${formOf(context)}-other`;
        const mismatch = await put(context, formOf(context), other, "person", expectHeader(loaded, "ETag"));
        expectStatus(mismatch, 422, "the id mismatch");
        const found = codes(mismatch);
        check(
          found.includes("definition.id.mismatch"),
          () => `the id mismatch: expected definition.id.mismatch among [${found.join(", ")}] in ${mismatch.describe()}`
        );

        const exists = await context.http.send("POST", context.api("/forms"), {
          contentType: "application/json",
          body: JSON.stringify(loaded.json()),
          who: "person",
          headers: { Accept: "application/json" }
        });
        expectStatus(exists, 409, "creating an id that exists");
        expectCode(exists, "form.exists", "creating an id that exists");
        check(isRecord(loaded.json()), "the loaded definition is an object");
      }
    }),
    hostCase({
      id: "BLD-05",
      capability: "builder",
      order: 1705,
      oracle: "BuilderContract#everyBuilderRouteRefusesSomeoneWhoMayNotBuildBeforeItLooksForTheForm",
      expects: `the visitor and the other person get 401 or 403 from GET <api>/forms/<build-form>/definition?public=false, POST <api>/forms and PUT <api>/forms/<build-form>/translations, and from GET ?public=false and PUT of ${NO_SUCH_FORM} (never the 404 that says whether a form exists)`,
      async run(context) {
        const form = formOf(context);
        for (const who of ["visitor", "other-person"] as const) {
          for (const key of [form, NO_SUCH_FORM]) {
            expectStatus(await context.http.get(copyOf(context, key), who), [401, 403], `${who}: the copy of ${key}`);
          }
          const writes = [
            ["POST", context.api("/forms")],
            ["PUT", translationsOf(context, form)],
            ["PUT", context.api(`/forms/${NO_SUCH_FORM}`)]
          ] as const;
          for (const [method, url] of writes) {
            const refused = await write(context, method, url, {}, {}, who);
            expectStatus(refused, [401, 403], `${who}: ${method} ${url}`);
          }
        }
      }
    }),
    hostCase({
      id: "BLD-06",
      capability: "builder",
      order: 1706,
      oracle: "BuilderContract#theAuthorsCopyIsWholeAndEarnsA304AndAFormNobodyHasIsNotFound",
      expects: `after a save of a server-secret rule GET ?public=false holds it, and If-None-Match with its ETag -> 304, the same ETag, an empty body, and If-Match with another tag -> 409 form.outdated with the ETag; GET ?public=false, PUT and PUT .../translations of ${NO_SUCH_FORM}, and PUT of <build-form>@1 -> 404 form.notFound`,
      async run(context) {
        const form = formOf(context);
        await puttingBack(context, async (loaded) => {
          const secret = copy(loaded);
          content(secret).push({
            id: "tcksecret",
            type: "text",
            configuration: {},
            rules: { visibleWhen: { run: "server-secret", formula: 'tcksecret != "tck-marker"' } }
          });
          expectStatus(await put(context, form, secret, "person", undefined), 200, "the save of a server-secret rule");
          const whole = await load(context);
          expectContains(whole.text(), "server-secret", "the author's copy");
          expectContains(whole.text(), "tck-marker", "the author's copy");
          const etag = expectHeader(whole, "ETag");
          const again = await context.http.get(copyOf(context, form), "person", { "If-None-Match": etag });
          expectStatus(again, 304, "If-None-Match");
          expectHeader(again, "ETag", etag, "the 304");
          expectEqual(again.body.length, 0, "the 304's body length");
          const other = await context.http.get(copyOf(context, form), "person", { "If-Match": `"${"0".repeat(64)}"` });
          expectStatus(other, 409, "If-Match with another tag");
          expectCode(other, "form.outdated", "If-Match with another tag");
          expectHeader(other, "ETag", etag, "the 409");
        });
        for (const reply of [
          await context.http.get(copyOf(context, NO_SUCH_FORM), "person"),
          await write(context, "PUT", context.api(`/forms/${NO_SUCH_FORM}`), {}),
          await write(context, "PUT", translationsOf(context, NO_SUCH_FORM), {}),
          await write(context, "PUT", context.api(`/forms/${form}@1`), {})
        ]) {
          expectStatus(reply, 404, "a form nobody has");
          expectCode(reply, "form.notFound", "a form nobody has");
        }
      }
    }),
    hostCase({
      id: "BLD-07",
      capability: "builder",
      order: 1707,
      oracle: "BuilderContract#aCreateAnswersWhereTheFormIsAndWhatWasStored",
      expects:
        'POST <api>/forms of a new id with a valid X-Datum-Locale-Changes -> 201, Location <api>/forms/{id}/definition?public=false, ETag "<sha256>", no X-Datum-Removed-Locales, a body with key, version, sha256, savedAt (UTC, to the second), catalog, warnings, kernelWarnings and removedLocales []; a header that is not valid -> 400 bad_document and nothing is stored; an id with a slash -> 422 definition.id.invalid at definition.id',
      async run(context) {
        const loaded = await load(context);
        const id = `datum-tck-${process.hrtime.bigint()}`;
        const definition: Definition = { ...copy(loaded), id };
        const forms = context.api("/forms");

        const badHeader = await write(context, "POST", forms, definition, { [CHANGES]: '{"removed":"qaa"}' });
        expectStatus(badHeader, 400, "a language-changes header that is not valid");
        expectCode(badHeader, "bad_document");
        expectStatus(await context.http.get(copyOf(context, id), "person"), 404, "the refused create");

        const created = await write(context, "POST", forms, definition, { [CHANGES]: '{"removed":["qaa"]}' });
        expectStatus(created, 201, "the create");
        const location = expectHeader(created, "Location");
        const where = `${context.target.apiPath}/forms/${id}/definition?public=false`;
        check(location.endsWith(where), () => `Location is ${JSON.stringify(location)}, expected it to end ${where}`);
        const body = created.json();
        expectHeader(created, "ETag", `"${textAt(body, "sha256")}"`);
        check(created.header(REMOVED) === undefined, () => `a create carries ${REMOVED}: ${created.describe()}`);
        expectEqual(textAt(body, "key"), id, "key");
        expectEqual(textAt(body, "version"), textAt(definition, "version"), "version");
        expectMatches(textAt(body, "savedAt"), /\d{4}-\d\d-\d\dT\d\d:\d\d:\d\dZ/, "savedAt");
        expectJsonEqual(path(body, "catalog"), {}, "catalog");
        for (const list of ["warnings", "kernelWarnings"]) {
          check(Array.isArray(path(body, list)), () => `${list} is not a list in ${created.describe()}`);
        }
        expectJsonEqual(path(body, "removedLocales"), [], "removedLocales");
        const read = await context.http.get(copyOf(context, id), "person");
        expectStatus(read, 200, "the created form");
        expectEqual(read.header("ETag"), created.header("ETag"), "the created form's ETag");

        const slashed = await write(context, "POST", forms, { ...definition, id: `${id}/x` });
        expectRefused(slashed, "definition.id.invalid", "definition.id");
        expectEqual(textAt(slashed.json(), "errors", 0, "message"), UNUSABLE_ID, "the sentence of an id with a slash");
      }
    }),
    hostCase({
      id: "BLD-08",
      capability: "builder",
      order: 1708,
      oracle: "BuilderContract#ifMatchTakesAStrongTagAListOrAStarAndNoOtherPreconditionIsRead",
      expects:
        "PUT of the loaded definition with no If-Match, *, the current ETag, or a list that holds it -> 200; with the current ETag weak, unquoted or followed by text, a quoted *, or an empty value -> 409 form.outdated with the current ETag; If-None-Match, If-Unmodified-Since and If-Modified-Since change nothing",
      async run(context) {
        const loaded = await load(context);
        const etag = expectHeader(loaded, "ETag");
        const save = (headers: Record<string, string>): Promise<Reply> =>
          write(context, "PUT", context.api(`/forms/${formOf(context)}`), loaded.json(), headers);
        for (const value of [undefined, "*", etag, `"other", ${etag}`, `W/${etag} , ${etag},`]) {
          const saved = await save(value === undefined ? {} : { "If-Match": value });
          expectStatus(saved, 200, `If-Match: ${value ?? "(absent)"}`);
          expectEqual(saved.header("ETag"), etag, "the ETag of the same definition");
        }
        for (const value of [`W/${etag}`, "", etag.replaceAll('"', ""), '"*"', `"other", W/${etag}`, `${etag} x`]) {
          const refused = await save({ "If-Match": value });
          expectStatus(refused, 409, `If-Match: ${value}`);
          expectCode(refused, "form.outdated", `If-Match: ${value}`);
          expectEqual(refused.header("ETag"), etag, "the 409's ETag");
        }
        const others = await save({
          "If-None-Match": etag,
          "If-Unmodified-Since": "Thu, 01 Jan 1970 00:00:00 GMT",
          "If-Modified-Since": "Fri, 31 Dec 9999 23:59:59 GMT"
        });
        expectStatus(others, 200, "the other preconditions");
      }
    }),
    hostCase({
      id: "BLD-09",
      capability: "builder",
      order: 1709,
      oracle: "BuilderContract#aDefinitionThatIsRefusedSaysWhereAndWhyInTheSamePlaceOnEveryHost",
      expects:
        "PUT without a version -> 422 definition.version.invalid at definition.version; without an id -> definition.id.invalid at definition.id; without a schemaVersion -> definition.schemaVersion.invalid at definition.schemaVersion; a 65-character version -> definition.version.tooLong at definition.version; 40 nested groups -> definition.tooDeep; a component with 2,001 options -> option.tooMany at that component; a risky pattern -> a message with the pattern in it; a PDF layout id with a slash, a space or an accent, or of 129 characters, saved or created -> pdf.layout.invalid at pdf in the fixed sentence every host has for it; the layout ids Tck9_.:- and 128 letters without a version -> definition.version.invalid alone; each with a kernel list as long as errors and nothing stored",
      async run(context) {
        const loaded = await load(context);
        const form = formOf(context);
        const refuse = async (code: string, where: string | undefined, change: (it: Definition) => void) => {
          const wrong = copy(loaded);
          change(wrong);
          const reply = await put(context, form, wrong, "person", undefined);
          expectRefused(reply, code, where);
          return reply;
        };
        await refuse("definition.version.invalid", "definition.version", (it) => delete it["version"]);
        await refuse("definition.id.invalid", "definition.id", (it) => delete it["id"]);
        await refuse(
          "definition.schemaVersion.invalid",
          "definition.schemaVersion",
          (it) => delete it["schemaVersion"]
        );
        await refuse("definition.version.tooLong", "definition.version", (it) => (it["version"] = "v".repeat(65)));
        await refuse("definition.tooDeep", undefined, (it) => {
          let nested: Definition = { id: "tckdeep", type: "text", configuration: {} };
          for (let level = 0; level < 40; level += 1) {
            nested = { id: `tckdeep${level}`, type: "group", configuration: {}, children: { content: [nested] } };
          }
          content(it).push(nested);
        });
        await refuse("option.tooMany", "root > content > tckmany", (it) => {
          const options = Array.from({ length: 2001 }, (_, at) => ({ value: `${at}`, label: `${at}` }));
          content(it).push({ id: "tckmany", type: "select", configuration: { options } });
        });
        const risky = await refuse("pattern.risky", "rules:tckfx:visibleWhen", (it) =>
          content(it).push({
            id: "tckfx",
            type: "text",
            configuration: {},
            rules: { visibleWhen: { run: "both", formula: 'matches(name, "(a|a?)+")' } }
          })
        );
        expectContains(textAt(risky.json(), "errors", 0, "message"), "(a|a?)+", "the message about the pattern");
        const savedAndCreated = async (layoutId: string, change: (it: Definition) => void = () => undefined) => {
          const root = { id: "tckpage", type: "section", configuration: {} };
          const wrong: Definition = {
            ...copy(loaded),
            pdf: { layouts: [{ id: layoutId, kind: "generated", root }] }
          };
          change(wrong);
          return [
            await put(context, form, wrong, "person", undefined),
            await write(context, "POST", context.api("/forms"), { ...wrong, id: "datum-tck-layout" })
          ];
        };
        for (const id of ["tck/layout", "tck layout", "tckl\u00e4yout", "l".repeat(129)]) {
          for (const reply of await savedAndCreated(id)) {
            expectRefused(reply, "pdf.layout.invalid", "pdf");
            expectEqual(textAt(reply.json(), "errors", 0, "message"), unusableLayoutId(id), "the layout id's sentence");
          }
        }
        // An id that may be used, in a definition refused for its version alone: nothing is stored.
        for (const id of ["Tck9_.:-", "l".repeat(128)]) {
          for (const reply of await savedAndCreated(id, (it) => delete it["version"])) {
            expectRefused(reply, "definition.version.invalid", "definition.version");
            expectEqual((path(reply.json(), "errors") as unknown[]).length, 1, `the errors beside the layout id ${id}`);
          }
        }
        expectEqual((await load(context)).header("ETag"), loaded.header("ETag"), "the stored form's ETag");
      }
    }),
    hostCase({
      id: "BLD-10",
      capability: "builder",
      order: 1710,
      oracle: "BuilderContract#aTypeNoComponentDrawsIsSavedWithAWarningInWordsAndItsPlace",
      expects:
        'PUT with a component of the type tck-unknown and a field whose visibleWhen is the text "abc" -> 200; one of warnings is a sentence that names tck-unknown; kernelWarnings has { code: component.type.unknown, where: root > content > tckodd } and { code: condition.notBoolean, where: rules:tckwhen:visibleWhen }, each with no other member',
      async run(context) {
        await puttingBack(context, async (loaded) => {
          const odd = copy(loaded);
          content(odd).push(
            { id: "tckodd", type: "tck-unknown", configuration: {} },
            {
              id: "tckwhen",
              type: "text",
              configuration: {},
              rules: { visibleWhen: { run: "both", formula: '"abc"' } }
            }
          );
          const saved = await put(context, formOf(context), odd, "person", undefined);
          expectStatus(saved, 200, "the save");
          const warnings = path(saved.json(), "warnings");
          check(
            Array.isArray(warnings) &&
              warnings.some((it) => typeof it === "string" && it.includes("tck-unknown") && it.includes(" ")),
            () => `no sentence of warnings names tck-unknown in ${saved.describe()}`
          );
          const kernel = path(saved.json(), "kernelWarnings");
          for (const [code, where] of [
            ["component.type.unknown", "root > content > tckodd"],
            ["condition.notBoolean", "rules:tckwhen:visibleWhen"]
          ]) {
            const own = Array.isArray(kernel) ? kernel.find((it) => textAt(it, "where") === where) : undefined;
            expectJsonEqual(own, { code, where }, `the kernelWarnings entry of ${where}`);
          }
        });
      }
    }),
    hostCase({
      id: "BLD-11",
      capability: "builder",
      order: 1711,
      oracle: "BuilderContract#aLanguageTheFormDropsLosesItsTranslationsAndARenamedOneKeepsThem",
      expects:
        "with the languages qaa and qab declared, and qaa, qab and qac translated: a save that no longer declares qaa -> X-Datum-Removed-Locales and removedLocales name qaa and the catalogue lost it, with no header sent; X-Datum-Locale-Changes {removed:[qac]}, which no definition declared -> the same for qac; {renamed:[{from: qab, to: qad}]} -> the texts are under qad and nothing is listed as removed",
      async run(context) {
        const form = formOf(context);
        await puttingBack(context, async (loaded) => {
          const speaking = (...codes: string[]): Definition => {
            const definition = copy(loaded);
            const localization = isRecord(definition["localization"]) ? definition["localization"] : {};
            const held = Array.isArray(localization["supportedLocales"]) ? localization["supportedLocales"] : [];
            const added = codes.map((code) => ({ code, label: code }));
            return { ...definition, localization: { ...localization, supportedLocales: [...held, ...added] } };
          };
          const save = async (definition: Definition, removed: string[], changes?: unknown): Promise<unknown> => {
            const headers = changes === undefined ? {} : { [CHANGES]: JSON.stringify(changes) };
            const saved = await write(context, "PUT", context.api(`/forms/${form}`), definition, headers);
            expectStatus(saved, 200, "the save");
            expectJsonEqual(path(saved.json(), "removedLocales"), removed, "removedLocales");
            expectEqual(saved.header(REMOVED), removed.length === 0 ? undefined : removed.join(", "), REMOVED);
            const catalog = path((await loadCatalog(context)).json(), "catalog");
            expectJsonEqual(path(saved.json(), "catalog"), catalog, "the catalogue the save answers");
            return catalog;
          };
          await save(speaking("qaa", "qab"), []);
          const texts = Object.fromEntries(["qaa", "qab", "qac"].map((code) => [code, { form: { title: code } }]));
          const held = path((await loadCatalog(context)).json(), "catalog") as Definition;
          const written = await write(context, "PUT", translationsOf(context, form), { ...held, ...texts });
          expectStatus(written, 200, "the translations");

          const own = (catalog: unknown): string[] => members(catalog).filter((code) => /^qa[a-d]$/.test(code));
          expectSet(own(await save(speaking("qab"), ["qaa"])), ["qab", "qac"], "after qaa was dropped");
          const second = await save(speaking("qab"), ["qac"], { removed: ["qac"] });
          expectSet(own(second), ["qab"], "after qac was removed");
          const third = await save(speaking("qad"), [], { renamed: [{ from: "qab", to: "qad" }] });
          expectSet(own(third), ["qad"], "after qab was renamed");
          expectEqual(textAt(third, "qad", "form", "title"), "qab", "the renamed language's text");
        });
      }
    }),
    hostCase({
      id: "BLD-12",
      capability: "builder",
      order: 1712,
      oracle: "BuilderContract#languageChangesThatAreNotInTheDocumentedShapeAre400AfterTheShape",
      expects:
        "PUT with X-Datum-Locale-Changes that is not JSON, not an object, a null list, a list that is text, a code that is no locale, a code named twice, a rename onto itself, two renames onto one code, 65 codes, a code of 191 characters, 17 levels, a member named twice, a number past the double range or an unpaired surrogate -> 400 bad_document and nothing stored; an unknown member is ignored; 64 codes, one of 190 characters, at 16 levels -> 200; an id that is not the key is 422 first",
      async run(context) {
        const loaded = await load(context);
        const changed = copy(loaded);
        changed["version"] = "tck-changes";
        const url = context.api(`/forms/${formOf(context)}`);
        for (const value of [
          "{",
          "[]",
          '{"removed":null}',
          '{"removed":"qaa"}',
          '{"removed":["not a locale"]}',
          '{"removed":["qaa","qaa"]}',
          '{"removed":["qaa"],"renamed":[{"from":"qaa","to":"qab"}]}',
          '{"renamed":[{"from":"qaa","to":"qaa"}]}',
          '{"renamed":[{"from":"qaa","to":"qac"},{"from":"qab","to":"qac"}]}',
          JSON.stringify({ removed: languages(65) }),
          JSON.stringify({ removed: [`qa${"-abcdefgh".repeat(21)}`] }),
          `{"tck":${"[".repeat(16)}${"]".repeat(16)}}`,
          '{"tck":1,"tck":2}',
          '{"tck":1e999}',
          '{"tck":"\\ud800"}'
        ]) {
          const refused = await write(context, "PUT", url, changed, { [CHANGES]: value });
          expectStatus(refused, 400, value);
          expectCode(refused, "bad_document", value);
        }
        const first = await write(context, "PUT", url, { ...changed, id: "tck-other" }, { [CHANGES]: "{" });
        expectStatus(first, 422, "an id that is not the key beside a header that is not valid");
        expectEqual((await load(context)).header("ETag"), loaded.header("ETag"), "the stored form's ETag");
        const ignored = await write(context, "PUT", url, loaded.json(), { [CHANGES]: '{"tck":1}' });
        expectStatus(ignored, 200, "a member the header does not know");
        const removed = [...languages(63), `qa${"-abcdefgh".repeat(20)}-abcdefg`];
        const most = `{"removed":${JSON.stringify(removed)},"tck":${"[".repeat(15)}${"]".repeat(15)}}`;
        const taken = await write(context, "PUT", url, loaded.json(), { [CHANGES]: most });
        expectStatus(taken, 200, "a header at its limits");
        expectSet(path(taken.json(), "removedLocales") as string[], removed, "the languages removed at the limit");
      }
    }),
    hostCase({
      id: "BLD-13",
      capability: "builder",
      order: 1713,
      oracle: "BuilderContract#theTranslationsAreReadInTheShapeTheyAreSavedIn",
      expects:
        "PUT <api>/forms/<build-form>/translations of { catalog } and of the bare catalogue -> 200 { catalog, savedAt } with an ETag; GET -> { catalog } with the same catalogue and ETag, and 304 for it; If-Match stale, weak, unquoted, empty or the definition's -> 409 form.outdated with the catalogue's ETag; none and * -> 200",
      async run(context) {
        const url = translationsOf(context, formOf(context));
        await puttingBack(context, async (loaded) => {
          const before = await loadCatalog(context);
          const first = expectHeader(before, "ETag");
          expectSet(members(before.json()), ["catalog"], "the members of the read");
          const held = path(before.json(), "catalog") as Definition;
          const texts = (title: string): Definition => ({ ...held, qaa: { form: { title } } });

          const wrapped = await write(context, "PUT", url, { catalog: texts("One") }, { "If-Match": first });
          expectStatus(wrapped, 200, "the wrapped catalogue");
          expectSet(members(wrapped.json()), ["catalog", "savedAt"], "the members of the save");
          const etag = expectHeader(wrapped, "ETag");
          const read = await loadCatalog(context);
          expectJsonEqual(read.json(), { catalog: path(wrapped.json(), "catalog") }, "the catalogue read back");
          expectEqual(textAt(read.json(), "catalog", "qaa", "form", "title"), "One", "the saved text");
          expectEqual(read.header("ETag"), etag, "the read's ETag");
          const again = await context.http.get(url, "person", { "If-None-Match": etag });
          expectStatus(again, 304, "If-None-Match");

          const definition = expectHeader(loaded, "ETag");
          for (const value of [first, definition, `W/${etag}`, etag.replaceAll('"', ""), ""]) {
            const refused = await write(context, "PUT", url, texts("Lost"), { "If-Match": value });
            expectStatus(refused, 409, `If-Match: ${value}`);
            expectCode(refused, "form.outdated", `If-Match: ${value}`);
            expectEqual(refused.header("ETag"), etag, "the 409's ETag");
          }
          expectStatus(await write(context, "PUT", url, texts("Two")), 200, "the bare catalogue, no If-Match");
          expectStatus(await write(context, "PUT", url, texts("Three"), { "If-Match": "*" }), 200, "If-Match: *");
          const last = await loadCatalog(context);
          expectEqual(textAt(last.json(), "catalog", "qaa", "form", "title"), "Three", "the last text");
        });
      }
    }),
    hostCase({
      id: "BLD-14",
      capability: "builder",
      order: 1714,
      oracle: "BuilderContract#whatIsNotACatalogueIs422WithAPointerToEachProblem",
      expects:
        "PUT .../translations with a text that is a number and a kind that does not exist -> 422, two catalog.invalid errors whose fields are the JSON Pointers /qaa/form/a~1b and /qaa/tck-kind, each problem in the fixed sentence every host has for it, and so for a key that is no language, a language, a kind, an owner and a form that are numbers, and an owner named constructor; { catalog, other } -> 422, for only a lone catalog member is unwrapped; [] -> 422 with no field; 13 levels below the form, a key of 191 letters, one of 96 emoji (192 UTF-16 units) and a text over 16 KiB -> 422 with a field; 65 languages and 10,001 texts -> 422 with no field; the stored ETag is unchanged; a catalogue at every one of these limits -> 200",
      async run(context) {
        const url = translationsOf(context, formOf(context));
        const before = await loadCatalog(context);
        const refuse = async (body: unknown): Promise<unknown[]> => {
          const refused = await write(context, "PUT", url, body);
          const sent = JSON.stringify(body).slice(0, 100);
          expectStatus(refused, 422, sent);
          expectSet(codes(refused), ["catalog.invalid"], sent);
          return path(refused.json(), "errors") as unknown[];
        };
        const two = await refuse({ catalog: { qaa: { form: { "a/b": 7 }, "tck-kind": {} } } });
        expectJsonEqual(
          two.map((error) => [textAt(error, "field"), textAt(error, "message")]).sort(),
          [
            ["/qaa/form/a~1b", CATALOG_PROBLEMS.text],
            ["/qaa/tck-kind", CATALOG_PROBLEMS.kind]
          ],
          "the fields and sentences"
        );
        const shapes = await refuse({
          "not a locale": {},
          qaa: 7,
          qab: { components: 7 },
          qac: { components: { a: 7, constructor: {} } },
          qad: { form: 7 }
        });
        expectJsonEqual(
          shapes.map((error) => [textAt(error, "field"), textAt(error, "message")]).sort(),
          [
            ["/not a locale", CATALOG_PROBLEMS.locale],
            ["/qaa", CATALOG_PROBLEMS.kinds],
            ["/qab/components", CATALOG_PROBLEMS.owners],
            ["/qac/components/a", CATALOG_PROBLEMS.owner],
            ["/qac/components/constructor", CATALOG_PROBLEMS.name],
            ["/qad/form", CATALOG_PROBLEMS.branch]
          ],
          "the fields and sentences of a catalogue of the wrong shape"
        );
        await refuse({ catalog: { qaa: { form: { title: "x" } } }, other: 1 });
        const nested = (levels: number): unknown =>
          Array.from({ length: levels }).reduce((below) => ({ k: below }), { t: "x" });
        const texts = (count: number): Definition =>
          Object.fromEntries(Array.from({ length: count }, (_, at) => [`t${at}`, "x"]));
        const spoken = (count: number): Definition =>
          Object.fromEntries(languages(count).map((code) => [code, { form: { t: "x" } }]));
        for (const [form, field, sentence] of [
          [nested(13), `/qaa/form${"/k".repeat(13)}`, CATALOG_PROBLEMS.nesting],
          [{ ["k".repeat(191)]: "x" }, `/qaa/form/${"k".repeat(191)}`, CATALOG_PROBLEMS.key],
          [{ [EMOJI.repeat(96)]: "x" }, `/qaa/form/${EMOJI.repeat(96)}`, CATALOG_PROBLEMS.key],
          [{ t: "x".repeat(16385) }, "/qaa/form/t", CATALOG_PROBLEMS.size]
        ] as const) {
          const errors = await refuse({ qaa: { form } });
          expectJsonEqual(
            errors.map((error) => [textAt(error, "field"), textAt(error, "message")]),
            [[field, sentence]],
            "the field and sentence of a limit"
          );
        }
        for (const [what, body, sentence] of [
          ["a body that is a list", [], CATALOG_PROBLEMS.list],
          ["65 languages", spoken(65), CATALOG_PROBLEMS.languages],
          ["10,001 texts", { qaa: { form: texts(10001) } }, CATALOG_PROBLEMS.texts]
        ] as const) {
          const whole = await refuse(body);
          expectEqual(whole.length, 1, `the errors of ${what}`);
          expectEqual(textAt(whole, 0, "message"), sentence, `the sentence of ${what}`);
          expectNotContains(members(whole[0]).join(" "), "field", `the error of ${what}`);
        }
        expectEqual((await loadCatalog(context)).header("ETag"), before.header("ETag"), "the stored catalogue's ETag");

        await puttingBack(context, async () => {
          const most = {
            ...spoken(63),
            qaa: {
              form: { ...(nested(12) as Definition), ["k".repeat(190)]: "x".repeat(16384), [EMOJI.repeat(95)]: "x" },
              components: { name: texts(10000 - 63 - 3) }
            }
          };
          const saved = await write(context, "PUT", url, { catalog: most });
          expectStatus(saved, 200, "a catalogue at its limits");
          const stored = path((await loadCatalog(context)).json(), "catalog");
          expectSet(members(stored), members(most), "the languages stored at the limit");
          expectJsonEqual(path(stored, "qaa", "form"), most.qaa.form, "the texts stored at the limit");
        });
      }
    })
  ]
};
