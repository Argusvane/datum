import { createHash, randomUUID } from "node:crypto";
import { createServer, type IncomingMessage, type Server, type ServerResponse } from "node:http";
import type { AddressInfo } from "node:net";

import { canonicalizeSubmission } from "@argusvane/datum-engine";

import fixtureText from "../../../fixtures/endpoint-fixture.definition.json?raw";
import goldenText from "../../../golden/abi-1.0.json?raw";
import hostContextText from "../../../src/host-check/fixtures/host-context-form.json?raw";

/**
 * A GOOD host for the kit's self-tests: it answers the capabilities that need no key, person or second form the way the Spring
 * examples do (the statuses, codes, headers and bodies the Java kit asserts), judging the fixture's
 * answers with the three rules the golden controls exercise. Every request's raw target is kept, so
 * a test can see that a dot segment left the kit as written. `fault` replaces any answer, which is how
 * the negative tests make one thing wrong at a time.
 *
 * The check route is strict, as the Spring and FastAPI hosts are: the body is `{document, scope, pageId?}`
 * (a bare document, a missing or unknown scope, a page beside `journey`, a `page` with no page are all 400
 * bad_document before the form is looked up), and its verdict is `{accepted, errors}` with blocking errors only.
 * A delivery and a dry run take the `{document}` wrapper: a bare document is 400 bad_document.
 */
export interface MockHostOptions {
  /** The submissions limit per minute (Spring Boot's datum.web.throttle.limit); default 30. */
  floodLimit?: number;
  /**
   * The requests per minute counted by address (Spring Boot's datum.web.throttle.address-limit), before a body is
   * read or parsed; default 200, the setting the kit recommends. 0 turns it off.
   */
  addressLimit?: number;
  /** Routes switched off (a router's own 404, not a Datum error): every Datum route is off until an application switches it on. */
  off?: readonly ("submissions" | "validate" | "test" | "inspect" | "definition" | "data-sources" | "assets")[];
  /** The fixture form is installed (default true), and at which version. */
  fixture?: boolean;
  fixtureVersion?: string;
  /**
   * Serves the host context fixture (form datum-host-context) with a test provider that reads the role from
   * X-Datum-Test-Role: `name` is required and `admin_note` is required only under the `admin` role. A request with
   * no header has no context, so the dry run leaves the host-shown field out (visibilitySkipped).
   */
  hostContext?: boolean;
  /** Wires the kit's TEST-ONLY data sources (default true). */
  dataSources?: boolean;
  /** Errors are problem documents (Spring Boot's datum.web.api.problem-details). */
  problemDetails?: boolean;
  /** The checks its JSON reader leaves out (default none). */
  readsLeniently?: readonly Leniency[];
  /** Serves the builder's files. */
  builderEnabled?: boolean;
  /** The cookie-token CSRF recipe: GET / sets XSRF-TOKEN; writes need X-XSRF-TOKEN equal to the cookie. */
  csrf?: boolean;
  /**
   * The PDF routes: absent, they are off. "up" answers a print or a verify 400 (the flood cases send no other) and
   * counts each to its own limit, "down" 503 server.unavailable, as a host whose program was refused. Both count an
   * address before the body is read.
   */
  pdf?: "up" | "down";
  /** Replaces an answer: return true when it wrote one. */
  fault?: (request: SeenRequest, response: ServerResponse) => boolean;
}

export interface SeenRequest {
  method: string;
  /** The raw request target, as it came over the wire. */
  target: string;
  headers: IncomingMessage["headers"];
  body: Buffer;
}

export interface MockHost {
  url: string;
  seen: SeenRequest[];
  close(): Promise<void>;
}

const FORM = "datum-security-suite";
const BUILD = "b1d2c3";
const golden = JSON.parse(goldenText) as { controls: Record<string, { values?: unknown }> };
const fixture = JSON.parse(fixtureText) as Record<string, unknown>;
const HOST_CONTEXT_FORM = "datum-host-context";
const hostContextForm = JSON.parse(hostContextText) as Record<string, unknown>;

