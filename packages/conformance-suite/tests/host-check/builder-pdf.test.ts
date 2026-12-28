import { createHash } from "node:crypto";
import { createServer, type Server } from "node:http";
import { deflateSync } from "node:zlib";
import type { AddressInfo } from "node:net";

import { afterEach, describe, expect, it } from "vitest";

import { runHostCheckCli } from "../../src/host-check/cli.js";
import {
  CHOSEN_LAYOUTS_FORM,
  LAYOUTS_FORM,
  OWN_SIGNATURE,
  SIGNED_DETAILS_COUNTERSIGNATURE,
  SIGNED_DETAILS_PDF,
  SIGNED_NO_CHANGES_PDF,
  SIGNED_PDFS,
  SIGNED_TIMESTAMPED_PDF
} from "../../src/host-check/fixtures.js";
import { CATALOG_PROBLEMS, UNUSABLE_ID, unusableLayoutId } from "../../src/host-check/cases/builder.js";
import { HOST_MESSAGES } from "../../src/host-check/host-messages.js";
import { errorEntry } from "./helpers/mock-host.js";

/**
 * BLD and PDF against small stand-in hosts that answer as the Spring examples do (ui-builder-jpa and
 * webflux-pdf), one thing wrong at a time. The real examples were run against the built command; this
 * keeps the assertions honest without a JVM.
 */
const servers: Server[] = [];
afterEach(async () => {
  while (servers.length > 0) {
    const server = servers.pop() as Server;
    server.closeAllConnections();
    await new Promise((resolve) => server.close(resolve));
  }
});

