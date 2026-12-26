import { createHash } from "node:crypto";
import { createServer, type Server } from "node:http";
import { deflateSync } from "node:zlib";
import type { AddressInfo } from "node:net";

import { afterEach, describe, expect, it } from "vitest";

import { runHostCheckCli } from "../../src/host-check/cli.js";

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
  body: JSON.stringify({ errors: [{ code, message: code }] })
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
    | "no-location"
    | "weak-tag-taken"
    | "no-kernel-place"
    | "warning-without-words"
    | "formula-warning-dropped"
    | "dropped-language-kept"
    | "header-removal-ignored"
    | "loose-changes"
    | "changes-without-limits"
    | "bare-translations"
    | "field-is-a-path"
    | "catalogue-without-limits"
    | "catalogue-too-shallow";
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
  if (depth > 32) return ["definition.tooDeep", "definition", "Too deep."];
  const content = form.root.children.content;
  if (content.some((component) => (component.configuration?.options?.length ?? 0) > 2000))
    return ["option.tooMany", "root > content > tckmany", "Too many options."];
  if (content.some((component) => component.id === "tckfx"))
    return ["pattern.risky", "rules:tckfx:visibleWhen", "The pattern (a|a?)+ may take very long."];
  if (content.filter((component) => component.id === "tckdup").length > 1)
    return ["component.id.duplicate", "root > content > tckdup", "Two components have the id tckdup."];
  return undefined;
}

