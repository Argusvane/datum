import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { createServer, type IncomingMessage, type Server, type ServerResponse } from "node:http";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { afterEach, describe, expect, it } from "vitest";

import { runHostCheckCli } from "../../src/host-check/cli.js";
import {
  BAD_DATA_FORMAT,
  ONE_SECOND_ACCURACY,
  UNACCEPTED_POLICY,
  contains,
  failureNames,
  outermostTag,
  pkiStatus,
  randomNonce,
  timeStampRequest,
  tokenPolicy
} from "../../src/host-check/crypto/tsa-der.js";
import type { HostCheckReport } from "../../src/host-check/report.js";
import { errorEntry } from "./helpers/mock-host.js";
import { PasskeyBook } from "./helpers/passkey-book.js";

// A small host with the TSA and the passkey routes as the Spring examples answer them, and a `broken` switch per
// rule, so each assertion of the ports is shown to fail when its rule is broken.
interface Options {
  signIn?: boolean;
  /** Passkeys are not set up: the block says ready: false and nothing is made. */
  notSetUp?: boolean;
  /** The timestamp server takes this client key only (access=clients), and three wrong ones from an address. */
  clientKey?: string;
  broken?:
    | "cookie-not-refused"
    | "no-store-missing"
    | "status-ok-for-garbage"
    | "nonce-dropped"
    | "token-reusable"
    | "other-sees-passkey"
    | "tsa-off"
    | "nonce-altered"
    | "octet-accepted"
    | "der-not-a-sequence"
    | "json-refusal"
    | "no-policy"
    | "failure-unnamed"
    | "keys-read-when-open"
    | "right-key-after-lockout"
    | "challenge-before-bad-request"
    | "visitor-gets-challenge"
    | "form-off-is-not-found"
    | "any-context"
    | "token-of-anyone"
    | "token-of-any-context"
    | "sign-in-before-set-up"
    | "head-answered";
}

const TLV = (tag: number, ...parts: Buffer[]): Buffer => {
  const body = Buffer.concat(parts);
  return Buffer.concat([
    Buffer.from([tag, body.length < 0x80 ? body.length : 0x82]),
    ...(body.length < 0x80 ? [] : [Buffer.from([body.length >> 8, body.length & 0xff])]),
    body
  ]);
};
const DER_SEQ = (...parts: Buffer[]): Buffer => TLV(0x30, ...parts);
/** PKIStatusInfo, with one PKIFailureInfo bit when it is a rejection. */
const status = (value: number, failure?: number): Buffer => {
  const bits = Buffer.alloc(4);
  if (failure !== undefined) bits[failure >> 3] = 0x80 >> (failure & 7);
  const named = failure === undefined ? [] : [Buffer.from([0x03, 0x05, 0x00]), bits];
  return DER_SEQ(Buffer.from([0x02, 0x01, value]), ...named);
};
/** The DER of the policy the server issues under, 1.2.3.4. */
const POLICY = Buffer.from([0x06, 0x03, 0x2a, 0x03, 0x04]);
const PEM = "-----BEGIN CERTIFICATE-----\nMAMCAQE=\n-----END CERTIFICATE-----\n";

function read(request: IncomingMessage): Promise<Buffer> {
  return new Promise((resolve) => {
    const chunks: Buffer[] = [];
    request.on("data", (chunk: Buffer) => chunks.push(chunk));
    request.on("end", () => resolve(Buffer.concat(chunks)));
  });
}

function json(response: ServerResponse, code: number, body: unknown): void {
  response.writeHead(code, { "Content-Type": "application/json", "Cache-Control": "no-store" });
  response.end(JSON.stringify(body));
}
const refuse = (response: ServerResponse, code: number, id: string): void =>
  json(response, code, { errors: [{ message: id, ...errorEntry(code, id) }] });