async function start(
  handler: (
    method: string,
    url: string,
    headers: Record<string, string | string[] | undefined>,
    body: Buffer
  ) => { status: number; headers?: Record<string, string>; body: string | Buffer }
): Promise<string> {
  const server = createServer((request, response) => {
    const chunks: Buffer[] = [];
    request.on("data", (chunk: Buffer) => chunks.push(chunk));
    request.on("end", () => {
      const answer = handler(request.method ?? "GET", request.url ?? "/", request.headers, Buffer.concat(chunks));
      response.writeHead(answer.status, { "Cache-Control": "no-store", ...(answer.headers ?? {}) });
      response.end(answer.body);
    });
  });
  servers.push(server);
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  return `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
}

async function run(argv: string[]): Promise<{ code: number; out: string }> {
  let out = "";
  const code = await runHostCheckCli(argv, {
    stdout: (text) => void (out += text),
    stderr: (text) => void (out += text)
  });
  return { code, out };
}

const err = (status: number, code: string, headers: Record<string, string> = {}) => ({
  status,
  headers: { "Content-Type": "application/json", ...headers },
  body: JSON.stringify({ errors: [{ message: code, ...errorEntry(status, code) }] })
});
const ok = (body: unknown, headers: Record<string, string> = {}) => ({
  status: 200,
  headers: { "Content-Type": "application/json", ...headers },
  body: JSON.stringify(body)
});

interface BuilderFaults {
  visitorMaySave?: boolean;
  noTagOnSave?: boolean;
  /** The framework's own refusals: a bare 401 for the visitor, a bare 403 for the other person, no body. */
  frameworkRefusals?: boolean;
  /** One rule of the builder's routes broken. */
  broken?:
    | "form-looked-for-first"
    | "no-304"
    | "read-ignores-if-match"
    | "no-location"
    | "weak-tag-taken"
    | "no-kernel-place"
    | "any-layout-id"
    | "any-layout-id-created"
    | "layout-id-in-other-words"
    | "layout-id-of-any-character-but-a-slash"
    | "layout-id-in-any-script"
    | "layout-id-of-any-length"
    | "no-layout-id"
    | "layout-id-of-64-characters"
    | "layout-id-without-a-colon"
    | "warning-without-words"
    | "formula-warning-dropped"
    | "dropped-language-kept"
    | "header-removal-ignored"
    | "loose-changes"
    | "changes-without-limits"
    | "bare-translations"
    | "field-is-a-path"
    | "catalogue-key-repeated"
    | "catalogue-without-limits"
    | "catalogue-too-shallow";
  /**
   * A form repository that cannot save: every create and save is 501 forms.readOnly, after the checks that come first.
   * A text is the one rule of that broken.
   */
  readOnly?:
    | true
    | "writes-anyway"
    | "stores-then-refuses"
    | "changes-the-catalogue"
    | "refuses-before-if-match"
    | "refuses-after-the-shape"
    | "refuses-translations";
}

interface Component {
  id: string;
  type: string;
  configuration?: { options?: unknown[] };
  children?: { content: Component[] };
}
interface Form {
  id?: string;
  version?: string;
  schemaVersion?: string;
  localization?: { supportedLocales?: { code: string }[] };
  root: { children: { content: Component[] } };
  pdf?: { layouts: { id: string }[] };
}
type Catalog = Record<string, Record<string, Record<string, unknown>>>;
interface Changes {
  removed: string[];
  renamed: { from: string; to: string }[];
}

const tagOf = (value: unknown): string => `"${createHash("sha256").update(JSON.stringify(value)).digest("hex")}"`;

/** Whether an If-Match lets a write of the thing with this tag through. */
function matches(header: string | string[] | undefined, tag: string, weakToo: boolean): boolean {
  if (header === undefined || header === "*") return true;
  const members = String(header)
    .split(",")
    .map((member) => member.trim());
  return members.includes(tag) || (weakToo && members.includes(`W/${tag}`));
}

/** The levels of arrays and objects in a JSON value. */
const levels = (value: unknown): number =>
  typeof value === "object" && value !== null ? 1 + Math.max(0, ...Object.values(value).map(levels)) : 0;

/** Whether a language-changes header is past a limit, or not strict JSON (a repeated member, 1e999, half a surrogate pair). */
function pastLimits(header: string, codes: string[]): boolean {
  const parsed: unknown = JSON.parse(header);
  return (
    codes.length > 64 ||
    codes.some((code) => code.length > 190) ||
    levels(parsed) > 16 ||
    JSON.stringify(parsed) !== header ||
    /\\ud[89a-f]/i.test(header)
  );
}

/** What is past a catalogue's limits: the pointer of each text or level, undefined for the whole catalogue. */
function overLimits(catalog: Catalog, deepest: number): (string | undefined)[] {
  const over: (string | undefined)[] = [];
  let texts = 0;
  const walk = (tree: object, at: string, depth: number): void => {
    for (const [key, value] of Object.entries(tree)) {
      const here = `${at}/${key}`;
      if (key.length > 190) over.push(here);
      else if (typeof value === "string") {
        texts += 1;
        if (value.length > 16384) over.push(here);
      } else if (depth === deepest) over.push(here);
      else walk(value as object, here, depth + 1);
    }
  };
  for (const [code, { form = {}, components = {} }] of Object.entries(catalog)) {
    walk(form, `/${code}/form`, 0);
    for (const [owner, tree] of Object.entries(components)) walk(tree as object, `/${code}/components/${owner}`, 0);
  }
  if (texts > 10000 || Object.keys(catalog).length > 64) over.push(undefined);
  return over;
}

/** `X-Datum-Locale-Changes` read, or undefined for a value that is not in the documented shape. */
function changesOf(header: string | string[] | undefined, limited = true): Changes | undefined {
  if (header === undefined) return { removed: [], renamed: [] };
  try {
    const { removed = [], renamed = [] } = JSON.parse(String(header)) as Partial<Changes>;
    if (!Array.isArray(removed) || !Array.isArray(renamed) || String(header).startsWith("[")) return undefined;
    const from = [...removed, ...renamed.map((entry) => entry.from)];
    const to = renamed.map((entry) => entry.to);
    const wellFormed = [...from, ...to].every((code) => /^[A-Za-z]{2,8}(-[A-Za-z0-9]{1,8})*$/.test(code));
    if (limited && pastLimits(String(header), [...from, ...to])) return undefined;
    const once = new Set(from).size === from.length && new Set(to).size === to.length;
    return wellFormed && once && renamed.every((entry) => entry.from !== entry.to) ? { removed, renamed } : undefined;
  } catch {
    return undefined;
  }
}

/** The first finding that refuses a definition: its code, its place and its words. */
function finding(form: Form): [code: string, where: string, message: string] | undefined {
  if (form.version === undefined) return ["definition.version.invalid", "definition.version", "No version."];
  if (form.schemaVersion === undefined)
    return ["definition.schemaVersion.invalid", "definition.schemaVersion", "No schemaVersion."];
  if (form.version.length > 64) return ["definition.version.tooLong", "definition.version", "Too long."];
  let depth = 0;
  let level: Component[] | undefined = form.root.children.content;
  while (level !== undefined && level.length > 0) {
    depth += 1;
    level = level.find((component) => component.children !== undefined)?.children?.content;
  }
  if (depth > 32) return ["definition.tooDeep", "definition", HOST_MESSAGES["422 definition.tooDeep"]!];
  const content = form.root.children.content;
  if (content.some((component) => (component.configuration?.options?.length ?? 0) > 2000))
    return ["option.tooMany", "root > content > tckmany", "Too many options."];
  if (content.some((component) => component.id === "tckfx"))
    return ["pattern.risky", "rules:tckfx:visibleWhen", "The pattern (a|a?)+ may take very long."];
  if (content.filter((component) => component.id === "tckdup").length > 1)
    return ["component.id.duplicate", "root > content > tckdup", "Two components have the id tckdup."];
  return undefined;
}

/** The layout ids a host takes that reads the rule too widely or too narrowly. */
const LAYOUT_IDS: Partial<Record<NonNullable<BuilderFaults["broken"]>, RegExp>> = {
  "layout-id-of-any-character-but-a-slash": /^[^/]{1,128}$/,
  "layout-id-in-any-script": /^[\p{L}\p{N}_.:-]{1,128}$/u,
  "layout-id-of-any-length": /^[\w.:-]+$/,
  "no-layout-id": /^(?!)/,
  "layout-id-of-64-characters": /^[\w.:-]{1,64}$/,
  "layout-id-without-a-colon": /^[\w.-]{1,128}$/
};

/** The finding of a PDF layout id that cannot be part of an address. */
function layoutFinding(form: Form, broken: BuilderFaults["broken"]): [string, string, string] | undefined {
  const usable = (broken && LAYOUT_IDS[broken]) ?? /^[\w.:-]{1,128}$/;
  const words = broken === "layout-id-in-other-words" ? () => "Not a layout id." : unusableLayoutId;
  const odd = form.pdf?.layouts.find(({ id }) => !usable.test(id));
  return odd === undefined ? undefined : ["pdf.layout.invalid", "pdf", words(odd.id)];
}

/** Which limit of a catalogue is passed at this field, in the hosts' words. */
function limitSentence(field: string | undefined, catalog: Catalog): string {
  const { languages, texts, key, nesting, size } = CATALOG_PROBLEMS;
  if (field === undefined) return Object.keys(catalog).length > 64 ? languages : texts;
  const [, , , ...rest] = field.split("/");
  if (rest.length > 12) return nesting;
  return rest.some((name) => name.length > 190) ? key : size;
}

/** What is not the shape of a catalogue: each field and what the hosts say of it. */
function misshapen(catalog: unknown): [string | undefined, string][] {
  const { list, locale, kinds, kind, owners, owner, branch, name, text } = CATALOG_PROBLEMS;
  const object = (value: unknown): value is Record<string, unknown> =>
    typeof value === "object" && value !== null && !Array.isArray(value);
  if (!object(catalog)) return [[undefined, list]];
  return Object.entries(catalog).flatMap(([code, held]): [string, string][] => {
    if (!/^[a-z]{2,3}(-\w+)*$/i.test(code)) return [[`/${code}`, locale]];
    if (!object(held)) return [[`/${code}`, kinds]];
    return Object.entries(held).flatMap(([group, content]): [string, string][] => {
      const at = `/${code}/${group}`;
      if (group !== "form" && group !== "components") return [[at, kind]];
      if (!object(content)) return [[at, group === "form" ? branch : owners]];
      return Object.entries(content).flatMap(([key, value]): [string, string][] => {
        const here = `${at}/${key.replace("/", "~1")}`;
        if (key === "constructor") return [[here, name]];
        if (object(value) || (group === "form" && typeof value === "string")) return [];
        return [[here, group === "form" ? text : owner]];
      });
    });
  });
}

/** A builder host: the person is "Basic person", the other person "Basic other". */
async function builderHost(faults: BuilderFaults = {}): Promise<string> {
  const { broken, readOnly } = faults;
  const unable = err(501, "forms.readOnly");
  const forms = new Map<string, Form>([
    ["intake", { id: "intake", version: "1", schemaVersion: "1", root: { children: { content: [] } } } as Form]
  ]);
  const catalogs = new Map<string, Catalog>();
  const refusedFor = (problems: (readonly [code: string, where: string, message: string])[]) => ({
    ...err(422, problems[0]![0]),
    body: JSON.stringify({
      errors: problems.map(([code, , message]) => ({ code, message })),
      ...(broken === "no-kernel-place" ? {} : { kernel: problems.map(([code, where]) => ({ code, where })) })
    })
  });
  const refused = (code: string, where: string, message: string) => refusedFor([[code, where, message]]);
  const saved = (key: string, form: Form, removed: string[]) => {
    const odd = form.root.children.content.filter((component) => component.type === "tck-unknown");
    return {
      key,
      version: form.version,
      sha256: tagOf(form).slice(1, -1),
      savedAt: "2026-01-02T03:04:05Z",
      catalog: catalogs.get(key) ?? {},
      warnings: odd.map(() =>
        broken === "warning-without-words" ? "component.type.unknown" : "No component draws the type tck-unknown."
      ),
      kernelWarnings: [
        ...form.root.children.content
          .filter(({ id }) => id === "tckwhen" && broken !== "formula-warning-dropped")
          .map(({ id }) => ({ code: "condition.notBoolean", where: `rules:${id}:visibleWhen` })),
        ...odd.map(({ id }) => ({ code: "component.type.unknown", where: `root > content > ${id}` }))
      ],
      removedLocales: removed
    };
  };

  return start((method, url, headers, body) => {
    if (method === "GET" && url === "/") return { status: 200, body: "hello" };
    const who = headers["authorization"];
    const key = /^\/api\/forms\/([^/?]+)/.exec(url)?.[1] ?? "";
    const form = forms.get(key);
    const bare = faults.frameworkRefusals === true && method === "PUT";
    if (broken === "form-looked-for-first" && key !== "" && form === undefined) return err(404, "form.notFound");
    if (who !== "Basic person" && !(faults.visitorMaySave === true && method === "PUT"))
      return bare ? { status: who === undefined ? 401 : 403, body: "" } : err(403, "access.denied");
    if (key !== "" && form === undefined) return err(404, "form.notFound");

    if (url.endsWith("/translations")) {
      const catalog = catalogs.get(key) ?? {};
      const tag = tagOf(catalog);
      if (method === "GET") {
        if (headers["if-none-match"] === tag) return { status: 304, headers: { ETag: tag }, body: "" };
        return ok(broken === "bare-translations" ? catalog : { catalog }, { ETag: tag });
      }
      if (readOnly === "refuses-translations") return unable;
      if (!matches(headers["if-match"], tag, false)) return err(409, "form.outdated", { ETag: tag });
      const sent = JSON.parse(body.toString("utf8")) as Catalog & { catalog?: Catalog };
      const next: Catalog = Object.keys(sent).join() === "catalog" ? (sent.catalog as Catalog) : sent;
      const problems = misshapen(next);
      if (problems.length === 0 && broken !== "catalogue-without-limits")
        for (const field of overLimits(next, broken === "catalogue-too-shallow" ? 11 : 12))
          problems.push([field, limitSentence(field, next)]);
      if (problems.length > 0) {
        const errors = problems.map(([field, sentence]) => ({
          code: "catalog.invalid",
          message:
            broken === "catalogue-key-repeated" && sentence === CATALOG_PROBLEMS.name
              ? `${String(field)} is not a safe key.`
              : sentence,
          ...(field === undefined ? {} : { field: broken === "field-is-a-path" ? field.replaceAll("/", ".") : field })
        }));
        return { ...err(422, "catalog.invalid"), body: JSON.stringify({ errors }) };
      }
      catalogs.set(key, next);
      return ok({ catalog: next, savedAt: "2026-01-02T03:04:05Z" }, { ETag: tagOf(next) });
    }

    if (method === "GET") {
      const tag = tagOf(form);
      if (broken !== "read-ignores-if-match" && !matches(headers["if-match"] ?? "*", tag, false))
        return err(409, "form.outdated", { ETag: tag });
      return headers["if-none-match"] === tag && broken !== "no-304"
        ? { status: 304, headers: { ETag: tag }, body: "" }
        : ok(form, { ETag: tag });
    }

    if (readOnly !== undefined && readOnly !== "writes-anyway") {
      if (headers["content-type"] !== "application/json") return err(415, "unsupported_media_type");
      if (body.length > 1_048_576) return err(413, "bad_document");
      if (readOnly === "refuses-before-if-match") return unable;
      if (method === "PUT" && !matches(headers["if-match"], tagOf(form), false))
        return err(409, "form.outdated", { ETag: tagOf(form) });
      let parsed: Form;
      try {
        parsed = JSON.parse(body.toString("utf8")) as Form;
      } catch {
        return err(400, "bad_document");
      }
      if (readOnly === "stores-then-refuses" && "root" in parsed) forms.set(parsed.id ?? "", parsed);
      if (readOnly === "changes-the-catalogue") {
        const removed = changesOf(headers["x-datum-locale-changes"])?.removed ?? [];
        const kept = Object.entries(catalogs.get(key) ?? {}).filter(([code]) => !removed.includes(code));
        catalogs.set(key, Object.fromEntries(kept));
      }
      if (readOnly === "refuses-after-the-shape" && !("root" in parsed))
        return refused("definition.root.missing", "definition", "No root.");
      return unable;
    }

    const sent = JSON.parse(body.toString("utf8")) as Form;
    const changes =
      changesOf(headers["x-datum-locale-changes"], broken !== "changes-without-limits") ??
      (broken === "loose-changes" ? changesOf(undefined) : undefined);
    const anyLayout = broken === (method === "POST" ? "any-layout-id-created" : "any-layout-id");
    const wrong = [finding(sent), anyLayout ? undefined : layoutFinding(sent, broken)].filter(
      (problem) => problem !== undefined
    );
    if (method === "POST") {
      const id = sent.id ?? "";
      if (id.includes("/")) return refused("definition.id.invalid", "definition.id", UNUSABLE_ID);
      if (wrong.length > 0) return refusedFor(wrong);
      if (changes === undefined) return err(400, "bad_document");
      if (forms.has(id)) return err(409, "form.exists");
      forms.set(id, sent);
      const location = `/api/forms/${id}/definition?public=false`;
      return {
        ...ok(saved(id, sent, []), { ETag: tagOf(sent), ...(broken === "no-location" ? {} : { Location: location }) }),
        status: 201
      };
    }

    const tag = tagOf(form);
    if (!matches(headers["if-match"], tag, broken === "weak-tag-taken"))
      return err(409, "form.outdated", { ETag: tag });
    if (sent.id === undefined) return refused("definition.id.invalid", "definition.id", "No id.");
    if (sent.id !== key)
      return refused("definition.id.mismatch", "definition.id", HOST_MESSAGES["422 definition.id.mismatch"]!);
    if (wrong.length > 0) return refusedFor(wrong);
    if (changes === undefined) return err(400, "bad_document");
    const codes = (of: Form | undefined): string[] =>
      (of?.localization?.supportedLocales ?? []).map(({ code }) => code);
    const renamed = new Map(changes.renamed.map(({ from, to }) => [from, to]));
    const gone = codes(form).filter((code) => !codes(sent).includes(code) && !renamed.has(code));
    const named = broken === "header-removal-ignored" ? [] : changes.removed;
    const removed = [...new Set([...(broken === "dropped-language-kept" ? [] : gone), ...named])];
    const kept = Object.entries(catalogs.get(key) ?? {}).filter(([code]) => !removed.includes(code));
    catalogs.set(key, Object.fromEntries(kept.map(([code, kinds]) => [renamed.get(code) ?? code, kinds])));
    forms.set(key, sent);
    return ok(saved(key, sent, removed), {
      ...(faults.noTagOnSave === true ? {} : { ETag: tagOf(sent) }),
      ...(removed.length === 0 ? {} : { "X-Datum-Removed-Locales": removed.join(", ") })
    });
  });
}

const builderArgs = (url: string): string[] => [
  "--endpoint",
  url,
  "--capabilities",
  "builder",
  "--build-form",
  "intake",
  "--person-header",
  "Authorization=Basic person",
  "--other-person-header",
  "Authorization=Basic other"
];

describe("BLD", () => {
  it("passes every case against a host that answers as the builder example does", async () => {
    const result = await run(builderArgs(await builderHost()));
    expect(result.code, result.out).toBe(0);
    expect(result.out).toContain("== builder: 14 passed, 0 failed, 0 skipped");
  });

  it("passes BLD-01 when the host's own security refuses with a bare 401 and 403 (framework-first)", async () => {
    const result = await run(builderArgs(await builderHost({ frameworkRefusals: true })));
    expect(result.code, result.out).toBe(0);
    expect(result.out).toContain("== builder: 14 passed, 0 failed, 0 skipped");
  });

  it("fails BLD-01 when a visitor may save", async () => {
    const result = await run(builderArgs(await builderHost({ visitorMaySave: true })));
    expect(result.code, result.out).toBe(1);
    expect(result.out).toMatch(/FAIL BLD-01/);
  });

  it("fails BLD-02 when a save answers no ETag", async () => {
    const result = await run(builderArgs(await builderHost({ noTagOnSave: true })));
    expect(result.code, result.out).toBe(1);
    expect(result.out).toMatch(/FAIL BLD-02/);
  });

  it.each([
    ["form-looked-for-first", "BLD-05"],
    ["no-304", "BLD-06"],
    ["read-ignores-if-match", "BLD-06"],
    ["no-location", "BLD-07"],
    ["weak-tag-taken", "BLD-08"],
    ["no-kernel-place", "BLD-09"],
    ["any-layout-id", "BLD-09"],
    ["any-layout-id-created", "BLD-09"],
    ["layout-id-in-other-words", "BLD-09"],
    ["layout-id-of-any-character-but-a-slash", "BLD-09"],
    ["layout-id-in-any-script", "BLD-09"],
    ["layout-id-of-any-length", "BLD-09"],
    ["no-layout-id", "BLD-09"],
    ["layout-id-of-64-characters", "BLD-09"],
    ["layout-id-without-a-colon", "BLD-09"],
    ["warning-without-words", "BLD-10"],
    ["formula-warning-dropped", "BLD-10"],
    ["dropped-language-kept", "BLD-11"],
    ["header-removal-ignored", "BLD-11"],
    ["loose-changes", "BLD-12"],
    ["changes-without-limits", "BLD-12"],
    ["bare-translations", "BLD-13"],
    ["field-is-a-path", "BLD-14"],
    ["catalogue-key-repeated", "BLD-14"],
    ["catalogue-without-limits", "BLD-14"],
    ["catalogue-too-shallow", "BLD-14"]
  ] as const)("fails a host with the rule %s broken on %s", async (broken, id) => {
    const result = await run(builderArgs(await builderHost({ broken })));
    expect(result.code, result.out).toBe(1);
    expect(result.out).toContain(`FAIL ${id}`);
  });

  it("skips the whole group without --build-form (exit 2) and touches nothing", async () => {
    let touched = 0;
    const url = await start(() => {
      touched += 1;
      return { status: 200, body: "x" };
    });
    const result = await run(["--endpoint", url, "--capabilities", "builder"]);
    expect(result.code, result.out).toBe(2);
    expect(touched).toBe(0);
  });

  it("is inconclusive (exit 3) when the person may not read the build form", async () => {
    const url = await builderHost();
    const result = await run(["--endpoint", url, "--capabilities", "builder", "--build-form", "intake"]);
    expect(result.code, result.out).toBe(3);
    expect(result.out).toContain("--person-header");
  });
});

describe("BRO", () => {
  const readOnlyArgs = (url: string): string[] =>
    builderArgs(url).map((argument) => (argument === "builder" ? "builder-read-only" : argument));

  it("passes every case against a host whose repository cannot save", async () => {
    const result = await run(readOnlyArgs(await builderHost({ readOnly: true })));
    expect(result.code, result.out).toBe(0);
    expect(result.out).toContain("== builder-read-only: 4 passed, 0 failed, 0 skipped");
  });

  it.each([
    [{ readOnly: true, broken: "no-304" }, "BRO-01"],
    [{ readOnly: "writes-anyway" }, "BRO-02"],
    [{ readOnly: "stores-then-refuses" }, "BRO-02"],
    [{ readOnly: "changes-the-catalogue" }, "BRO-02"],
    [{ readOnly: "refuses-before-if-match" }, "BRO-03"],
    [{ readOnly: "refuses-after-the-shape" }, "BRO-03"],
    [{ readOnly: "refuses-translations" }, "BRO-04"]
  ] as const)("fails a host with %o on %s", async (faults, id) => {
    const result = await run(readOnlyArgs(await builderHost(faults)));
    expect(result.code, result.out).toBe(1);
    expect(result.out).toContain(`FAIL ${id}`);
  });

  it("skips the whole group without --build-form (exit 2)", async () => {
    const result = await run(["--endpoint", await builderHost(), "--capabilities", "builder-read-only"]);
    expect(result.code, result.out).toBe(2);
  });
});

interface Answer {
  status: number;
  headers?: Record<string, string>;
  body: string | Buffer;
}

interface PdfFaults {
  server500?: boolean;
  unsealed?: boolean;
  /** The host holds no signing key: no certificate, and a sign that would print is 503. */
  noKey?: boolean;
  /** The host seals its PDFs, so one with no key prints nothing. */
  seals?: boolean;
  /** What verify reports of the kit's timestamped file, wrongly. */
  timestampedReport?: Record<string, unknown>;
  /** Verify counts the kit's timestamped file whatever signature algorithm its token names. */
  takesUnknownTokenAlgorithm?: boolean;
  /** Every seal has a timestamp, and verify reports this one. */
  timestamp?: Record<string, unknown>;
  /** The layout whose own block switches the host's timestamp off. */
  untimestamped?: string;
  /** The certificate route answers HEAD as its GET. */
  certificateByHead?: boolean;
  /** Answers in place of the host's own when it returns one. */
  answer?: (route: string, type: string, text: string) => Answer | undefined;
  /** Headers a print carries in place of the host's own. */
  printHeaders?: Record<string, string>;
  /** A signed document with a signature in its list prints, its signature unchecked. */
  signedPrinted?: boolean;
  /** What the verify route says of a PDF in place of the right answer. */
  verdict?: ((pdf: Buffer) => Record<string, unknown>) | undefined;
  /** host.json publishes the bindings table of two routes (the pdf-bindings case); false: it publishes none. */
  bindings?: {
    routes: Record<string, string>;
    themeHeaders?: Record<string, string>;
    drawnIn?: Record<string, string>;
  };
}

/** The server's certificate: the common name is "Forms office, Seal". */
const SERVER_CERTIFICATE = `-----BEGIN CERTIFICATE-----
MIIBuDCCAV6gAwIBAgIUXa5LB/rzhhU/Iy5h/mKnjN1oVmcwCgYIKoZIzj0EAwIw
QTELMAkGA1UEBhMCQ0ExFTATBgNVBAoMDEZvcm1zIG9mZmljZTEbMBkGA1UEAwwS
Rm9ybXMgb2ZmaWNlLCBTZWFsMCAXDTI2MTIyNTE4MTg0NloYDzIxMjYxMjAxMTgx
ODQ2WjBBMQswCQYDVQQGEwJDQTEVMBMGA1UECgwMRm9ybXMgb2ZmaWNlMRswGQYD
VQQDDBJGb3JtcyBvZmZpY2UsIFNlYWwwWTATBgcqhkjOPQIBBggqhkjOPQMBBwNC
AATTxSr1PQK8nkN/6e9a4DyMkXDlHRSIa/FK3VmAolHhb1goTWScwsM2LKEkmRHa
KS5hgNvqM03DXGOrQf7UU/xoozIwMDAdBgNVHQ4EFgQU7rqD3seuK2fHpc6XeaKJ
h5vUwyEwDwYDVR0TAQH/BAUwAwEB/zAKBggqhkjOPQQDAgNIADBFAiATRuP2Gs+r
ez+upss14zEReIsEC0Q1qH6MuMZ3OjkFUwIhAISDs0vSLBc8gjJ8k0v8l1DCZXIK
p5OLEdNp37eLQkFg
-----END CERTIFICATE-----
`;
const SERVER_NAME = "Forms%20office%2C%20Seal";
const TEST_NAME = "Datum%20test%20seal%20-%20not%20valid";

/** What a host prints: what the file says of itself, and the trailer an update is appended after. */
const pdfSaying = (words: string): Buffer =>
  Buffer.from(
    `%PDF-1.7\n%\x81\x81\x81\x81\n${words}\ntrailer\n<< /Size 1 /Root 1 0 R /Info 2 0 R >>\nstartxref\n9\n%%EOF\n`,
    "latin1"
  );

const PDF = pdfSaying("/Lang (en) /MarkInfo");

/** What the sign route answers: another file, whose signature is the server's own. */
const SIGNED = pdfSaying("% signed");

/** What a host reports of the one signature over {@link PDF}: whole, changed, or followed by an update. */
function verdictOf(pdf: Buffer): Record<string, unknown> {
  const signed = pdf.subarray(0, PDF.length).equals(PDF);
  const whole = signed && pdf.length === PDF.length;
  const update = signed && pdf.subarray(PDF.length).includes("/Prev");
  return {
    field: "Signature1",
    subFilter: "ETSI.CAdES.detached",
    byteRange: [0, 10, 20, 30],
    value: "valid",
    valueDetail: null,
    digestMatches: signed,
    certificateMatches: signed,
    coversDocument: whole,
    intact: whole,
    signer: null,
    signerSource: null,
    trust: whole ? "self_signed" : "unknown",
    signedDocumentId: null,
    reason: null,
    location: null,
    name: null,
    signingTime: "2026-12-25T10:00:00Z",
    details: "signed",
    changedAfter: {},
    trustedAt: null,
    certification: "noChanges",
    timestamp: null,
    laterRevisions: whole
      ? null
      : {
          revisions: update ? 1 : 0,
          changes: update ? [{ ref: "trailer", kind: "info", detail: "/Info" }] : [],
          permitted: update ? false : null,
          reliedOnSignatures: []
        },
    laterSignaturesHold: true,
    certificationState: whole ? "kept" : "broken",
    commitment: null
  };
}

/** What the kit's signed files say of themselves, each signed by the one throwaway key. */
const KIT_FILE = {
  byteRange: [0, 498, 3800, 195],
  signer: {
    subject: "CN=Datum kit signer",
    issuer: "CN=Datum kit signer",
    commonName: "Datum kit signer",
    serial: "74D4B82A21700CEC48C9E0493A232AF44349A667",
    notBefore: 1798263655,
    notAfter: 2489463655,
    fingerprint: "6d0bf02614171926992ec1df2b164cc0f360ffe93ba9c5e98130f78722bbdc69"
  },
  signerSource: "signature",
  signingTime: null,
  certification: null,
  certificationState: null
};

/** What the kit's detailed file says of itself. */
const DETAILED_FILE = {
  field: "Office",
  byteRange: [0, 594, 3796, 796],
  signer: {
    subject: "CN=Datum kit office, O=Datum, C=CA",
    issuer: "CN=Datum kit office, O=Datum, C=CA",
    commonName: "Datum kit office",
    serial: "0A2B4C6D8E0F1122334455667788990011223344",
    notBefore: 1798243200,
    notAfter: 2492553600,
    fingerprint: "30e7969db37ca3838822c3429612eed6c2e3eb84bfe20004677cc4328efaf81b"
  },
  signedDocumentId: "00112233445566778899aabbccddeeff",
  reason: "Order approved",
  location: "Montr\u00e9al",
  name: "Ada Lovelace",
  signingTime: "2026-12-26T10:00:00Z",
  certification: "formFilling",
  commitment: { type: "approval", statement: "I approve this order." }
};
const ORDER = {
  name: "order.xml",
  sha256: "cNTksbjGwUacNh/aKhCAqYeq+dmjKXDNbcwUJ8Nungk=",
  size: 41,
  relationship: "Data"
};

/** What a host reports of the kit's file under another signature algorithm: ecdsa-with-SHA256, or a key type's own. */
const OTHER_ALGORITHMS: Record<string, Record<string, unknown>> = {
  "300d06082a8648ce3d040302040100": { value: "invalid" },
  "300d06072a8648ce3d020104020000": { value: "unchecked", valueDetail: "The signature algorithm is not checked here." }
};

/** What the kit adds after a signed file to change no object of it. */
const COMMENT = "\n% added after the signature\n";

/** The kit's timestamped file with names that are no text, its signer's alone no UTF-32, and what a host reports. */
const UNNAMED_PDF = SIGNED_TIMESTAMPED_PDF.replace(/6d(?=206b6974)/g, "ed");
const NO_UTF32_PDF = SIGNED_TIMESTAMPED_PDF.replaceAll(
  "0c10446174756d206b6974206f6666696365",
  "1c100000d83d0000de000000006100000062"
);
const UNNAMED_FILE = {
  value: "unchecked",
  valueDetail: "The signature carries no signer certificate.",
  digestMatches: true,
  certificateMatches: false,
  signer: null,
  signerSource: null,
  intact: false,
  trust: "unknown",
  timestamp: { verified: false, trust: "invalid" }
};

/** What a host reports of a signed file of the kit, whole or with an update after it, or undefined for another file. */
function verdictOfKitFile(text: string): Record<string, unknown> | undefined {
  const updateOf = (whole: boolean) => ({
    coversDocument: whole,
    intact: whole,
    trust: whole ? "self_signed" : "unknown",
    laterRevisions: whole ? null : { revisions: 1, changes: [], permitted: null, reliedOnSignatures: [] }
  });
  if (text === `${SIGNED_DETAILS_PDF}${COMMENT}`) {
    const allowed = { coversDocument: false, certificationState: "allowed" };
    return { ...verdictOf(PDF), ...KIT_FILE, ...DETAILED_FILE, trust: "self_signed", ...allowed };
  }
  if (text.startsWith(SIGNED_NO_CHANGES_PDF)) {
    const broken = { certification: "noChanges", certificationState: "broken" };
    return { ...verdictOf(PDF), ...KIT_FILE, ...updateOf(false), ...broken };
  }
  if (text.startsWith(SIGNED_DETAILS_PDF)) {
    const whole = text === SIGNED_DETAILS_PDF;
    const changes = whole ? {} : { changedAfter: { reason: "Order refused", location: null } };
    const certificationState = whole ? "kept" : "broken";
    return { ...verdictOf(PDF), ...KIT_FILE, ...DETAILED_FILE, ...updateOf(whole), ...changes, certificationState };
  }
  if (text === UNNAMED_PDF || text === NO_UTF32_PDF) return { ...verdictOf(PDF), ...KIT_FILE, ...UNNAMED_FILE };
  const file = SIGNED_PDFS.find((signed) => text.startsWith(signed.text));
  if (file !== undefined) return { ...verdictOf(PDF), ...KIT_FILE, ...updateOf(file.text === text) };
  const [, other] = Object.entries(OTHER_ALGORITHMS).find(([hex]) => text.includes(hex)) ?? [];
  return other && { ...verdictOf(PDF), ...KIT_FILE, intact: false, trust: "unknown", ...other };
}

/** What a host reports of the kit's detailed file signed again by a second signature, or undefined for another file. */
function verdictsOfFileSignedTwice(text: string): Record<string, unknown>[] | undefined {
  if (!text.startsWith(SIGNED_DETAILS_PDF) || !text.includes("(Clerk)")) return undefined;
  const holds = text === SIGNED_DETAILS_PDF + SIGNED_DETAILS_COUNTERSIGNATURE;
  const judged = { intact: holds, trust: holds ? "self_signed" : "unknown" };
  const clerk = { ...verdictOf(PDF), ...KIT_FILE, field: "Clerk", byteRange: [0, 1, 2, 3], ...judged };
  return [
    {
      ...clerk,
      ...DETAILED_FILE,
      ...judged,
      coversDocument: false,
      laterRevisions: {
        revisions: 1,
        changes: [],
        permitted: true,
        reliedOnSignatures: [{ field: "Clerk", byteRange: clerk.byteRange }]
      },
      laterSignaturesHold: holds,
      certificationState: holds ? "allowed" : "broken"
    },
    { ...clerk, value: holds ? "valid" : "invalid" }
  ];
}

/** What a host reports of a print whose layout the answers chose ({@link judgePrint}), or undefined for another file. */
function verdictOfChosenPrint(text: string): Record<string, unknown> | undefined {
  const [, layout, route] = /% chosen (\S+) (\S+)/.exec(text) ?? [];
  if (layout === undefined) return undefined;
  const { reason, location, commitment } = OWN_SIGNATURE;
  const own = layout === "signature-own" || layout === "signature-root" ? { reason, location, commitment } : {};
  const sealed = route === "/api/pdf" ? { reason: "Test PDF, not a submission" } : { trust: "site" };
  return { ...verdictOf(PDF), ...own, ...sealed };
}

/** What a host reports of the timestamp of a signature that has one. */
const TIMESTAMP = {
  time: "2026-12-25T10:00:00Z",
  tsa: null,
  coversSignature: true,
  verified: true,
  trust: "site",
  site: true,
  signer: { subject: "CN=Clock", commonName: "Clock", fingerprint: "ab".repeat(32) },
  signerSource: "token",
  problem: null
};

/** What a host reports of the kit's timestamped file, or of one that differs from it, or undefined for another file. */
function reportOnTimestamped(
  pdf: Buffer,
  fault: Record<string, unknown> | undefined,
  takesUnknownAlgorithm = false
): Record<string, unknown> | undefined {
  const text = pdf.toString("latin1");
  if (text.slice(0, 1000) !== SIGNED_TIMESTAMPED_PDF.slice(0, 1000)) return undefined;
  const holds =
    (takesUnknownAlgorithm ? text.replace("2a8648ce3d04037f", "2a8648ce3d040302") : text) === SIGNED_TIMESTAMPED_PDF;
  const token = { ...TIMESTAMP, site: false, trust: "unknown" };
  const bad = { ...token, verified: false, trust: "invalid", signer: null, problem: "signature" };
  const verdict = { ...verdictOf(PDF), ...KIT_FILE, field: "Signature1", timestamp: holds ? token : bad };
  const warnings = holds ? [] : ["The timestamp of the signature Signature1 is not counted: it does not verify."];
  return { ...reportOf(pdf, [verdict]), warnings, ...fault };
}

/** The report's own members around these signatures. */
const reportOf = (pdf: Buffer, signatures: unknown[], detailed = false): Record<string, unknown> => ({
  sha256: createHash("sha256").update(pdf).digest("hex"),
  bytes: pdf.length,
  signatures,
  documentId: detailed ? DETAILED_FILE.signedDocumentId : "0123456789abcdef0123456789abcdef",
  documentIdSource: signatures.some((signature) => (signature as { intact?: unknown }).intact === true)
    ? "signed"
    : "current",
  warnings: [],
  attachments: detailed ? [ORDER] : [],
  trustPolicy: { name: "none", revocationChecking: false, validationTime: null }
});

const isObject = (value: unknown): value is Record<string, unknown> =>
  value !== null && typeof value === "object" && !Array.isArray(value);
const oneOf =
  (...allowed: unknown[]) =>
  (value: unknown): boolean =>
    allowed.includes(value);

/** What each member of a print's body may hold (null counts as left out), and each member of its options. */
const MEMBERS: Record<string, (value: unknown) => boolean> = {
  document: isObject,
  layoutId: (value) => typeof value === "string" && /^.{1,128}$/u.test(value),
  locale: (value) => typeof value === "string" && /^[A-Za-z0-9-]{1,32}$/.test(value),
  options: (value) => isObject(value) && Object.entries(value).every(([name, option]) => OPTIONS[name]?.(option))
};
const OPTIONS: Record<string, (value: unknown) => boolean> = {
  fonts: oneOf("default", "standard", "all"),
  compact: oneOf(true, false),
  tagged: oneOf(true, false),
  pdfa: oneOf(false, "2b")
};

/** The layouts of the kit's layouts form and what printing or filling each answers. */
const LAYOUTS: Record<string, string | undefined> = {
  summary: "generated",
  paper: "template",
  broken: "unusable",
  unmapped: "unusable",
  signature: "generated",
  "signature-required": "generated",
  "signature-own": "generated",
  "signature-loose": "generated",
  "signature-root": "generated"
};

/** The layout each of the kit's layouts forms prints for a name, and the one it prints for any other. */
const CHOSEN_BY: Record<string, Record<string, string> | undefined> = {
  [LAYOUTS_FORM]: { "Ada Lovelace": "summary" },
  [CHOSEN_LAYOUTS_FORM]: {
    "Grace Hopper": "signature-required",
    "Alan Turing": "signature-own",
    "Katherine Johnson": "signature-loose",
    "Dorothy Vaughan": "signature-root"
  }
};
const DEFAULT_LAYOUTS: Record<string, string | undefined> = {
  [LAYOUTS_FORM]: "signature-required",
  [CHOSEN_LAYOUTS_FORM]: "summary"
};

/** What a route adds to the name of the file it prints. */
const SUFFIXES: Record<string, string> = { "/api/pdf/fill": "-filled", "/api/pdf/sign": "-signed" };

/** The PDF of a body the host prints: the answer in a fill, else what its locale and options make the file say. */
function printed(route: string, body: Record<string, unknown>): Buffer {
  if (route === "/api/pdf/sign") return SIGNED;
  if (route === "/api/pdf/fill") return pdfSaying("BT (Ada Lovelace) Tj ET");
  const options = (body["options"] ?? {}) as { tagged?: boolean; pdfa?: string | false };
  const words = [`/Lang (${String(body["locale"] ?? "en")})`];
  if (options.tagged !== false) words.push("/MarkInfo");
  if (typeof options.pdfa === "string") {
    words.push(`<pdfaid:part>${options.pdfa.slice(0, 1)}</pdfaid:part>`);
    words.push(`<pdfaid:conformance>${options.pdfa.slice(1).toUpperCase()}</pdfaid:conformance>`);
  }
  return pdfSaying(words.join(" "));
}

/** The refusal of a print's body, in the order the hosts judge it, or the layout to print. */
function judgePrint(
  route: string,
  text: string,
  signedPrinted = false
): Answer | { layout: string; form: string; pdf: Buffer } {
  if (text.length > 1024 * 1024) return err(413, "bad_document");
  let body: unknown;
  try {
    body = JSON.parse(text);
  } catch {
    return err(400, "bad_document");
  }
  if (text.split('"layoutId":').length > 2) return err(400, "bad_document");
  const given = isObject(body) ? Object.entries(body).filter(([, value]) => value !== null) : [];
  const document = isObject(body) ? body["document"] : undefined;
  const read = given.every(([name, value]) => MEMBERS[name]?.(value) === true) && isObject(document);
  const layoutId = given.find(([name]) => name === "layoutId")?.[1] as string | undefined;
  if (!read || "a" in document || (route === "/api/pdf/fill" && layoutId === undefined))
    return err(400, "bad_document");
  const wrapper = isObject(document["payload"]);
  const listed = Array.isArray(document["signatures"]) && document["signatures"].length > 0;
  const sent = (wrapper ? document["payload"] : document) as unknown as {
    versionContext: { form: { id: string; version: string } };
    submission: { values: { name?: string } };
  };
  const { id, version } = sent.versionContext.form;
  if (!["datum-security-suite", "datum-security-suite-b", LAYOUTS_FORM, CHOSEN_LAYOUTS_FORM].includes(id))
    return err(404, "form.notFound");
  if (version !== "1") return err(409, "form.outdated");
  if ((wrapper || listed) && !(signedPrinted && wrapper && listed)) return err(503, "signing.not_set_up");
  if ((sent.submission.values.name ?? "") === "") return err(422, "required");
  const layouts = id === LAYOUTS_FORM || id === CHOSEN_LAYOUTS_FORM;
  const chosen = CHOSEN_BY[id]?.[sent.submission.values.name ?? ""] ?? DEFAULT_LAYOUTS[id] ?? "default";
  const layout = layoutId ?? (layouts ? chosen : "default");
  const kind = layouts ? LAYOUTS[layout] : undefined;
  if (kind === undefined && layoutId !== undefined && layoutId !== "default") return err(404, "layout.notFound");
  if (route === "/api/pdf/fill" && kind === "generated") return err(400, "layout.notTemplate");
  if (kind === "unusable") return err(422, "template");
  const pdf = id === CHOSEN_LAYOUTS_FORM ? pdfSaying(`% chosen ${layout} ${route}`) : undefined;
  return { layout, form: id, pdf: pdf ?? printed(route, Object.fromEntries(given)) };
}

/** A PDF whose one content stream (Flate, as the PDF program writes it) draws its text in this fill colour. */
function pdfFilling(fill: string): Buffer {
  const content = deflateSync(Buffer.from(`BT /F1 12 Tf ${fill} rg 72 720 Td (x) Tj ET`, "latin1"));
  return Buffer.concat([
    Buffer.from(`%PDF-1.7\n4 0 obj\n<< /Length ${content.length} /Filter /FlateDecode >>\nstream\n`, "latin1"),
    content,
    Buffer.from("\nendstream\nendobj\n%%EOF\n", "latin1")
  ]);
}

/** The fill colour each PDF theme draws text in: datum-pdf's #111111 and the kit's #123456, as the PDF program writes them. */
const TEXT_FILL: Record<string, string> = {
  "datum-pdf": "0.0667 0.0667 0.0667",
  "datum-host-check-pdf": "0.0706 0.2039 0.3373"
};

async function pdfHost(faults: PdfFaults = {}): Promise<string> {
  const fixture = {
    id: "datum-security-suite",
    version: "1",
    root: { id: "root", type: "form", configuration: { securitySuiteFixture: "1" }, children: { content: [] } }
  };
  return start((method, url, headers, body) => {
    const type = String(headers["content-type"] ?? "").split(";")[0];
    if (method === "GET" && url === "/") return { status: 200, body: "hello" };
    if (method === "GET" && url === "/api/forms/datum-security-suite/definition") return ok(fixture);
    if (method === "GET" && url === "/datum/assets/host.json" && faults.bindings !== undefined) {
      return ok({
        buildId: "b1",
        assetsBase: "/datum/assets/b1",
        apiBase: "/api",
        bindings: {
          default: "datum",
          routes: faults.bindings.routes,
          catalog: [
            { id: "datum", label: "Datum", pdfTheme: "datum-pdf" },
            { id: "host-check-binding", label: "Host check", pdfTheme: "datum-host-check-pdf" },
            { id: "ledger", label: "Ledger", pdfTheme: "ledger" }
          ]
        }
      });
    }
    const replaced = faults.answer?.(url, type ?? "", body.toString("latin1"));
    if (replaced !== undefined) return replaced;
    if (method === "HEAD" && url === "/api/server/certificate" && faults.certificateByHead !== true)
      return { status: 405, headers: { Allow: "GET" }, body: "" };
    if ((method === "GET" || method === "HEAD") && url === "/api/server/certificate") {
      if (faults.noKey === true) return err(404, "certificate.notFound");
      return {
        status: 200,
        headers: {
          "Content-Type": "application/x-pem-file",
          "Content-Disposition": 'attachment; filename="server-certificate.pem"',
          "Cache-Control": "no-cache"
        },
        body: SERVER_CERTIFICATE
      };
    }
    if (method !== "POST") return err(404, "form.notFound");
    if (url === "/api/pdf" || url === "/api/pdf/sign" || url === "/api/pdf/fill") {
      if (type !== "application/json") return err(415, "unsupported_media_type");
      const print = judgePrint(url, body.toString("utf8"), faults.signedPrinted);
      if ("status" in print) return print;
      if (faults.server500) return err(500, "internal");
      const { form, layout } = print;
      const demanded = url === "/api/pdf/sign" || layout === "signature-required" || faults.seals === true;
      if (demanded && faults.noKey === true) return err(503, "server.unavailable");
      const sealed = faults.noKey !== true && (url === "/api/pdf/sign" || faults.unsealed !== true);
      const named = faults.bindings?.themeHeaders?.[form];
      const drawnIn = faults.bindings?.drawnIn?.[form] ?? named;
      const fill = drawnIn !== undefined ? TEXT_FILL[drawnIn] : undefined;
      return {
        status: 200,
        headers: {
          "Content-Type": "application/pdf",
          "Cache-Control": "no-store",
          "Content-Disposition": `attachment; filename="${form}-${layout}${SUFFIXES[url] ?? ""}.pdf"`,
          "X-Page-Count": "1",
          "X-Datum-Layout": layout,
          ...(named !== undefined ? { "X-Datum-Pdf-Theme": named } : {}),
          ...(sealed
            ? {
                "X-Signed-By": url === "/api/pdf/sign" ? SERVER_NAME : TEST_NAME,
                "X-Signature-Field": "Signature1",
                ...(faults.timestamp !== undefined && faults.untimestamped !== layout
                  ? { "X-Timestamped": "true" }
                  : {
                      "X-Timestamped": "false",
                      "X-Datum-Seal-Note": url === "/api/pdf/sign" ? "timestamp.notSetUp" : "timestamp.testSeal"
                    })
              }
            : {}),
          ...(!sealed && layout === "signature" ? { "X-Datum-Seal-Note": "seal.missing" } : {}),
          ...faults.printHeaders
        },
        body: fill !== undefined ? pdfFilling(fill) : print.pdf
      };
    }
    if (url === "/api/pdf/verify") {
      if (type !== "application/pdf") return err(415, "unsupported_media_type");
      if (body.length > 20 * 1024 * 1024) return err(413, "bad_document");
      const text = body.toString("latin1");
      if (!text.startsWith("%PDF-")) return err(400, "pdf.notAPdf");
      if (!text.includes("%%EOF")) return err(400, "pdf.unreadable");
      const timestamped = reportOnTimestamped(body, faults.timestampedReport, faults.takesUnknownTokenAlgorithm);
      if (timestamped !== undefined) return ok(timestamped, { "Cache-Control": "no-store" });
      const twice = verdictsOfFileSignedTwice(text)?.map((verdict) => ({ ...verdict, ...faults.verdict?.(body) }));
      if (twice !== undefined) return ok(reportOf(body, twice, true), { "Cache-Control": "no-store" });
      const kitFile = verdictOfKitFile(text) ?? verdictOfChosenPrint(text);
      const site = kitFile ?? (body.equals(SIGNED) ? { ...verdictOf(PDF), trust: "site" } : verdictOf(body));
      const signatures =
        (faults.unsealed === true || faults.noKey === true) && kitFile === undefined
          ? []
          : [{ ...site, timestamp: faults.timestamp ?? site.timestamp, ...faults.verdict?.(body) }];
      return ok(reportOf(body, signatures, text.startsWith(SIGNED_DETAILS_PDF)), { "Cache-Control": "no-store" });
    }
    return err(404, "form.notFound");
  });
}

describe("PDF", () => {
  it("passes fifteen with --pdf-signing and --pdf-layouts, and skips the per-route and the no-key cases", async () => {
    const url = await pdfHost();
    const result = await run(["--endpoint", url, "--capabilities", "pdf", "--pdf-signing", "--pdf-layouts"]);
    expect(result.code, result.out).toBe(0);
    expect(result.out).toContain("== pdf: 16 passed, 0 failed, 3 skipped");
    expect(result.out).toMatch(/SKIP PDF-06/);
    expect(result.out).toMatch(/SKIP PDF-12[\s\S]*holds a signing key/);
  });

  it("passes PDF-12 on a host with no key, and skips it when a key is there that was not declared", async () => {
    const noKey = await run(["--endpoint", await pdfHost({ noKey: true }), "--capabilities", "pdf"]);
    expect(noKey.code, noKey.out).toBe(0);
    expect(noKey.out).toContain("PASS PDF-12");
    expect(noKey.out).toMatch(/SKIP PDF-16[\s\S]*--pdf-layouts/);
    const undeclared = await run(["--endpoint", await pdfHost(), "--capabilities", "pdf"]);
    expect(undeclared.out).toMatch(/SKIP PDF-12[\s\S]*--pdf-signing was not given/);
  });

  const print = (status: number, headers: Record<string, string>): Answer => ({
    status,
    headers: { "Content-Type": "application/pdf", "Cache-Control": "no-store", "X-Page-Count": "1", ...headers },
    body: PDF
  });
  const on = (route: string, part: string, answer: Answer) => (at: string, _type: string, text: string) =>
    at === route && text.includes(Buffer.from(part, "utf8").toString("latin1")) ? answer : undefined;

  it.each([
    [
      "a printed PDF that may be stored",
      "PDF-01",
      on("/api/pdf", "", print(200, { "Cache-Control": "private" })),
      /no-store/
    ],
    ["an empty X-Datum-Layout", "PDF-01", on("/api/pdf", "", print(200, { "X-Datum-Layout": "" })), /X-Datum-Layout/],
    [
      "a verify report without its digest",
      "PDF-01",
      on("/api/pdf/verify", "", ok({ signatures: [] }, { "Cache-Control": "no-store" })),
      /sha256/
    ],
    [
      "refused answers that are filled",
      "PDF-02",
      on("/api/pdf/fill", "", err(404, "layout.notFound")),
      /fill: expected HTTP 422/
    ],
    [
      "sign with a test certificate",
      "PDF-03",
      on("/api/pdf/sign", "", print(200, { "X-Signed-By": TEST_NAME })),
      /X-Signed-By, the server's certificate/
    ],
    [
      "another version of the form answered 422",
      "PDF-04",
      on("/api/pdf", '"version":"0"', err(422, "form.outdated")),
      /expected HTTP 409/
    ],
    [
      "an unreadable PDF called no PDF",
      "PDF-04",
      on("/api/pdf/verify", "hello", err(400, "pdf.notAPdf")),
      /pdf\.unreadable/
    ],
    [
      "a distinguished name in X-Signed-By",
      "PDF-05",
      on("/api/pdf", "", print(200, { "X-Signed-By": "CN=Datum test seal" })),
      /percent-encoded/
    ],
    [
      "a caller's own template taken",
      "PDF-08",
      on("/api/pdf", '"template"', print(200, {})),
      /template.*expected HTTP 400/
    ],
    [
      "a shape refused with another code",
      "PDF-08",
      on("/api/pdf", '"layoutId":5', err(400, "bad_request")),
      /expected code bad_document/
    ],
    [
      "a template of the caller's filled",
      "PDF-08",
      on("/api/pdf/fill", '"template"', print(200, {})),
      /fill with a template: expected HTTP 400/
    ],
    [
      "another member in a sign",
      "PDF-08",
      on("/api/pdf/sign", '"datum-tck"', print(200, {})),
      /sign with another member: expected HTTP 400/
    ],
    ["a font pack in capitals", "PDF-08", on("/api/pdf", '"ALL"', print(200, {})), /ALL.*expected HTTP 400/],
    [
      "a layoutId measured in UTF-16 units",
      "PDF-08",
      on("/api/pdf", "\u{1F600}", err(400, "bad_document")),
      /128 characters: expected HTTP 404/
    ],
    [
      "a member given twice",
      "PDF-09",
      on("/api/pdf", '"layoutId":"default","layoutId"', print(200, {})),
      /given twice: expected HTTP 400/
    ],
    [
      "a locale that is dropped",
      "PDF-10",
      on("/api/pdf", '"tagged":true,"pdfa"', print(200, { "X-Datum-Layout": "default" })),
      /lacks.*Lang/
    ],
    [
      "a tagged option that is dropped",
      "PDF-10",
      on("/api/pdf", '"tagged":false', print(200, { "X-Datum-Layout": "default" })),
      /has.*MarkInfo/
    ],
    ["a PDF/A level refused", "PDF-10", on("/api/pdf", '"2b"', err(400, "bad_document")), /2b.*expected HTTP 200/],
    [
      "a template returned empty",
      "PDF-11",
      on("/api/pdf/fill", '"paper"', print(200, { "X-Datum-Layout": "paper" })),
      /does not show the answer/
    ],
    [
      "a refusal that repeats the body",
      "PDF-09",
      on("/api/pdf", "datum-tck-not-json", {
        ...err(400, "x"),
        body: JSON.stringify({ errors: [{ field: "datum-tck-not-json", ...errorEntry(400, "bad_document") }] })
      }),
      /contains "datum-tck-not-json"/
    ],
    [
      "the default layout refused",
      "PDF-10",
      on("/api/pdf", '"default"', err(404, "layout.notFound")),
      /expected HTTP 200/
    ],
    [
      "a template that cannot be read answered 404",
      "PDF-11",
      on("/api/pdf/fill", '"broken"', err(404, "layout.notFound")),
      /expected HTTP 422/
    ],
    [
      "a default print in place of a template that cannot be used",
      "PDF-11",
      on("/api/pdf/fill", '"unmapped"', print(200, { "X-Datum-Layout": "default" })),
      /cannot be used to \/pdf\/fill: expected HTTP 422/
    ],
    [
      "a print of another layout in place of the unusable one that was named",
      "PDF-11",
      on("/api/pdf", '"unmapped"', print(200, { "X-Datum-Layout": "default" })),
      /cannot be used to \/pdf: expected HTTP 422/
    ],
    [
      "a signed file of another layout in place of a template that cannot be read",
      "PDF-11",
      on("/api/pdf/sign", '"broken"', print(200, { "X-Datum-Layout": "default" })),
      /cannot be read to \/pdf\/sign: expected HTTP 422/
    ],
    [
      "a certificate with no file name",
      "PDF-14",
      on("/api/server/certificate", "", {
        status: 200,
        headers: { "Content-Type": "application/x-pem-file" },
        body: SERVER_CERTIFICATE
      }),
      /Content-Disposition/
    ]
  ] as const)("fails %s on %s", async (_what, id, answer, message) => {
    const url = await pdfHost({ answer });
    const switches = ["--pdf-signing", "--pdf-layouts", "--only", id];
    const result = await run(["--endpoint", url, "--capabilities", "pdf", ...switches]);
    expect(result.code, result.out).toBe(1);
    expect(result.out).toContain(`FAIL ${id}`);
    expect(result.out).toMatch(message);
  });

  it.each([
    ["calls a signature intact whatever follows it", "PDF-18", { intact: true }, /intact of the signature/],
    ["counts a signature that rests on an invalid one", "PDF-18", { trust: "self_signed" }, /trust of the signature/],
    ["drops the layout's own commitment", "PDF-17", { commitment: null }, /commitment/],
    ["gives a test seal the layout's reason", "PDF-17", { reason: "Order filed" }, /reason of signature-required/]
  ])("fails a host that %s on %s", async (_what, id, wrong, message) => {
    const url = await pdfHost({ verdict: () => wrong });
    const switches = ["--pdf-signing", "--pdf-layouts", "--only", id];
    const result = await run(["--endpoint", url, "--capabilities", "pdf", ...switches]);
    expect(result.code, result.out).toBe(1);
    expect(result.out).toMatch(message);
  });

  const says = (text: string) => (pdf: Buffer) => pdf.includes(text);
  it.each([
    [
      "lets a layout loosen its lock",
      "PDF-17",
      says("% chosen signature-own"),
      { certification: "formFilling" },
      /certification of signature-own to \/pdf, chosen by the answer/
    ],
    [
      "lets a layout switch its certification off",
      "PDF-17",
      says("% chosen signature-loose /api/pdf/sign"),
      { certification: null },
      /certification of signature-loose to \/pdf\/sign/
    ],
    [
      "does not read a layout's block from its root",
      "PDF-17",
      says("% chosen signature-root"),
      { location: null, commitment: null },
      /location of the signature/
    ],
    [
      "leaves out the lock a layout asks for on its root",
      "PDF-17",
      says("% chosen signature-root"),
      { certification: "formFilling" },
      /certification of signature-root to \/pdf, chosen by the answer/
    ],
    [
      "gives a state to a signature that certifies nothing",
      "PDF-05",
      () => true,
      { certification: null },
      /certificationState of the signature/
    ],
    [
      "calls a signature intact that certifies nothing and is followed by a comment",
      "PDF-07",
      (pdf: Buffer) => pdf.length > PDF.length && !pdf.includes("/Prev"),
      { certification: null, certificationState: null, intact: true },
      /intact of the signature/
    ],
    [
      "calls a signature intact whose certification a comment broke",
      "PDF-07",
      (pdf: Buffer) => pdf.length > PDF.length && !pdf.includes("/Prev"),
      { intact: true },
      /intact of the signature/
    ],
    [
      "calls a signature intact that permits no change and is followed by a comment",
      "PDF-18",
      says(SIGNED_NO_CHANGES_PDF),
      { intact: true },
      /intact of the signature/
    ],
    [
      "breaks a certification over a comment that changes nothing it forbids",
      "PDF-18",
      (pdf: Buffer) => pdf.toString("latin1") === SIGNED_DETAILS_PDF + COMMENT,
      { certificationState: "broken" },
      /certificationState of the signature/
    ]
  ] as const)("fails a host that %s on %s", async (_what, id, of, wrong, message) => {
    const url = await pdfHost({ verdict: (pdf) => (of(pdf) ? wrong : {}) });
    const switches = ["--pdf-signing", "--pdf-layouts", "--only", id];
    const result = await run(["--endpoint", url, "--capabilities", "pdf", ...switches]);
    expect(result.code, result.out).toBe(1);
    expect(result.out).toMatch(message);
  });

  it("PDF-05 and PDF-07 pass a host whose seal certifies nothing", async () => {
    const url = await pdfHost({
      verdict: (pdf) => {
        const none = { certification: null, certificationState: null };
        if (!pdf.includes("/Prev")) return none;
        const { laterRevisions } = verdictOf(pdf);
        return { ...none, laterRevisions: { ...(laterRevisions as object), permitted: null } };
      }
    });
    const switches = ["--pdf-signing", "--only", "PDF-05,PDF-07"];
    const result = await run(["--endpoint", url, "--capabilities", "pdf", ...switches]);
    expect(result.code, result.out).toBe(0);
  });

  it("PDF-17 fails a host whose layout switches the timestamp off", async () => {
    const only17 = async (faults: PdfFaults) => {
      const url = await pdfHost({
        timestamp: TIMESTAMP,
        printHeaders: { "X-Datum-Seal-Note": "timestamp.testSeal" },
        ...faults
      });
      return run(["--endpoint", url, "--capabilities", "pdf", "--pdf-signing", "--pdf-layouts", "--only", "PDF-17"]);
    };
    const kept = await only17({});
    expect(kept.code, kept.out).toBe(0);
    const dropped = await only17({ untimestamped: "signature-loose" });
    expect(dropped.code, dropped.out).toBe(1);
    expect(dropped.out).toMatch(/X-Timestamped of signature-loose/);
  });

  it.each([
    ["does not warn of a timestamp it does not count", { warnings: [] }, /do not name the signature whose timestamp/],
    ["warns of a timestamp that holds", { warnings: ["Signature1"] }, /name a signature whose timestamp holds/]
  ])("fails PDF-19 on a host that %s", async (_what, timestampedReport, message) => {
    const url = await pdfHost({ timestampedReport });
    const result = await run(["--endpoint", url, "--capabilities", "pdf", "--only", "PDF-19"]);
    expect(result.code, result.out).toBe(1);
    expect(result.out).toMatch(message);
  });

  it("fails PDF-19 on a host that counts a timestamp of an unknown signature algorithm", async () => {
    const url = await pdfHost({ takesUnknownTokenAlgorithm: true });
    const result = await run(["--endpoint", url, "--capabilities", "pdf", "--only", "PDF-19"]);
    expect(result.code, result.out).toBe(1);
    expect(result.out).toMatch(/verified of the timestamp/);
  });

  it("fails PDF-17 on a host that refuses a layout the answer chose because it requires a signature", async () => {
    const url = await pdfHost({ answer: on("/api/pdf", "Grace Hopper", err(500, "signature")) });
    const switches = ["--pdf-signing", "--pdf-layouts", "--only", "PDF-17"];
    const result = await run(["--endpoint", url, "--capabilities", "pdf", ...switches]);
    expect(result.code, result.out).toBe(1);
    expect(result.out).toMatch(/POST \/api\/pdf -> 500/);
  });

  it.each(SIGNED_PDFS.map(({ digest }) => digest))(
    "fails PDF-13 when an RSA signature over %s is not checked",
    async (digest) => {
      const file = SIGNED_PDFS.find((signed) => signed.digest === digest)?.text;
      const url = await pdfHost({
        verdict: (pdf) => (pdf.toString("latin1") === file ? { value: "unchecked", intact: false } : {})
      });
      const result = await run(["--endpoint", url, "--capabilities", "pdf", "--only", "PDF-13"]);
      expect(result.code, result.out).toBe(1);
      expect(result.out).toContain(`an RSA signature over ${digest} is not valid`);
    }
  );

  it.each([
    ["does not check an algorithm the key is not for", 0, { value: "unchecked", valueDetail: "No." }, /value of/],
    ["calls a key type's identifier a wrong algorithm", 1, { value: "invalid", valueDetail: null }, /value of/],
    ["does not say why a value is unchecked", 1, { valueDetail: null }, /valueDetail does not say why/]
  ])("PDF-13 fails a host that %s", async (_what, which, wrong, message) => {
    const algorithm = Object.keys(OTHER_ALGORITHMS)[which] ?? "";
    const url = await pdfHost({ verdict: (pdf) => (pdf.toString("latin1").includes(algorithm) ? wrong : {}) });
    const result = await run(["--endpoint", url, "--capabilities", "pdf", "--only", "PDF-13"]);
    expect(result.code, result.out).toBe(1);
    expect(result.out).toMatch(message);
  });

  it.each([
    ["has no name", { "Content-Disposition": "attachment" }, /Content-Disposition/],
    ["says a timestamp is there that is not", { "X-Timestamped": "true" }, /X-Timestamped/],
    ["gives a sentence for a reason", { "X-Datum-Seal-Note": "no%20clock" }, /does not say why.*no clock/],
    ["calls the seal it has missing", { "X-Datum-Seal-Note": "seal.missing" }, /does not say why/]
  ])("fails PDF-14 when a print %s", async (_what, printHeaders, message) => {
    const url = await pdfHost({ printHeaders });
    const result = await run(["--endpoint", url, "--capabilities", "pdf", "--only", "PDF-14"]);
    expect(result.code, result.out).toBe(1);
    expect(result.out).toMatch(message);
  });

  const only14 = async (faults: PdfFaults, ...switches: string[]) =>
    run(["--endpoint", await pdfHost(faults), "--capabilities", "pdf", ...switches, "--only", "PDF-14"]);

  it("PDF-14 wants a timestamp that holds, and no reason for a missing one beside it", async () => {
    const passed = await only14({ timestamp: TIMESTAMP });
    expect(passed.code, passed.out).toBe(0);
    const noted = await only14({ timestamp: TIMESTAMP, printHeaders: { "X-Datum-Seal-Note": "timestamp.off" } });
    expect(noted.out).toContain("X-Datum-Seal-Note of a file that has a timestamp");
    for (const [wrong, message] of [
      [{ verified: false, problem: "imprint" }, /verified of the timestamp/],
      [{ trust: "unknown" }, /site of the timestamp/],
      [{ signer: null }, /does not say who issued it/]
    ] as const) {
      const result = await only14({ timestamp: { ...TIMESTAMP, ...wrong } });
      expect(result.code, result.out).toBe(1);
      expect(result.out).toMatch(message);
    }
  });

  it("PDF-14 fails a sign whose seal is called a test seal", async () => {
    const result = await only14({ printHeaders: { "X-Datum-Seal-Note": "timestamp.testSeal" } }, "--pdf-signing");
    expect(result.code, result.out).toBe(1);
    expect(result.out).toContain("the server's own seal is called a test seal");
  });

  it("PDF-14 lets an unsigned print say only that a seal is missing", async () => {
    expect((await only14({ noKey: true })).code).toBe(0);
    const missing = await only14({ noKey: true, printHeaders: { "X-Datum-Seal-Note": "seal.missing" } });
    expect(missing.code, missing.out).toBe(0);
    const other = await only14({ noKey: true, printHeaders: { "X-Datum-Seal-Note": "timestamp.off" } });
    expect(other.code, other.out).toBe(1);
    expect(other.out).toContain("X-Datum-Seal-Note of a file that is not signed");
  });

  it("with --pdf-seal a host with no key prints nothing: PDF-14 wants the 503, and the cases that print are skipped", async () => {
    const url = await pdfHost({ noKey: true, seals: true });
    const passed = await run(["--endpoint", url, "--capabilities", "pdf", "--pdf-layouts", "--pdf-seal"]);
    expect(passed.code, passed.out).toBe(0);
    expect(passed.out).toContain("PASS PDF-14");
    for (const id of ["PDF-01", "PDF-10", "PDF-11", "PDF-16"]) expect(passed.out).toContain(`SKIP ${id}`);
    for (const faults of [{ noKey: true }, { unsealed: true }, {}]) {
      const printed = await only14(faults, "--pdf-seal");
      expect(printed.code, printed.out).toBe(1);
      expect(printed.out).toMatch(/a print to be sealed with no key: expected HTTP 503/);
    }
    const retry = on("/api/pdf", "Ada", err(503, "server.unavailable", { "Retry-After": "5" }));
    const promised = await only14({ noKey: true, seals: true, answer: retry }, "--pdf-seal");
    expect(promised.code, promised.out).toBe(1);
    expect(promised.out).toContain("Retry-After when there is no key");
  });

  it.each([
    ["leaves a member out", { commitment: undefined }, /the signature has no commitment/],
    ["writes the serial another way", { signer: { ...KIT_FILE.signer, serial: "0x74" } }, /signer: expected/],
    ["says the updated file's entries are the file's own", { details: "current" }, /details: expected/],
    ["never tells a reason", { reason: null }, /reason: expected "Order approved", got null/],
    ["never tells a location", { location: null }, /location: expected/],
    ["never tells a name", { name: null }, /name: expected/],
    ["never tells a commitment", { commitment: null }, /commitment: expected/],
    ["never tells what an update rewrote", { changedAfter: {} }, /changedAfter: expected/]
  ])("PDF-15 fails a host that %s", async (_what, wrong, message) => {
    const url = await pdfHost({ verdict: () => wrong });
    const result = await run(["--endpoint", url, "--capabilities", "pdf", "--only", "PDF-15"]);
    expect(result.code, result.out).toBe(1);
    expect(result.out).toMatch(message);
  });

  it.each([
    ["cannot report on a signer's name that is no text", undefined, /expected HTTP 200/],
    ["says where a certificate that does not read is from", { signerSource: "signature" }, /signerSource of/],
    ["calls the authority's timestamp verified", { timestamp: TIMESTAMP }, /verified of a timestamp by a name/]
  ])("PDF-15 fails a host that %s", async (_what, wrong, message) => {
    const url = await pdfHost({
      answer: (_route, _type, text) => {
        if (text !== UNNAMED_PDF) return undefined;
        if (wrong === undefined) return err(503, "wasm.execution_error");
        const verdict = { ...verdictOfKitFile(text), ...wrong };
        return ok(reportOf(Buffer.from(text, "latin1"), [verdict]), { "Cache-Control": "no-store" });
      }
    });
    const result = await run(["--endpoint", url, "--capabilities", "pdf", "--only", "PDF-15"]);
    expect(result.code, result.out).toBe(1);
    expect(result.out).toMatch(message);
  });

  it("PDF-15 fails a host that reads the halves of a surrogate pair in a UniversalString", async () => {
    const url = await pdfHost({
      answer: (_route, _type, text) => {
        if (text !== NO_UTF32_PDF) return undefined;
        const { signer } = verdictOf(PDF);
        const verdict = { ...verdictOfKitFile(text), value: "invalid", signer, signerSource: "signature" };
        return ok(reportOf(Buffer.from(text, "latin1"), [verdict]), { "Cache-Control": "no-store" });
      }
    });
    const result = await run(["--endpoint", url, "--capabilities", "pdf", "--only", "PDF-15"]);
    expect(result.code, result.out).toBe(1);
    expect(result.out).toMatch(/value of/);
  });

  it.each([
    ["never lists an attachment", []],
    ["leaves its relationship out", [{ ...ORDER, relationship: undefined }]]
  ])("PDF-15 fails a host that %s", async (_what, attachments) => {
    const answer = (_route: string, _type: string, text: string) =>
      text === SIGNED_DETAILS_PDF
        ? ok(
            { ...reportOf(Buffer.from(text, "latin1"), [verdictOfKitFile(text)], true), attachments },
            { "Cache-Control": "no-store" }
          )
        : undefined;
    const url = await pdfHost({ answer });
    const result = await run(["--endpoint", url, "--capabilities", "pdf", "--only", "PDF-15"]);
    expect(result.code, result.out).toBe(1);
    expect(result.out).toMatch(/attachments of a file with one: expected/);
  });

  it("PDF-16 wants the missing signature told, and a required one refused", async () => {
    const only16 = async (faults: PdfFaults) => {
      const url = await pdfHost({ noKey: true, ...faults });
      return run(["--endpoint", url, "--capabilities", "pdf", "--pdf-layouts", "--only", "PDF-16"]);
    };
    expect((await only16({})).code).toBe(0);
    const silent = await only16({
      answer: on("/api/pdf", '"signature"', print(200, { "X-Datum-Layout": "signature" }))
    });
    expect(silent.code, silent.out).toBe(1);
    expect(silent.out).toContain("X-Datum-Seal-Note");
    const unsigned = await only16({ answer: on("/api/pdf", '"signature-required"', print(200, {})) });
    expect(unsigned.code, unsigned.out).toBe(1);
    expect(unsigned.out).toMatch(/requires a signature: expected HTTP 503/);
    const byDefault = await only16({ answer: on("/api/pdf", "Grace Hopper", err(500, "signature")) });
    expect(byDefault.code, byDefault.out).toBe(1);
    expect(byDefault.out).toContain("POST /api/pdf -> 500");
  });

  it("fails PDF-03 when the certificate route answers HEAD", async () => {
    const url = await pdfHost({ certificateByHead: true });
    const result = await run(["--endpoint", url, "--capabilities", "pdf", "--pdf-signing", "--only", "PDF-03"]);
    expect(result.code, result.out).toBe(1);
    expect(result.out).toMatch(/FAIL PDF-03[\s\S]*HEAD the server's chain: expected HTTP 405/);
  });

  it("fails PDF-12 when a host with no key promises a retry or signs before it judges", async () => {
    for (const answer of [
      on("/api/pdf/sign", "Ada", err(503, "server.unavailable", { "Retry-After": "5" })),
      on("/api/pdf/sign", '"name":""', err(503, "server.unavailable"))
    ]) {
      const url = await pdfHost({ noKey: true, answer });
      const result = await run(["--endpoint", url, "--capabilities", "pdf", "--only", "PDF-12"]);
      expect(result.code, result.out).toBe(1);
      expect(result.out).toContain("FAIL PDF-12");
    }
  });

  it("skips the three seal cases without --pdf-signing, never passes them", async () => {
    const result = await run(["--endpoint", await pdfHost(), "--capabilities", "pdf"]);
    expect(result.code, result.out).toBe(0);
    expect(result.out).toContain("== pdf: 11 passed, 0 failed, 8 skipped");
    expect(result.out).toMatch(/SKIP PDF-03/);
    expect(result.out).toMatch(/SKIP PDF-05/);
    expect(result.out).toMatch(/SKIP PDF-07/);
  });

  const only07 = async (verdict: PdfFaults["verdict"]) =>
    run(["--endpoint", await pdfHost({ verdict }), "--capabilities", "pdf", "--pdf-signing", "--only", "PDF-07"]);

  it.each([
    ["places the signer of a changed file", { trust: "site" }, /trust of a signature that is not intact/],
    ["calls the signature of a changed file intact", { intact: true }, /the signature of a changed file is intact/]
  ])("PDF-07 fails a host that %s", async (_what, wrong, message) => {
    const result = await only07((pdf) => (pdf.length === PDF.length && !pdf.equals(PDF) ? wrong : {}));
    expect(result.code, result.out).toBe(1);
    expect(result.out).toMatch(/FAIL PDF-07/);
    expect(result.out).toMatch(message);
  });

  it.each([
    ["does not say what followed a signature", { laterRevisions: {} }, /laterRevisions does not say/],
    ["keeps a certification that something follows", { certificationState: "kept" }, /certificationState is kept/]
  ])("PDF-07 fails a host that %s", async (_what, wrong, message) => {
    const result = await only07((pdf) => (pdf.length > PDF.length ? wrong : {}));
    expect(result.code, result.out).toBe(1);
    expect(result.out).toMatch(message);
  });

  it("PDF-07 fails a host that does not list what an update changed", async () => {
    const bare = { revisions: 1, changes: [], permitted: false, reliedOnSignatures: [] };
    const result = await only07((pdf) => (pdf.includes("/Prev") ? { laterRevisions: bare } : {}));
    expect(result.code, result.out).toBe(1);
    expect(result.out).toMatch(/does not list what the update changed/);
  });

  it.each([
    ["PDF-01", [], "current"],
    ["PDF-05", ["--pdf-signing"], "signed"]
  ])("%s fails a host that never reports the document's key", async (id, switches, source) => {
    const unsealed = source === "current";
    const url = await pdfHost({
      unsealed,
      answer: (route, _type, text) => {
        if (route !== "/api/pdf/verify") return undefined;
        const pdf = Buffer.from(text, "latin1");
        const report = { ...reportOf(pdf, unsealed ? [] : [verdictOf(pdf)]), documentId: null, documentIdSource: null };
        return ok(report, { "Cache-Control": "no-store" });
      }
    });
    const result = await run(["--endpoint", url, "--capabilities", "pdf", ...switches, "--only", id]);
    expect(result.code, result.out).toBe(1);
    expect(result.out).toMatch(/documentId of a file the host printed/);
  });

  const routed = (): PdfFaults => ({
    bindings: {
      routes: { "datum-security-suite-b": "host-check-binding" },
      themeHeaders: { "datum-security-suite": "datum-pdf", "datum-security-suite-b": "datum-host-check-pdf" }
    }
  });

  it("PDF-06 passes when two routes on one host get each route's catalog PDF theme", async () => {
    const result = await run([
      "--endpoint",
      await pdfHost(routed()),
      "--capabilities",
      "pdf",
      "--pdf-bindings",
      "--only",
      "PDF-06"
    ]);
    expect(result.code, result.out).toBe(0);
    expect(result.out).toContain("== pdf: 1 passed, 0 failed, 0 skipped");
  });

  it("PDF-06 fails when a route's PDF names its theme but is drawn under the engine's own (the theme never reached the request)", async () => {
    const faults = routed();
    faults.bindings!.drawnIn = { "datum-security-suite-b": "datum-pdf" };
    const result = await run([
      "--endpoint",
      await pdfHost(faults),
      "--capabilities",
      "pdf",
      "--pdf-bindings",
      "--only",
      "PDF-06"
    ]);
    expect(result.code, result.out).toBe(1);
    expect(result.out).toMatch(/FAIL PDF-06/);
    expect(result.out).toContain("the PDF of datum-security-suite-b is not drawn under datum-host-check-pdf");
  });

  it("PDF-06 fails when the other route's PDF is drawn under the kit's theme too", async () => {
    const faults = routed();
    faults.bindings!.drawnIn = { "datum-security-suite": "datum-host-check-pdf" };
    const result = await run([
      "--endpoint",
      await pdfHost(faults),
      "--capabilities",
      "pdf",
      "--pdf-bindings",
      "--only",
      "PDF-06"
    ]);
    expect(result.code, result.out).toBe(1);
    expect(result.out).toContain("the PDF of datum-security-suite is drawn with datum-host-check-pdf's text colour");
  });

  it("PDF-06 fails when the routed form's theme is not the kit's, whose drawing it can see", async () => {
    const faults = routed();
    faults.bindings!.routes = { "datum-security-suite-b": "ledger" };
    faults.bindings!.themeHeaders = { "datum-security-suite": "datum-pdf", "datum-security-suite-b": "ledger" };
    const result = await run([
      "--endpoint",
      await pdfHost(faults),
      "--capabilities",
      "pdf",
      "--pdf-bindings",
      "--only",
      "PDF-06"
    ]);
    expect(result.code, result.out).toBe(1);
    expect(result.out).toContain("not the kit's datum-host-check-pdf");
  });

  it("PDF-06 fails when a route's reply names another route's theme", async () => {
    const faults = routed();
    faults.bindings!.themeHeaders = { "datum-security-suite": "datum-pdf", "datum-security-suite-b": "datum-pdf" };
    const result = await run([
      "--endpoint",
      await pdfHost(faults),
      "--capabilities",
      "pdf",
      "--pdf-bindings",
      "--only",
      "PDF-06"
    ]);
    expect(result.code, result.out).toBe(1);
    expect(result.out).toMatch(/FAIL PDF-06/);
    expect(result.out).toContain("X-Datum-Pdf-Theme of datum-security-suite-b");
  });

  it("PDF-06 fails when both routes resolve to one PDF theme, so it proves nothing", async () => {
    const faults = routed();
    faults.bindings!.routes = {};
    const result = await run([
      "--endpoint",
      await pdfHost(faults),
      "--capabilities",
      "pdf",
      "--pdf-bindings",
      "--only",
      "PDF-06"
    ]);
    expect(result.code, result.out).toBe(1);
    expect(result.out).toContain("both routes resolve to the PDF theme datum-pdf");
  });

  it("PDF-06 fails when host.json publishes no bindings table", async () => {
    const result = await run([
      "--endpoint",
      await pdfHost(),
      "--capabilities",
      "pdf",
      "--pdf-bindings",
      "--only",
      "PDF-06"
    ]);
    expect(result.code, result.out).toBe(1);
    expect(result.out).toMatch(/FAIL PDF-06/);
  });

  it("fails PDF-05 when the posted answers are not sealed with the test certificate", async () => {
    const result = await run([
      "--endpoint",
      await pdfHost({ unsealed: true }),
      "--capabilities",
      "pdf",
      "--pdf-signing",
      "--only",
      "PDF-05"
    ]);
    expect(result.code, result.out).toBe(1);
    expect(result.out).toMatch(/FAIL PDF-05/);
  });

  it("fails on a 500 from the print route (the never-5xx rule)", async () => {
    const result = await run([
      "--endpoint",
      await pdfHost({ server500: true }),
      "--capabilities",
      "pdf",
      "--only",
      "PDF-01"
    ]);
    expect(result.code, result.out).toBe(1);
    expect(result.out).toMatch(/FAIL PDF-01/);
  });

  it("fails PDF-02 when a signed document prints with its signature unchecked", async () => {
    const url = await pdfHost({ signedPrinted: true });
    const result = await run(["--endpoint", url, "--capabilities", "pdf", "--only", "PDF-02"]);
    expect(result.code, result.out).toBe(1);
    expect(result.out).toMatch(/FAIL PDF-02[\s\S]*a signed wrapper: expected HTTP 503/);
  });
});