function json(response: ServerResponse, status: number, body: unknown, headers: Record<string, string> = {}): void {
  const text = JSON.stringify(body);
  // Every error is no-store, and so is every reply to a write (`written`, below).
  const cache = status >= 400 ? { "Cache-Control": "no-store" } : {};
  response.writeHead(status, { "Content-Type": "application/json", ...cache, ...headers });
  response.end(text);
}

/** The reply to a write: never stored. */
function written(response: ServerResponse, status: number, body: unknown): void {
  json(response, status, body, { "Cache-Control": "no-store" });
}

function error(response: ServerResponse, status: number, code: string, headers: Record<string, string> = {}): void {
  json(response, status, { errors: [{ code, message: code }] }, headers);
}

/** What a reader that is not strict lets through ({@link MockHostOptions.readsLeniently}). */
export type Leniency = "a repeated member" | "a number" | "a surrogate" | "depth" | "UTF-8" | "a byte order mark";

/**
 * Reads one strict JSON object, or undefined: UTF-8 with no byte order mark, no repeated member (of those the kit
 * repeats, whose value is its marker), no number or text JSON cannot carry, 256 levels. `lenient` leaves checks out.
 */
function strictObject(body: Buffer, lenient: readonly Leniency[] = []): Record<string, unknown> | undefined {
  const checks = (what: Leniency): boolean => !lenient.includes(what);
  try {
    const text = new TextDecoder("utf-8", { fatal: checks("UTF-8"), ignoreBOM: checks("a byte order mark") }).decode(
      body
    );
    if (checks("a repeated member") && text.split('":"ZZECHOZZ"').length > 2) return undefined;
    if (checks("depth") && text.includes("[".repeat(256))) return undefined;
    const parsed = JSON.parse(text, (_key, value: unknown) => {
      if (checks("a number") && typeof value === "number" && !Number.isFinite(value))
        throw new Error("a number out of range");
      if (
        checks("a surrogate") &&
        typeof value === "string" &&
        /[\ud800-\udbff](?![\udc00-\udfff])|(?<![\ud800-\udbff])[\udc00-\udfff]/.test(value)
      )
        throw new Error("a lone surrogate");
      return value;
    }) as unknown;
    return parsed !== null && typeof parsed === "object" && !Array.isArray(parsed)
      ? (parsed as Record<string, unknown>)
      : undefined;
  } catch {
    return undefined;
  }
}

/** Whether a Content-Type is `application/json`, in UTF-8 when it names a charset. */
function isJsonType(contentType: string | undefined): boolean {
  const [type, ...parameters] = (contentType ?? "").toLowerCase().split(";");
  const charset = parameters.map((part) => part.trim()).find((part) => part.startsWith("charset="));
  return type?.trim() === "application/json" && (charset === undefined || /^charset="?utf-?8"?$/.test(charset));
}

/** The public copy: every rule run on the server ("server-secret") left out, as a host's public copy does. */
function stripSecret(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(stripSecret);
  if (value === null || typeof value !== "object") return value;
  const out: Record<string, unknown> = {};
  for (const [key, member] of Object.entries(value)) {
    if (member !== null && typeof member === "object" && (member as Record<string, unknown>)["run"] === "server-secret")
      continue;
    out[key] = stripSecret(member);
  }
  return out;
}

/** The three rules of the fixture the golden controls exercise, and its mapped date's. */
function judge(values: Record<string, unknown>): { field: string; code: string }[] {
  const errors: { field: string; code: string }[] = [];
  const name = values["name"];
  if (typeof name !== "string" || name === "") errors.push({ field: "name", code: "required" });
  else if (name.length > 40) errors.push({ field: "name", code: "maxLength" });
  if (typeof values["code"] !== "string" || !/^[A-Z]{2}\d{4}$/.test(values["code"] as string))
    errors.push({ field: "code", code: "pattern" });
  const born = values["born"];
  if (born !== undefined && !(typeof born === "string" && /^\d{4}-\d{2}-\d{2}$/.test(born)))
    errors.push({ field: "born", code: "date" });
  return errors;
}