async function start(options: Options = {}): Promise<{ url: string; server: Server }> {
  const origins: string[] = [];
  const book = new PasskeyBook("localhost", () => origins);
  if (options.broken === "token-reusable") book.broken = "takes-a-token-twice";
  const ready = options.notSetUp !== true;
  /** The status and code that refuse a form's key, or [0, ""] for the form that is signed. */
  const formRefusal = (form: string): [number, string] => {
    if (form.includes("/")) return [404, "form.notFound"];
    if (form === "sign-me") return [0, ""];
    return [404, options.broken === "form-off-is-not-found" ? "form.notFound" : "signing.off"];
  };
  let wrongKeys = 0;
  const server = createServer((request, response) => {
    void (async () => {
      const url = new URL(request.url ?? "/", "http://x");
      const who = request.headers["x-person"] as string | undefined;
      const body = await read(request);
      if (url.pathname === "/") return void response.end("ok");
      if (request.method === "HEAD")
        return void response.writeHead(options.broken === "head-answered" ? 200 : 405, { Allow: "GET" }).end();
      if (url.pathname === "/tsa" && request.method === "POST") {
        if (options.broken === "tsa-off") return void response.writeHead(404).end();
        const refuseText = (code: number, more: Record<string, string> = {}): void => {
          if (options.broken === "json-refusal") return refuse(response, code, "refused");
          response.writeHead(code, { "Content-Type": "text/plain", ...more }).end("refused");
        };
        const cookies = options.broken === "cookie-not-refused" ? /JSESSIONID/ : /./;
        if (cookies.test(request.headers["cookie"] ?? "")) return refuseText(403);
        const type = request.headers["content-type"];
        if (
          type !== "application/timestamp-query" &&
          type !== "application/timestamp-request" &&
          !(options.broken === "octet-accepted" && type === "application/octet-stream")
        )
          return refuseText(415);
        const authorization = request.headers["authorization"];
        if (options.broken === "keys-read-when-open" && authorization !== undefined) return refuseText(401);
        if (options.clientKey !== undefined) {
          const basic = Buffer.from(authorization?.replace("Basic ", "") ?? "", "base64").toString();
          const right = authorization === `Bearer ${options.clientKey}` || basic.split(":")[1] === options.clientKey;
          const locked = wrongKeys > 3 && !(right && options.broken === "right-key-after-lockout");
          if (!right && authorization !== undefined) wrongKeys += 1;
          if (locked) return refuseText(429, { "Retry-After": "60" });
          if (!right) return refuseText(401, { "WWW-Authenticate": 'Bearer realm="t"' });
        }
        if (body.length > 16384) return refuseText(413);
        let granted = true;
        let failure = BAD_DATA_FORMAT;
        try {
          if (outermostTag(body) !== 0x30) granted = false;
        } catch {
          granted = false;
        }
        if (granted && contains(body, Uint8Array.of(0x06, 0x04, 0x88, 0x37, 0x83, 0x14))) {
          granted = false;
          failure = UNACCEPTED_POLICY;
        }
        const headers: Record<string, string> = { "Content-Type": "application/timestamp-reply" };
        if (options.broken !== "no-store-missing") headers["Cache-Control"] = "no-store, no-cache";
        if (!granted) {
          response.writeHead(options.broken === "status-ok-for-garbage" ? 200 : 400, headers);
          return void response.end(DER_SEQ(status(2, options.broken === "failure-unnamed" ? undefined : failure)));
        }
        response.writeHead(200, headers);
        let echoed = options.broken === "nonce-dropped" ? body.subarray(0, body.length - 20) : body;
        if (options.broken === "nonce-altered") {
          // The nonce INTEGER sits before the certReq BOOLEAN (3 bytes): change its last content byte, keep the digest whole.
          echoed = Buffer.from(body);
          echoed[echoed.length - 4] = (echoed[echoed.length - 4] as number) ^ 0xff;
        }
        // The request begins with SEQUENCE and version (5 bytes); the policy goes before its imprint, as in a TSTInfo.
        const policy = options.broken === "no-policy" ? [] : [POLICY];
        const token = [echoed.subarray(0, 5), ...policy, echoed.subarray(5)];
        const accuracy = Buffer.from(ONE_SECOND_ACCURACY);
        return void response.end(DER_SEQ(status(0), TLV(0x04, ...token, accuracy)));
      }
      if (url.pathname.startsWith("/tsa/certificate")) {
        if (url.pathname === "/tsa/certificate" && url.searchParams.get("format") === "der") {
          response.writeHead(200, { "Content-Type": "application/pkix-cert" });
          return void response.end(
            options.broken === "der-not-a-sequence" ? Buffer.from([0x02, 0x01, 1]) : Buffer.from("MAMCAQE=", "base64")
          );
        }
        response.writeHead(200, { "Content-Type": "application/x-pem-file", "Cache-Control": "no-cache" });
        return void response.end(url.pathname === "/tsa/certificates" ? `${PEM}# retired\n${PEM}` : PEM);
      }
      if (url.pathname === "/api/webauthn/passkeys" && request.method === "GET") {
        const form = url.searchParams.get("form");
        if (form === null) return json(response, 200, { passkeys: book.list(who, null) });
        const [status, code] = formRefusal(form);
        if (status !== 0) return refuse(response, status, code);
        return json(response, 200, {
          passkeys: book.list(who, form),
          signing: {
            mode: "required",
            scope: "document",
            placement: "end",
            userVerification: "preferred",
            unavailable: "refuse",
            rpId: ready ? "localhost" : "",
            ready,
            register: true,
            signIn: who === undefined && (options.signIn ?? true),
            signedIn: who !== undefined
          }
        });
      }
      if (url.pathname.startsWith("/api/webauthn/passkeys/")) {
        if (options.broken === "other-sees-passkey") return json(response, 200, {});
        const [id = "", action = ""] = url.pathname.slice("/api/webauthn/passkeys/".length).split("/");
        const posted: unknown = JSON.parse(body.length === 0 ? "{}" : body.toString("utf8"));
        return json(response, ...(await book.one(request.method ?? "", id, action, who, posted)));
      }
      if (url.pathname === "/api/webauthn/challenge" || url.pathname === "/api/webauthn/register") {
        const registering = url.pathname.endsWith("/register");
        if (!request.headers["content-type"]?.startsWith("application/json"))
          return refuse(response, 415, "media.unsupported");
        if (body.length > 65536) return refuse(response, 413, "bad_document");
        const posted = JSON.parse(body.toString("utf8")) as {
          form?: unknown;
          context?: unknown;
          credential?: unknown;
          token?: string;
        };
        const { form } = posted;
        const context = posted.context ?? (form === undefined ? "account" : "submit");
        const text = (value: unknown): boolean => value === undefined || typeof value === "string";
        if (Array.isArray(posted) || !text(form) || !text(context) || (form === undefined && context !== "account"))
          return refuse(response, 400, "passkey.bad_request");
        const [status, code] = form === undefined ? [0, ""] : formRefusal(form as string);
        if (status !== 0) return refuse(response, status, code);
        if (!ready && !(options.broken === "sign-in-before-set-up" && who === undefined))
          return refuse(response, 503, "signing.not_set_up");
        const open = options.signIn === false || options.broken === "visitor-gets-challenge";
        if (who === undefined && (form === undefined || !open)) return refuse(response, 403, "signing.sign_in");
        if (form !== undefined && context !== "submit" && context !== "amend" && options.broken !== "any-context")
          return refuse(response, 403, "signing.context");
        const bound =
          options.broken === "token-of-anyone"
            ? ""
            : `${String(who)} ${String(form)} ${options.broken === "token-of-any-context" ? "" : String(context)}`;
        const owner = who ?? "a visitor";
        if (!registering) return json(response, ...book.challenge(owner, bound));
        if (options.broken === "challenge-before-bad-request" && posted.credential === undefined)
          return refuse(response, 400, "passkey.challenge");
        return json(response, ...book.register(owner, bound, posted));
      }
      response.writeHead(404).end();
    })();
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const url = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  origins.push(url);
  return { url, server };
}

const servers: Server[] = [];
afterEach(() => {
  while (servers.length > 0) servers.pop()?.close();
});

async function run(
  options: Options,
  capabilities: string,
  extra: string[] = []
): Promise<{ code: number; out: string; err: string; report?: HostCheckReport }> {
  const host = await start(options);
  servers.push(host.server);
  const out = mkdtempSync(join(tmpdir(), "datum-host-check-tsa-"));
  let stdout = "";
  let stderr = "";
  try {
    const code = await runHostCheckCli(
      ["--endpoint", host.url, "--capabilities", capabilities, "--out", out, ...extra],
      { stdout: (text) => void (stdout += text), stderr: (text) => void (stderr += text) }
    );
    let report: HostCheckReport | undefined;
    try {
      report = JSON.parse(readFileSync(join(out, "report.json"), "utf8")) as HostCheckReport;
    } catch {
      report = undefined;
    }
    return { code, out: stdout, err: stderr, ...(report !== undefined ? { report } : {}) };
  } finally {
    rmSync(out, { recursive: true, force: true });
  }
}

const PERSONAS = ["--person-header", "X-Person=person", "--other-person-header", "X-Person=other"];

describe("the DER helpers", () => {
  it("write a TimeStampReq the reader takes apart and find bytes in a reply", () => {
    const digest = new Uint8Array(32).fill(7);
    const nonce = randomNonce();
    const request = timeStampRequest(digest, nonce);
    expect(outermostTag(request)).toBe(0x30);
    expect(contains(request, digest)).toBe(true);
    expect(contains(request, nonce)).toBe(true);
    expect(contains(request, new Uint8Array([1, 2, 3, 4, 5, 6, 7, 8, 9]))).toBe(false);
    expect(pkiStatus(new Uint8Array(DER_SEQ(status(2))))).toBe(2);
    expect(() => pkiStatus(new Uint8Array([1, 2, 3]))).toThrow();
    const rejected = new Uint8Array(DER_SEQ(status(2, UNACCEPTED_POLICY)));
    expect(failureNames(rejected, UNACCEPTED_POLICY)).toBe(true);
    expect(failureNames(rejected, BAD_DATA_FORMAT)).toBe(false);
    expect(failureNames(new Uint8Array(DER_SEQ(status(2))), BAD_DATA_FORMAT)).toBe(false);
    // In a request the policy follows the imprint, so there is none before it.
    expect(tokenPolicy(timeStampRequest(digest, nonce, "2.999.404"), digest)).toBeUndefined();
    const info = DER_SEQ(Buffer.from([0x02, 0x01, 1]), POLICY, Buffer.from(request.subarray(5)));
    expect(tokenPolicy(new Uint8Array(info), digest)).toBe("1.2.3.4");
  });
});

describe("tsa", () => {
  it("passes the five cases of an open server and skips the client key case", async () => {
    const result = await run({}, "tsa");
    expect(result.code, result.out + result.err).toBe(0);
    expect(result.report?.results.map((entry) => `${entry.id}:${entry.status}`)).toEqual([
      "TSA-01:PASS",
      "TSA-02:PASS",
      "TSA-03:PASS",
      "TSA-04:PASS",
      "TSA-05:PASS",
      "TSA-06:SKIP"
    ]);
  });

  it("passes a server for clients with its key, and fails one that takes the right key after the lock-out", async () => {
    const good = await run({ clientKey: "k1" }, "tsa", ["--tsa-client-key", "k1"]);
    expect(good.code, good.out + good.err).toBe(0);
    expect(good.out).toMatch(/SKIP TSA-05[\s\S]*PASS TSA-06/);
    const lax = await run({ clientKey: "k1", broken: "right-key-after-lockout" }, "tsa", ["--tsa-client-key", "k1"]);
    expect(lax.code).toBe(1);
    expect(lax.out).toMatch(/FAIL TSA-06[\s\S]*the right key after them: expected HTTP 429/);
  });

  it.each([
    ["no-store-missing", "TSA-01"],
    ["nonce-dropped", "TSA-01"],
    ["nonce-altered", "TSA-01"],
    ["octet-accepted", "TSA-03"],
    ["json-refusal", "TSA-03"],
    ["no-policy", "TSA-01"],
    ["failure-unnamed", "TSA-02"],
    ["keys-read-when-open", "TSA-05"],
    ["der-not-a-sequence", "TSA-04"],
    ["head-answered", "TSA-04"],
    ["status-ok-for-garbage", "TSA-02"],
    ["cookie-not-refused", "TSA-03"]
  ] as const)("fails %s on %s", async (broken, id) => {
    const result = await run({ broken }, "tsa");
    expect(result.code, result.out + result.err).toBe(1);
    expect(result.report?.results.find((entry) => entry.id === id)?.status).toBe("FAIL");
  });

  it("names the nonce when only the nonce is wrong", async () => {
    const result = await run({ broken: "nonce-altered" }, "tsa");
    expect(result.out + result.err).toContain("nonce");
    expect(result.out + result.err).not.toContain("names the digest");
  });

  it("is inconclusive (exit 3) when the timestamp server is off", async () => {
    const result = await run({ broken: "tsa-off" }, "tsa");
    expect(result.code, result.out + result.err).toBe(3);
    expect(result.out + result.err).toContain("--tsa-path");
  });
});

describe("passkeys", () => {
  it("passes every case against a good server that wants a sign-in", async () => {
    const result = await run({}, "passkeys", ["--signing-form", "sign-me", ...PERSONAS]);
    expect(result.code, result.out + result.err).toBe(0);
    expect(result.report?.results.map((entry) => `${entry.id}:${entry.status}`)).toEqual([
      "PKY-01:PASS",
      "PKY-02:PASS",
      "PKY-03:PASS",
      "PKY-04:PASS",
      "PKY-05:PASS",
      "PKY-06:PASS",
      "PKY-07:PASS",
      "PKY-08:SKIP",
      "PKY-09:SKIP",
      "PKY-10:PASS",
      "PKY-11:PASS",
      "PKY-12:PASS",
      "PKY-13:PASS",
      "PKY-14:SKIP",
      "PKY-15:SKIP",
      "PKY-16:SKIP",
      "PKY-17:SKIP",
      "PKY-18:SKIP",
      "PKY-19:SKIP",
      "PKY-20:SKIP",
      "PKY-21:SKIP",
      "PKY-22:SKIP",
      "PKY-23:SKIP",
      "PKY-24:SKIP",
      "PKY-25:SKIP",
      "PKY-26:SKIP",
      "PKY-27:SKIP"
    ]);
  });

  it("holds a server without passkeys set up to PKY-08 and skips what needs a challenge", async () => {
    const result = await run({ notSetUp: true }, "passkeys", ["--signing-form", "sign-me", ...PERSONAS]);
    expect(result.code, result.out + result.err).toBe(0);
    expect(result.report?.results.filter((entry) => entry.status === "PASS").map((entry) => entry.id)).toEqual([
      "PKY-01",
      "PKY-04",
      "PKY-08"
    ]);
  });

  it("passes against a server where a visitor may ask for a challenge", async () => {
    const result = await run({ signIn: false }, "passkeys", ["--signing-form", "sign-me", ...PERSONAS]);
    expect(result.code, result.out + result.err).toBe(0);
  });

  it("without --signing-form runs PKY-04 alone, as the Java HostTck does (exit 0)", async () => {
    const result = await run({}, "passkeys", PERSONAS);
    expect(result.code, result.out + result.err).toBe(0);
    expect(result.report?.results.map((entry) => `${entry.id}:${entry.status}`)).toEqual([
      "PKY-01:SKIP",
      "PKY-02:SKIP",
      "PKY-03:SKIP",
      "PKY-04:PASS",
      "PKY-05:SKIP",
      "PKY-06:SKIP",
      "PKY-07:SKIP",
      "PKY-08:SKIP",
      "PKY-09:SKIP",
      "PKY-10:SKIP",
      "PKY-11:SKIP",
      "PKY-12:SKIP",
      "PKY-13:SKIP",
      "PKY-14:SKIP",
      "PKY-15:SKIP",
      "PKY-16:SKIP",
      "PKY-17:SKIP",
      "PKY-18:SKIP",
      "PKY-19:SKIP",
      "PKY-20:SKIP",
      "PKY-21:SKIP",
      "PKY-22:SKIP",
      "PKY-23:SKIP",
      "PKY-24:SKIP",
      "PKY-25:SKIP",
      "PKY-26:SKIP",
      "PKY-27:SKIP"
    ]);
  });

  it.each([
    ["challenge-before-bad-request", "PKY-03"],
    ["visitor-gets-challenge", "PKY-02"],
    ["head-answered", "PKY-04"],
    ["form-off-is-not-found", "PKY-05"],
    ["any-context", "PKY-06"],
    ["token-of-anyone", "PKY-07"],
    ["token-of-any-context", "PKY-07"],
    ["sign-in-before-set-up", "PKY-08"]
  ] as const)("fails %s on %s", async (broken, id) => {
    const notSetUp = broken === "sign-in-before-set-up";
    const result = await run({ broken, notSetUp }, "passkeys", ["--signing-form", "sign-me", ...PERSONAS]);
    expect(result.code, result.out + result.err).toBe(1);
    expect(result.report?.results.find((entry) => entry.id === id)?.status).toBe("FAIL");
  });

  it("fails a register token that can be used twice, and another person's passkey that is found", async () => {
    const reused = await run({ broken: "token-reusable" }, "passkeys", ["--signing-form", "sign-me", ...PERSONAS]);
    expect(reused.code).toBe(1);
    expect(reused.report?.results.find((entry) => entry.id === "PKY-03")?.status).toBe("FAIL");
    const found = await run({ broken: "other-sees-passkey" }, "passkeys", ["--signing-form", "sign-me", ...PERSONAS]);
    expect(found.code).toBe(1);
    expect(found.report?.results.find((entry) => entry.id === "PKY-04")?.status).toBe("FAIL");
  });
});