/** A builder host: the person is "Basic person", the other person "Basic other". */
async function builderHost(faults: BuilderFaults = {}): Promise<string> {
  const { broken } = faults;
  const forms = new Map<string, Form>([
    ["intake", { id: "intake", version: "1", schemaVersion: "1", root: { children: { content: [] } } } as Form]
  ]);
  const catalogs = new Map<string, Catalog>();
  const refused = (code: string, where: string, message: string) => ({
    ...err(422, code),
    body: JSON.stringify({
      errors: [{ code, message }],
      ...(broken === "no-kernel-place" ? {} : { kernel: [{ code, where }] })
    })
  });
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
      if (!matches(headers["if-match"], tag, false)) return err(409, "form.outdated", { ETag: tag });
      const sent = JSON.parse(body.toString("utf8")) as Catalog & { catalog?: Catalog };
      const next: Catalog = Object.keys(sent).join() === "catalog" ? (sent.catalog as Catalog) : sent;
      const fields: (string | undefined)[] = [];
      if (Array.isArray(next)) fields.push(undefined);
      else {
        for (const [code, kinds] of Object.entries(next)) {
          for (const [kind, texts] of Object.entries(kinds)) {
            if (kind !== "form" && kind !== "components") fields.push(`/${code}/${kind}`);
            else
              for (const [name, text] of Object.entries(texts))
                if (typeof text !== "string" && typeof text !== "object")
                  fields.push(`/${code}/${kind}/${name.replace("/", "~1")}`);
          }
        }
        if (fields.length === 0 && broken !== "catalogue-without-limits")
          fields.push(...overLimits(next, broken === "catalogue-too-shallow" ? 11 : 12));
      }
      if (fields.length > 0) {
        const errors = fields.map((field) => ({
          code: "catalog.invalid",
          message: "x",
          ...(field === undefined ? {} : { field: broken === "field-is-a-path" ? field.replaceAll("/", ".") : field })
        }));
        return { ...err(422, "catalog.invalid"), body: JSON.stringify({ errors }) };
      }
      catalogs.set(key, next);
      return ok({ catalog: next, savedAt: "2026-01-02T03:04:05Z" }, { ETag: tagOf(next) });
    }

    if (method === "GET") {
      const tag = tagOf(form);
      return headers["if-none-match"] === tag && broken !== "no-304"
        ? { status: 304, headers: { ETag: tag }, body: "" }
        : ok(form, { ETag: tag });
    }

    const sent = JSON.parse(body.toString("utf8")) as Form;
    const changes =
      changesOf(headers["x-datum-locale-changes"], broken !== "changes-without-limits") ??
      (broken === "loose-changes" ? changesOf(undefined) : undefined);
    if (method === "POST") {
      const id = sent.id ?? "";
      if (id.includes("/")) return refused("definition.id.invalid", "definition.id", "Not an id.");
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
    if (sent.id !== key) return refused("definition.id.mismatch", "definition.id", "Another id.");
    const wrong = finding(sent);
    if (wrong !== undefined) return refused(...wrong);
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
    ["no-location", "BLD-07"],
    ["weak-tag-taken", "BLD-08"],
    ["no-kernel-place", "BLD-09"],
    ["warning-without-words", "BLD-10"],
    ["formula-warning-dropped", "BLD-10"],
    ["dropped-language-kept", "BLD-11"],
    ["header-removal-ignored", "BLD-11"],
    ["loose-changes", "BLD-12"],
    ["changes-without-limits", "BLD-12"],
    ["bare-translations", "BLD-13"],
    ["field-is-a-path", "BLD-14"],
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

interface PdfFaults {
  server500?: boolean;
  unsealed?: boolean;
  /** What the verify route says of a PDF in place of the right answer. */
  verdict?: ((pdf: Buffer) => Record<string, unknown>) | undefined;
  /** host.json publishes the bindings table of two routes (the pdf-bindings case); false: it publishes none. */
  bindings?: {
    routes: Record<string, string>;
    themeHeaders?: Record<string, string>;
    drawnIn?: Record<string, string>;
  };
}

const PDF = Buffer.from("%PDF-1.7\n%\x81\x81\x81\x81\n%%EOF\n", "latin1");

/** What a host reports of the one signature over {@link PDF}: whole, changed, or followed by an update. */
function verdictOf(pdf: Buffer): Record<string, unknown> {
  const signed = pdf.subarray(0, PDF.length).equals(PDF);
  const whole = signed && pdf.length === PDF.length;
  return {
    field: "Signature1",
    value: "valid",
    digestMatches: signed,
    coversDocument: whole,
    intact: signed,
    trust: signed ? "self_signed" : "unknown",
    laterRevisions: whole ? null : { revisions: 0, changes: [], permitted: null, reliedOnSignatures: [] },
    certificationState: whole ? "kept" : "broken"
  };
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
    if (method === "GET" && url === "/api/server/certificate")
      return {
        status: 200,
        headers: { "Content-Type": "application/x-pem-file" },
        body: "-----BEGIN CERTIFICATE-----\nAA\n-----END CERTIFICATE-----\n"
      };
    if (method !== "POST") return err(404, "form.notFound");
    if (url === "/api/pdf" || url === "/api/pdf/sign") {
      if (type !== "application/json") return err(415, "media.unsupported");
      const text = body.toString("utf8");
      if (text.includes('"name":""') || !text.includes("name")) return err(422, "required");
      if (faults.server500) return err(500, "internal");
      const sealed = url === "/api/pdf/sign" || faults.unsealed !== true;
      const form = /"id":"([^"]+)"/.exec(text)?.[1] ?? "";
      const named = faults.bindings?.themeHeaders?.[form];
      const drawnIn = faults.bindings?.drawnIn?.[form] ?? named;
      const fill = drawnIn !== undefined ? TEXT_FILL[drawnIn] : undefined;
      return {
        status: 200,
        headers: {
          "Content-Type": "application/pdf",
          "X-Page-Count": "1",
          ...(named !== undefined ? { "X-Datum-Pdf-Theme": named } : {}),
          ...(sealed
            ? {
                "X-Signed-By": url === "/api/pdf/sign" ? "Server" : "Datum+test+seal",
                "X-Signature-Field": "Signature1"
              }
            : {})
        },
        body: fill !== undefined ? pdfFilling(fill) : PDF
      };
    }
    if (url === "/api/pdf/fill") return err(404, "layout.notFound");
    if (url === "/api/pdf/verify") {
      if (type === "application/pdf")
        return body.toString("latin1").startsWith("%PDF-")
          ? ok({ signatures: faults.unsealed === true ? [] : [{ ...verdictOf(body), ...faults.verdict?.(body) }] })
          : err(400, "pdf.notAPdf");
      return err(415, "media.unsupported");
    }
    return err(404, "form.notFound");
  });
}

describe("PDF", () => {
  it("passes the six with --pdf-signing and skips the per-route case without --pdf-bindings", async () => {
    const result = await run(["--endpoint", await pdfHost(), "--capabilities", "pdf", "--pdf-signing"]);
    expect(result.code, result.out).toBe(0);
    expect(result.out).toContain("== pdf: 6 passed, 0 failed, 1 skipped");
    expect(result.out).toMatch(/SKIP PDF-06/);
  });

  it("skips the three seal cases without --pdf-signing, never passes them", async () => {
    const result = await run(["--endpoint", await pdfHost(), "--capabilities", "pdf"]);
    expect(result.code, result.out).toBe(0);
    expect(result.out).toContain("== pdf: 3 passed, 0 failed, 4 skipped");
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
    ["does not say what followed a signature", { laterRevisions: undefined }, /laterRevisions does not say/],
    ["keeps a certification that something follows", { certificationState: "kept" }, /certificationState is kept/]
  ])("PDF-07 fails a host that %s", async (_what, wrong, message) => {
    const result = await only07((pdf) => (pdf.length > PDF.length ? wrong : {}));
    expect(result.code, result.out).toBe(1);
    expect(result.out).toMatch(message);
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
});
