import { createHash, randomUUID } from "node:crypto";
import {
  createServer,
  STATUS_CODES,
  type IncomingHttpHeaders,
  type IncomingMessage,
  type Server,
  type ServerResponse
} from "node:http";
import type { AddressInfo } from "node:net";

import { canonicalizeSubmission } from "@argusvane/datum-engine";

import fixtureText from "../../../fixtures/endpoint-fixture.definition.json?raw";
import goldenText from "../../../golden/abi-1.0.json?raw";
import hostContextText from "../../../src/host-check/fixtures/host-context-form.json?raw";
import { HOST_MESSAGES } from "../../../src/host-check/host-messages.js";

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
 * A delivery and a dry run take the `{document}` wrapper: a bare document is 400 bad_document. The document's shape is
 * read before its form is looked up, a signed document is 503 signing.not_set_up (the mock verifies no passkey), and
 * a journey is judged by the path its answers take. The inspect route answers for the program, refusals included.
 */
export interface MockHostOptions {
  /** The submissions limit per minute (Spring Boot's datum.web.throttle.limit); default 30. */
  floodLimit?: number;
  /**
   * The requests per minute counted by address (Spring Boot's datum.web.throttle.address-limit), before a body is
   * read or parsed; default 300, the setting the kit recommends. 0 turns it off.
   */
  addressLimit?: number;
  /**
   * What the mock's inspect route gets wrong about the limits: `no-form-limit` (it has no per-form one),
   * `own-form-count` (one apart from the dry run's), `no-address-limit`, or `address-read-only` (it refuses an
   * address over its limit and never adds to the count).
   */
  inspectFlaw?: "no-form-limit" | "own-form-count" | "no-address-limit" | "address-read-only";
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

/** An error entry as a host sends it: the code, and the host's sentence for the status and code where there is one. */
export function errorEntry(status: number, code: string): { code: string; message?: string } {
  const message = HOST_MESSAGES[`${status} ${code}`];
  return message === undefined ? { code } : { code, message };
}

/** The replies of a host with problem details on. */
const problems = new WeakSet<ServerResponse>();

function error(
  response: ServerResponse,
  status: number,
  code: string,
  headers: Record<string, string> = {},
  field: { field?: string } = {}
): void {
  const entry = { message: code, ...field, ...errorEntry(status, code) };
  if (!problems.has(response)) {
    json(response, status, { errors: [entry] }, headers);
    return;
  }
  json(
    response,
    status,
    {
      type: "about:blank",
      title: STATUS_CODES[status],
      status,
      detail: entry.message,
      code,
      errors: [entry]
    },
    { ...headers, "Content-Type": "application/problem+json" }
  );
}

/** What a reader that is not strict lets through ({@link MockHostOptions.readsLeniently}). */
export type Leniency =
  | "a repeated member"
  | "a number"
  | "a surrogate"
  | "depth"
  | "a NUL in a name"
  | "a NUL byte"
  | "UTF-8"
  | "a byte order mark";

/**
 * Reads one strict JSON object, or undefined: UTF-8 with no byte order mark, no repeated member (of those the kit
 * repeats, whose value is its marker), no number or text JSON cannot carry, no NUL in a member's name, 256 levels. `lenient` leaves checks out.
 */
function strictObject(body: Buffer, lenient: readonly Leniency[] = []): Record<string, unknown> | undefined {
  const checks = (what: Leniency): boolean => !lenient.includes(what);
  try {
    const text = new TextDecoder("utf-8", { fatal: checks("UTF-8"), ignoreBOM: checks("a byte order mark") }).decode(
      body
    );
    if (checks("a repeated member") && text.split('":"ZZECHOZZ"').length > 2) return undefined;
    if (checks("depth") && text.includes("[".repeat(256))) return undefined;
    const parsed = JSON.parse(checks("a NUL byte") ? text : text.replaceAll("\0", ""), (key, value: unknown) => {
      if (checks("a NUL in a name") && key.includes("\0")) throw new Error("a NUL in a name");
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

/**
 * Whether a header lists `tag`: opaque tags in quotes and nothing else, or `*` alone. `weakly` (If-None-Match) takes a
 * weak tag for the strong one; If-Match does not.
 */
function names(header: string, tag: string, weakly: boolean): boolean {
  if (header.trim() === "*") return true;
  const tags = header.split(",").map((part) => part.trim());
  return (
    tags.every((part) => /^(W\/)?"[^"]*"$/.test(part)) &&
    tags.some((part) => (weakly ? part.replace(/^W\//, "") : part) === tag)
  );
}

/** Answers a conditional read that is not a plain 200: 409 for an If-Match of another copy, else 304 for this one. */
function conditional(headers: IncomingHttpHeaders, response: ServerResponse, tag: string): boolean {
  const ifMatch = headers["if-match"];
  const ifNoneMatch = headers["if-none-match"];
  if (ifMatch !== undefined && !names(ifMatch, tag, false)) error(response, 409, "form.outdated", { ETag: tag });
  else if (ifNoneMatch !== undefined && names(ifNoneMatch, tag, true)) response.writeHead(304, { ETag: tag }).end();
  else return false;
  return true;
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

/** The document's canonical text (keys sorted at every level), which its digest is taken of. */
function canonical(value: unknown): string {
  if (Array.isArray(value)) return `[${value.map(canonical).join(",")}]`;
  if (value === null || typeof value !== "object") return JSON.stringify(value);
  const members = Object.entries(value).sort(([a], [b]) => (a < b ? -1 : 1));
  return `{${members.map(([key, member]) => `${JSON.stringify(key)}:${canonical(member)}`).join(",")}}`;
}

const sha256 = (text: string): string => createHash("sha256").update(text).digest("hex");

const isObject = (value: unknown): value is Record<string, unknown> =>
  value !== null && typeof value === "object" && !Array.isArray(value);

/** Levels of nesting: a scalar is one, a list or an object one more than its deepest member. */
function levels(value: unknown): number {
  if (value === null || typeof value !== "object") return 1;
  return 1 + Math.max(1, ...Object.values(value).map(levels));
}

type Envelope = {
  versionContext: { form: { id: string; version: string } };
  submission: { locale?: string; values: Record<string, unknown>; journey?: { id?: unknown } };
};

/** What the document is: an envelope in shape, a signed one, or neither (400). `anyDepth` takes the 256 levels the reader refuses. */
function readDocument(document: unknown, anyDepth = false): Envelope | "signed" | undefined {
  const deep = levels(document);
  if (!isObject(document) || (deep > 64 && !(anyDepth && deep > 256))) return undefined;
  const wrapper = "format" in document && "payload" in document;
  const envelope = wrapper ? document["payload"] : document;
  if (!isObject(envelope) || "scope" in envelope || "pageId" in envelope) return undefined;
  const signatures = envelope["signatures"] ?? [];
  if (!Array.isArray(signatures)) return undefined;
  if (wrapper) return "signed";
  const context = document["versionContext"];
  const form = isObject(context) ? context["form"] : undefined;
  const submission = document["submission"];
  if (!isObject(form) || typeof form["id"] !== "string" || typeof form["version"] !== "string") return undefined;
  if (!isObject(submission) || !isObject(submission["values"])) return undefined;
  if ("locale" in submission) {
    const locale = submission["locale"];
    if (typeof locale !== "string" || !/^[A-Za-z0-9-]{1,32}$/.test(locale)) return undefined;
  }
  return signatures.length > 0 ? "signed" : (document as Envelope);
}

/** The depth of a definition's components. */
function componentDepth(component: unknown): number {
  if (!isObject(component) || !isObject(component["children"])) return 1;
  const children = Object.values(component["children"]).flat();
  return 1 + Math.max(0, ...children.map(componentDepth));
}

const INSPECT_OPS = ["public", "check", "inspect", "test"];

/** The fixture's one journey and its page; {@link STOP} for a name leads it to its exit page. */
const JOURNEY = "main";
const PAGE = "p1";
const STOP = "STOPZZ";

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
  extra: { values?: unknown; visibilitySkipped?: string[]; document?: unknown } = {}
): Record<string, unknown> {
  const rejected = errors.length > 0;
  const document = canonical(extra.document ?? { values });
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
    serverRules: ["secret"],
    visibilitySkipped: extra.visibilitySkipped ?? [],
    document,
    digest: sha256(document),
    logs: [],
    sandbox: { elapsedMs: 0.1, rules: [], unknownFields: null, logLevel: null },
    signature: null
  };
}

/** The name a submission route was sent, when it is one the kit's hostile rule module acts on. */
export function hostileName(request: SeenRequest): string | undefined {
  if (request.method !== "POST" || !request.target.startsWith("/api/submissions")) return undefined;
  try {
    const body = JSON.parse(request.body.toString("utf8")) as {
      document?: { submission?: { values?: { name?: unknown } } };
    };
    const name = body.document?.submission?.values?.name;
    return typeof name === "string" && name.startsWith("datum-tck-") ? name : undefined;
  } catch {
    return undefined;
  }
}

/**
 * The answers of a host that registered the hostile rule module and stops its attacks: a run that gave no answer (503)
 * for the ones that crash, a 422 for the two the kernel judges, and a finding that does not block as a check's note.
 */
export function stopsAttacks(request: SeenRequest, response: ServerResponse): boolean {
  const name = hostileName(request);
  if (name === undefined) return false;
  if (name === "datum-tck-warn") {
    if (request.target === "/api/submissions/validate") {
      const note = { field: "name", code: "datum.tck.warning", severity: "warning" };
      written(response, 200, { accepted: true, errors: [], notes: [note] });
    } else written(response, 200, { status: "accepted", id: randomUUID(), reference: "SUB-W", digest: sha256(name) });
    return true;
  }
  if (name === "datum-tck-warn-refuse") {
    json(response, 422, { errors: [{ field: "name", code: "datum.tck.error" }] });
    return true;
  }
  if (name === "datum-tck-memory" || name === "datum-tck-huge") error(response, 422, "validator.failed");
  else error(response, 503, "wasm.execution_error");
  return true;
}

/** The dry-run report of an unknown journey: refused before any run, so nothing a run gives is there. */
function unknownJourneyReport(values: Record<string, unknown>): Record<string, unknown> {
  const finding = {
    field: null,
    code: "journey.unknown",
    message: null,
    severity: "error",
    stage: "journey",
    source: null
  };
  return {
    ...dryRunReport(values, []),
    outcome: "rejected",
    stage: "journey",
    errors: [finding],
    values: null,
    serverRules: [],
    document: null,
    digest: null,
    sandbox: null
  };
}

/** How long the mock's address window goes on after its first refusal. */
const WINDOW_MS = 2000;

export async function startMockHost(options: MockHostOptions = {}): Promise<MockHost> {
  const seen: SeenRequest[] = [];
  let receipts = 0;
  const limit = options.floodLimit ?? 30;
  let submits = 0;
  const pdfs = { "/api/pdf": 0, "/api/pdf/verify": 0 };
  let questions = 0;
  let addressed = 0;
  let windowEnds: number | undefined;
  /** Starts the count again when its window is over. */
  const startWindow = (): void => {
    if (windowEnds !== undefined && Date.now() >= windowEnds) {
      windowEnds = undefined;
      addressed = 0;
    }
  };
  /** Whether the address is over its limit; its window ends {@link WINDOW_MS} after the first request refused in it. */
  const overAddressLimit = (): boolean => {
    startWindow();
    if (addressLimit <= 0 || addressed <= addressLimit) return false;
    windowEnds ??= Date.now() + WINDOW_MS;
    return true;
  };
  /** Counts a request by its address. */
  const countAddress = (): void => {
    startWindow();
    addressed += 1;
  };
  /** The refusal of a request over the address limit. */
  const addressFlood = (response: ServerResponse): void =>
    error(response, 429, "flood", { "Retry-After": String(WINDOW_MS / 1000) });
  const addressLimit = options.addressLimit ?? 300;
  const version = options.fixtureVersion ?? "1";
  const publicCopy = { ...(stripSecret(fixture) as Record<string, unknown>), version };
  const publicText = JSON.stringify(publicCopy);
  const etag = `"${createHash("sha256")
    .update(JSON.stringify(canonicalizeSubmission(publicCopy as never)))
    .digest("hex")}"`;
  const token = randomUUID();

  const server: Server = createServer((request, response) => {
    if (options.problemDetails === true) problems.add(response);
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
    if (parsed["scope"] === "journey") return !("pageId" in parsed);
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
      digest: sha256(canonical(parsed["document"]))
    });
  }

  /** `{op, definition}` or `{op, form}` and nothing else; the program's answer, its refusal too, is a 200. */
  function inspectAnswer(parsed: unknown, response: ServerResponse): void {
    const known = isObject(parsed) && Object.keys(parsed).every((name) => ["op", "definition", "form"].includes(name));
    const op = known ? parsed["op"] : undefined;
    if (
      !known ||
      typeof op !== "string" ||
      !INSPECT_OPS.includes(op) ||
      "definition" in parsed === "form" in parsed ||
      ("definition" in parsed && !isObject(parsed["definition"])) ||
      ("form" in parsed && typeof parsed["form"] !== "string")
    ) {
      error(response, 400, "bad_document");
      return;
    }
    if ("form" in parsed && (options.fixture === false || parsed["form"] !== FORM)) {
      error(response, 404, "form.notFound");
      return;
    }
    const definition = "form" in parsed ? fixture : (parsed["definition"] as Record<string, unknown>);
    if (componentDepth(definition["root"]) > 32) {
      error(response, 422, "definition.tooDeep");
      return;
    }
    if (!isObject(definition["root"])) {
      written(response, 200, { ok: false, op, error: { code: "invalid_request" } });
      return;
    }
    written(response, 200, {
      ok: true,
      op,
      ...(op === "public" ? { definition: stripSecret(definition) } : {}),
      ...(op === "inspect"
        ? { rules: JSON.stringify(definition).includes('"server-secret"') ? [{ run: "server-secret" }] : [] }
        : {})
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
    if (method === "HEAD" && (path.startsWith("/api/forms/") || path.startsWith("/api/data-sources/"))) {
      response.writeHead(405, { Allow: "GET" }).end();
      return;
    }
    const definition = /^\/api\/forms\/([^/]+)\/definition$/.exec(path);
    if (method === "GET" && definition !== null) {
      const key = decodeURIComponent(definition[1] as string);
      const [id, at] = key.split("@");
      const publicParameter = new URLSearchParams(target.split("?")[1]).get("public");
      if (publicParameter !== null && publicParameter !== "true" && publicParameter !== "false") {
        error(response, 400, "bad_request", {}, { field: "public" });
        return;
      }
      if (new URLSearchParams(target.split("?")[1]).has("sha256")) {
        error(response, 400, "bad_request", {}, { field: "sha256" });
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
        error(response, 404, "form.notFound");
        return;
      }
      if (conditional(headers, response, etag)) return;
      response.writeHead(200, { "Content-Type": "application/json", "Cache-Control": "no-store", ETag: etag });
      response.end(publicText);
      return;
    }
    const translations = /^\/api\/forms\/([^/]+)\/translations$/.exec(path);
    if (method === "GET" && translations !== null) {
      if (options.fixture === false || translations[1] !== FORM) error(response, 404, "form.notFound");
      else {
        response.setHeader("Cache-Control", "no-cache");
        if (!conditional(headers, response, '"empty"')) json(response, 200, { catalog: {} }, { ETag: '"empty"' });
      }
      return;
    }
    if (method === "GET" && path.startsWith("/api/data-sources/")) {
      const id = path.slice("/api/data-sources/".length);
      const query = new URLSearchParams(target.split("?")[1]);
      if (options.dataSources === false || !id.startsWith("datum-tck-") || id === "datum-tck-no-such-source")
        error(response, 404, "data_source.notFound");
      else if (id === "datum-tck-fails") error(response, 503, "data_source.unavailable");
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
      const type = headers["content-type"];
      if (path === "/api/pdf" ? !isJsonType(type) : type !== "application/pdf") {
        error(response, 415, "unsupported_media_type");
        return;
      }
      countAddress();
      if (overAddressLimit()) addressFlood(response);
      else if (path === "/api/pdf" && body.length > 1024 * 1024) error(response, 413, "bad_document");
      // A print that does not parse names no form, so only the address counts it.
      else if (body.toString() !== "{" && (pdfs[path] += 1) > limit)
        error(response, 429, "flood", { "Retry-After": "60" });
      else if (options.pdf === "down") error(response, 503, "server.unavailable");
      else error(response, 400, path === "/api/pdf" ? "bad_document" : "pdf.notAPdf");
      return;
    }
    if (
      method === "POST" &&
      ["/api/submissions", "/api/submissions/validate", "/api/submissions/test", "/api/inspect"].includes(path)
    ) {
      if (!isJsonType(headers["content-type"])) {
        error(response, 415, "unsupported_media_type");
        return;
      }
      // Every counted request counts by its address before its body is read, whether or not the body parses.
      const flaw = path === "/api/inspect" ? options.inspectFlaw : undefined;
      if (flaw !== "no-address-limit" && flaw !== "address-read-only") countAddress();
      if (flaw !== "no-address-limit" && overAddressLimit()) {
        addressFlood(response);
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
        if (parsed["form"] === FORM && flaw !== "no-form-limit") questions += 1;
        if (questions > limit) {
          error(response, 429, "flood", { "Retry-After": "60" });
          return;
        }
        inspectAnswer(parsed, response);
        return;
      }
      // The wrapper holds the document alone, a check's with its scope and page, all read before the form is looked up.
      const members = path === "/api/submissions/validate" ? ["document", "scope", "pageId"] : ["document"];
      if (
        !isObject(parsed) ||
        Object.keys(parsed).some((name) => !members.includes(name)) ||
        (path === "/api/submissions/validate" && !strictCheck(parsed))
      ) {
        error(response, 400, "bad_document");
        return;
      }
      const document = readDocument(parsed["document"], options.readsLeniently?.includes("depth"));
      if (document === undefined) {
        error(response, 400, "bad_document");
        return;
      }
      if (document === "signed") {
        error(response, 503, "signing.not_set_up");
        return;
      }
      const form = document.versionContext.form;
      if (options.hostContext === true && form.id === HOST_CONTEXT_FORM) {
        hostContextAnswer(path, document.submission.values, parsed, headers, response);
        return;
      }
      if (options.fixture === false || form.id !== FORM) {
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
      if (path === "/api/submissions/test") {
        // The dry runs of a form and the questions about it are one count.
        if (options.inspectFlaw !== "own-form-count") questions += 1;
        if (options.inspectFlaw !== "own-form-count" && questions > limit) {
          error(response, 429, "flood", { "Retry-After": "60" });
          return;
        }
      }
      if (form.version !== version) {
        error(response, 409, "form.outdated");
        return;
      }
      const { values, journey } = document.submission;
      if (parsed["scope"] === "page" && parsed["pageId"] !== PAGE) {
        error(response, 400, "bad_document");
        return;
      }
      if (journey !== undefined && journey.id !== JOURNEY) {
        if (path === "/api/submissions/test") written(response, 200, unknownJourneyReport(values));
        else if (path === "/api/submissions/validate")
          written(response, 200, { accepted: false, errors: [{ code: "journey.unknown" }] });
        else error(response, 422, "journey.unknown");
        return;
      }
      const errors: { field?: string; code: string }[] = judge(values);
      // A page is judged alone; the whole path ends at the exit page and is no delivery.
      if (journey !== undefined && parsed["scope"] !== "page" && values["name"] === STOP)
        errors.push({ code: "journey.exit" });
      if (path === "/api/submissions/validate") {
        written(response, 200, { accepted: errors.length === 0, errors });
        return;
      }
      if (path === "/api/submissions/test") {
        written(
          response,
          200,
          dryRunReport(values, judge(values), { values: golden.controls["CTL-01"]?.values, document })
        );
        return;
      }
      // Every delivery is a new record.
      if (errors.length > 0) {
        json(response, 422, { errors });
        return;
      }
      const digest = sha256(canonical(document));
      receipts += 1;
      written(response, 200, { status: "accepted", id: randomUUID(), reference: `SUB-${receipts}`, digest });
      return;
    }
    const reads = method === "GET" || method === "HEAD";
    if (reads && path === "/datum/assets/host.json") {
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
    if (reads && path === "/datum/assets/datum-host.js") {
      response.writeHead(200, { "Content-Type": "text/javascript; charset=utf-8", "Cache-Control": "no-cache" });
      response.end("window.DatumHost = { headers: ['If-Match'] };");
      return;
    }
    const asset = /^\/datum\/assets\/([^/]+)\/(.+)$/.exec(path);
    if (reads && asset !== null && asset[1] === BUILD) {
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