/** The values the golden file keeps for CTL-01. */
export const GOLDEN_CTL01_VALUES: unknown = golden.controls["CTL-01"]?.values;

/** The dry-run route's one flat report, all fourteen members (the Spring Boot host's shape), for the answers the mock gives. */
export function dryRunReport(
  values: Record<string, unknown>,
  errors: { field: string; code: string }[],
  extra: { values?: unknown; visibilitySkipped?: string[] } = {}
): Record<string, unknown> {
  const rejected = errors.length > 0;
  const document = JSON.stringify({ values });
  let reportedValues: unknown = rejected ? null : values;
  if ("values" in extra) reportedValues = extra.values;
  return {
    outcome: rejected ? "rejected" : "accepted",
    stage: rejected ? "sandbox" : null,
    errors: errors.map((error) => ({
      field: error.field,
      code: error.code,
      message: null,
      severity: "error",
      stage: null,
      source: null
    })),
    sent: values,
    values: reportedValues,
    clientDerived: [],
    clockDependent: [],
    serverRules: [],
    visibilitySkipped: extra.visibilitySkipped ?? [],
    document,
    digest: createHash("sha256").update(document).digest("hex"),
    logs: [],
    sandbox: { elapsedMs: 0.1, rules: [], unknownFields: null, logLevel: null },
    signature: null
  };
}

export async function startMockHost(options: MockHostOptions = {}): Promise<MockHost> {
  const seen: SeenRequest[] = [];
  let receipts = 0;
  const limit = options.floodLimit ?? 30;
  let submits = 0;
  const pdfs = { "/api/pdf": 0, "/api/pdf/verify": 0 };
  let addressed = 0;
  const addressLimit = options.addressLimit ?? 200;
  const version = options.fixtureVersion ?? "1";
  const publicCopy = { ...(stripSecret(fixture) as Record<string, unknown>), version };
  const publicText = JSON.stringify(publicCopy);
  const etag = `"${createHash("sha256")
    .update(JSON.stringify(canonicalizeSubmission(publicCopy as never)))
    .digest("hex")}"`;
  const token = randomUUID();

  const server: Server = createServer((request, response) => {
    const chunks: Buffer[] = [];
    request.on("data", (chunk: Buffer) => chunks.push(chunk));
    request.on("end", () => {
      const body = Buffer.concat(chunks);
      const target = request.url ?? "/";
      const method = request.method ?? "GET";
      const entry: SeenRequest = { method, target, headers: request.headers, body };
      seen.push(entry);
      if (options.fault?.(entry, response) === true) return;
      route(entry, response);
    });
  });

  /** `{document, scope: journey | page, pageId?}`: a journey names no page, a page names one. */
  function strictCheck(parsed: Record<string, unknown>): boolean {
    const document = parsed["document"];
    if (document === null || typeof document !== "object" || Array.isArray(document)) return false;
    if (parsed["scope"] === "journey") return parsed["pageId"] === undefined;
    return parsed["scope"] === "page" && typeof parsed["pageId"] === "string" && parsed["pageId"] !== "";
  }

  /** The host context fixture, judged under the role the test provider reads from the header (none: no context). */
  function hostContextAnswer(
    path: string,
    values: Record<string, unknown>,
    parsed: Record<string, unknown>,
    headers: IncomingMessage["headers"],
    response: ServerResponse
  ): void {
    const role = headers["x-datum-test-role"];
    const errors: { field: string; code: string }[] = [];
    if (typeof values["name"] !== "string" || values["name"] === "") errors.push({ field: "name", code: "required" });
    if (role === "admin" && (typeof values["admin_note"] !== "string" || values["admin_note"] === ""))
      errors.push({ field: "admin_note", code: "required" });
    if (path === "/api/submissions/validate") {
      written(response, 200, { accepted: errors.length === 0, errors });
      return;
    }
    if (path === "/api/submissions/test") {
      // The host-shown field is stored only when a context shows it; whatever the client wrote under `host` never counts.
      const kept: Record<string, unknown> = { name: values["name"] };
      if (role === "admin" && values["admin_note"] !== undefined) kept["admin_note"] = values["admin_note"];
      written(
        response,
        200,
        dryRunReport(values, errors, { values: kept, visibilitySkipped: role === undefined ? ["admin_note"] : [] })
      );
      return;
    }
    if (errors.length > 0) {
      json(response, 422, { errors });
      return;
    }
    written(response, 200, {
      status: "accepted",
      id: randomUUID(),
      reference: "HC-1",
      digest: createHash("sha256").update(JSON.stringify(parsed)).digest("hex")
    });
  }

  function route({ method, target, headers, body }: SeenRequest, response: ServerResponse): void {
    const path = target.split("?")[0] as string;
    const off = options.off ?? [];
    const switchedOff =
      // The builder's save routes, which the mock never serves.
      path === "/api/forms" ||
      (method === "PUT" && path.startsWith("/api/forms/")) ||
      (off.includes("submissions") && path === "/api/submissions") ||
      (off.includes("validate") && path === "/api/submissions/validate") ||
      (off.includes("test") && path === "/api/submissions/test") ||
      (off.includes("inspect") && path === "/api/inspect") ||
      (off.includes("data-sources") && path.startsWith("/api/data-sources/")) ||
      (off.includes("definition") && /^\/api\/forms\/[^/]+\/definition$/.test(path)) ||
      (off.includes("assets") && path.startsWith("/datum/assets/"));
    if (switchedOff) {
      json(response, 404, { timestamp: new Date().toISOString(), status: 404, error: "Not Found", path });
      return;
    }
    if (options.csrf === true && method !== "GET" && method !== "HEAD") {
      const cookie = headers["cookie"] ?? "";
      if (!cookie.includes(`XSRF-TOKEN=${token}`) || headers["x-xsrf-token"] !== token) {
        error(response, 403, "csrf");
        return;
      }
    }
    if (method === "GET" && path === "/") {
      response.writeHead(200, {
        "Content-Type": "text/html",
        ...(options.csrf === true ? { "Set-Cookie": `XSRF-TOKEN=${token}; Path=/` } : {})
      });
      response.end("<html></html>");
      return;
    }
    // A dot segment never reaches the assets: a servlet container refuses it first (400).
    if (/(^|\/)(\.\.|%2e%2e)(\/|$)/i.test(path)) {
      response.writeHead(400, { "Content-Type": "text/html" });
      response.end("<html>Bad Request</html>");
      return;
    }
    const definition = /^\/api\/forms\/([^/]+)\/definition$/.exec(path);
    if (method === "GET" && definition !== null) {
      const key = decodeURIComponent(definition[1] as string);
      const [id, at] = key.split("@");
      const publicParameter = new URLSearchParams(target.split("?")[1]).get("public");
      if (publicParameter !== null && publicParameter !== "true" && publicParameter !== "false") {
        json(response, 400, { errors: [{ field: "public", code: "bad_request" }] });
        return;
      }
      // The author's copy is the builder's: with the builder off the host answers 404 for any key.
      if (options.builderEnabled !== true && target.split("?")[1] === "public=false") {
        error(response, 404, "form.notFound");
        return;
      }
      if (options.hostContext === true && id === HOST_CONTEXT_FORM && (at === undefined || at === "1")) {
        json(response, 200, hostContextForm);
        return;
      }
      if (options.fixture === false || id !== FORM || (at !== undefined && at !== version)) {
        if (options.problemDetails === true) {
          json(
            response,
            404,
            {
              type: "about:blank",
              title: "Not Found",
              status: 404,
              detail: "form.notFound",
              code: "form.notFound",
              errors: [{ code: "form.notFound" }]
            },
            { "Content-Type": "application/problem+json" }
          );
          return;
        }
        error(response, 404, "form.notFound");
        return;
      }
      if (headers["if-none-match"] === etag) {
        response.writeHead(304, { ETag: etag });
        response.end();
        return;
      }
      response.writeHead(200, { "Content-Type": "application/json", "Cache-Control": "no-store", ETag: etag });
      response.end(publicText);
      return;
    }
    const translations = /^\/api\/forms\/([^/]+)\/translations$/.exec(path);
    if (method === "GET" && translations !== null) {
      if (options.fixture === false || translations[1] !== FORM) error(response, 404, "form.notFound");
      else if (headers["if-none-match"] === '"empty"') {
        response.writeHead(304, { ETag: '"empty"' });
        response.end();
      } else json(response, 200, { catalog: {} }, { ETag: '"empty"' });
      return;
    }
    if (method === "GET" && path.startsWith("/api/data-sources/")) {
      const id = path.slice("/api/data-sources/".length);
      const query = new URLSearchParams(target.split("?")[1]);
      if (options.dataSources === false || !id.startsWith("datum-tck-") || id === "datum-tck-no-such-source")
        error(response, 404, "data_source.notFound");
      else if (id === "datum-tck-fails") json(response, 503, { errors: [{ code: "data_source.unavailable" }] });
      else {
        const locale = query.get("locale") ?? "";
        const told = {
          locale: /^[A-Za-z]{2,8}(-[A-Za-z0-9]{1,8})*$/.test(locale) ? locale : (headers["accept-language"] ?? ""),
          form: query.get("form") ?? "",
          q: query.get("q") ?? ""
        };
        json(response, 200, { items: Object.entries(told).map(([value, label]) => ({ value, label })) });
      }
      return;
    }
    if (method === "POST" && options.pdf !== undefined && (path === "/api/pdf" || path === "/api/pdf/verify")) {
      const wanted = path === "/api/pdf" ? "application/json" : "application/pdf";
      if (headers["content-type"] !== wanted) {
        error(response, 415, "unsupported_media_type");
        return;
      }
      addressed += 1;
      if (addressLimit > 0 && addressed > addressLimit) error(response, 429, "flood", { "Retry-After": "60" });
      // A print that does not parse names no form, so only the address counts it.
      else if (body.toString() !== "{" && (pdfs[path] += 1) > limit)
        error(response, 429, "flood", { "Retry-After": "60" });
      else if (options.pdf === "down") error(response, 503, "server.unavailable");
      else error(response, 400, path === "/api/pdf" ? "bad_document" : "pdf.notAPdf");
      return;
    }
    if (
      method === "POST" &&
      (path === "/api/inspect" ||
        path === "/api/submissions" ||
        path === "/api/submissions/validate" ||
        path === "/api/submissions/test")
    ) {
      if (!isJsonType(headers["content-type"])) {
        error(response, 415, "unsupported_media_type");
        return;
      }
      // Every counted request counts by its address before its body is read, whether or not the body parses.
      addressed += 1;
      if (addressLimit > 0 && addressed > addressLimit) {
        error(response, 429, "flood", { "Retry-After": "60" });
        return;
      }
      if (body.length > 1024 * 1024) {
        error(response, 413, "bad_document");
        return;
      }
      const parsed = strictObject(body, options.readsLeniently);
      if (parsed === undefined) {
        error(response, 400, "bad_document");
        return;
      }
      if (path === "/api/inspect") {
        written(response, 200, { ok: true, op: parsed["op"] });
        return;
      }
      // The check is strict about its request before the form is looked up.
      if (path === "/api/submissions/validate" && !strictCheck(parsed)) {
        error(response, 400, "bad_document");
        return;
      }
      // The wrapper holds the document alone, a check's with its scope and page.
      const members = path === "/api/submissions/validate" ? ["document", "scope", "pageId"] : ["document"];
      if (parsed["document"] === undefined || Object.keys(parsed).some((name) => !members.includes(name))) {
        error(response, 400, "bad_document");
        return;
      }
      const document = parsed["document"] as {
        versionContext?: { form?: { id?: string; version?: string } };
        submission?: { values?: Record<string, unknown> };
      };
      const form = document.versionContext?.form;
      if (options.hostContext === true && form?.id === HOST_CONTEXT_FORM) {
        hostContextAnswer(path, document.submission?.values ?? {}, parsed, headers, response);
        return;
      }
      if (options.fixture === false || form?.id !== FORM) {
        error(response, 404, "form.notFound");
        return;
      }
      if (path === "/api/submissions") {
        submits += 1;
        if (submits > limit) {
          error(response, 429, "flood", { "Retry-After": "60" });
          return;
        }
      }
      if (form.version !== version) {
        error(response, 409, "form.outdated");
        return;
      }
      const errors = judge(document.submission?.values ?? {});
      if (path === "/api/submissions/validate") {
        written(response, 200, { accepted: errors.length === 0, errors });
        return;
      }
      if (path === "/api/submissions/test") {
        written(
          response,
          200,
          dryRunReport(document.submission?.values ?? {}, errors, { values: golden.controls["CTL-01"]?.values })
        );
        return;
      }
      // Every delivery is a new record.
      if (errors.length > 0) {
        json(response, 422, { errors });
        return;
      }
      const digest = createHash("sha256").update(JSON.stringify(document)).digest("hex");
      receipts += 1;
      written(response, 200, { status: "accepted", id: randomUUID(), reference: `SUB-${receipts}`, digest });
      return;
    }
    if (method === "GET" && path === "/datum/assets/host.json") {
      json(
        response,
        200,
        {
          buildId: BUILD,
          assetsBase: `/datum/assets/${BUILD}`,
          apiBase: "/api",
          csrf: { headerName: "X-XSRF-TOKEN", cookieName: "XSRF-TOKEN", metaName: "_csrf" },
          bindings: { default: "html", routes: {}, catalog: [{ id: "html", label: "HTML" }] }
        },
        { "Cache-Control": "no-cache" }
      );
      return;
    }
    if (method === "GET" && path === "/datum/assets/datum-host.js") {
      response.writeHead(200, { "Content-Type": "text/javascript; charset=utf-8", "Cache-Control": "no-cache" });
      response.end("window.DatumHost = { headers: ['If-Match'] };");
      return;
    }
    const asset = /^\/datum\/assets\/([^/]+)\/(.+)$/.exec(path);
    if (method === "GET" && asset !== null && asset[1] === BUILD) {
      const file = asset[2] as string;
      const served = [
        "datum-form.js",
        "datum-wasm.js",
        ...(options.builderEnabled === true ? ["datum-builder.js"] : [])
      ];
      if (served.includes(file)) {
        const text = `// ${file}`;
        const tag = `"${createHash("sha256").update(text).digest("hex")}"`;
        const matches = headers["if-none-match"] === tag;
        response.writeHead(matches ? 304 : 200, {
          "Content-Type": "text/javascript",
          "Cache-Control": "public, max-age=31536000, immutable",
          ETag: tag
        });
        response.end(matches ? undefined : text);
        return;
      }
    }
    error(response, 404, "not_found");
  }

  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const { port } = server.address() as AddressInfo;
  return {
    url: `http://127.0.0.1:${port}`,
    seen,
    close: () =>
      new Promise<void>((resolve) => {
        server.closeAllConnections();
        server.close(() => resolve());
      })
  };
}
