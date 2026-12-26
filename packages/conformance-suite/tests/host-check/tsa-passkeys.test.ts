import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { createServer, type IncomingMessage, type Server, type ServerResponse } from "node:http";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { afterEach, describe, expect, it } from "vitest";

import { runHostCheckCli } from "../../src/host-check/cli.js";
import {
  contains,
  outermostTag,
  pkiStatus,
  randomNonce,
  timeStampRequest
} from "../../src/host-check/crypto/tsa-der.js";
import type { HostCheckReport } from "../../src/host-check/report.js";

// A small host with the TSA and the passkey routes as the Spring examples answer them, and a `broken` switch per
// rule, so each assertion of the ports is shown to fail when its rule is broken.
interface Options {
  signIn?: boolean;
  /** Passkeys are not set up: the block says ready: false and nothing is made. */
  notSetUp?: boolean;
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
    | "challenge-before-bad-request"
    | "visitor-gets-challenge"
    | "form-off-is-not-found"
    | "any-context"
    | "token-of-anyone"
    | "token-of-any-context"
    | "sign-in-before-set-up";
}

const DER_SEQ = (...parts: Buffer[]): Buffer => {
  const body = Buffer.concat(parts);
  return Buffer.concat([
    Buffer.from([0x30, body.length < 0x80 ? body.length : 0x82]),
    ...(body.length < 0x80 ? [] : [Buffer.from([body.length >> 8, body.length & 0xff])]),
    body
  ]);
};
const status = (value: number): Buffer => DER_SEQ(Buffer.from([0x02, 0x01, value]));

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
  json(response, code, { errors: [{ code: id, message: id }] });

async function start(options: Options = {}): Promise<{ url: string; server: Server }> {
  const issued = new Map<string, string>();
  const ready = options.notSetUp !== true;
  /** The status and code that refuse a form's key, or [0, ""] for the form that is signed. */
  const formRefusal = (form: string): [number, string] => {
    if (form.includes("/")) return [404, "form.notFound"];
    if (form === "sign-me") return [0, ""];
    return [404, options.broken === "form-off-is-not-found" ? "form.notFound" : "signing.off"];
  };
  const server = createServer((request, response) => {
    void (async () => {
      const url = new URL(request.url ?? "/", "http://x");
      const who = request.headers["x-person"];
      const body = await read(request);
      if (url.pathname === "/") return void response.end("ok");
      if (url.pathname === "/tsa" && request.method === "POST") {
        if (options.broken === "tsa-off") return void response.writeHead(404).end();
        if (options.broken !== "cookie-not-refused" && /JSESSIONID/.test(request.headers["cookie"] ?? ""))
          return void response.writeHead(403).end();
        const type = request.headers["content-type"];
        if (
          type !== "application/timestamp-query" &&
          !(options.broken === "octet-accepted" && type === "application/octet-stream")
        )
          return void response.writeHead(415).end();
        let granted = true;
        try {
          if (outermostTag(body) !== 0x30) granted = false;
        } catch {
          granted = false;
        }
        const headers: Record<string, string> = { "Content-Type": "application/timestamp-reply" };
        if (options.broken !== "no-store-missing") headers["Cache-Control"] = "no-store, no-cache";
        if (!granted) {
          response.writeHead(options.broken === "status-ok-for-garbage" ? 200 : 400, headers);
          return void response.end(DER_SEQ(status(options.broken === "status-ok-for-garbage" ? 0 : 2)));
        }
        response.writeHead(200, headers);
        let echoed = options.broken === "nonce-dropped" ? body.subarray(0, body.length - 20) : body;
        if (options.broken === "nonce-altered") {
          // The nonce INTEGER sits before the certReq BOOLEAN (3 bytes): change its last content byte, keep the digest whole.
          echoed = Buffer.from(body);
          echoed[echoed.length - 4] = (echoed[echoed.length - 4] as number) ^ 0xff;
        }
        return void response.end(DER_SEQ(status(0), echoed));
      }
      if (url.pathname.startsWith("/tsa/certificate")) {
        if (url.pathname === "/tsa/certificate" && url.searchParams.get("format") === "der") {
          response.writeHead(200, { "Content-Type": "application/pkix-cert" });
          return void response.end(
            options.broken === "der-not-a-sequence"
              ? Buffer.from([0x02, 0x01, 1])
              : DER_SEQ(Buffer.from([0x02, 0x01, 1]))
          );
        }
        response.writeHead(200, { "Content-Type": "application/x-pem-file" });
        return void response.end("-----BEGIN CERTIFICATE-----\nAA==\n-----END CERTIFICATE-----\n");
      }
      if (url.pathname === "/api/webauthn/passkeys" && request.method === "GET") {
        const form = url.searchParams.get("form");
        if (form === null) return json(response, 200, { passkeys: [] });
        const [status, code] = formRefusal(form);
        if (status !== 0) return refuse(response, status, code);
        return json(response, 200, {
          passkeys: [],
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
        return options.broken === "other-sees-passkey"
          ? json(response, 200, {})
          : refuse(response, 404, "passkey.notFound");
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
        if (!registering) {
          const token = `t${issued.size}`;
          issued.set(token, bound);
          return json(response, 200, {
            challenge: "c",
            token,
            expires: 1,
            rp: { id: "localhost" },
            user: { id: "u" },
            userVerification: "preferred",
            residentKey: "preferred",
            excludeCredentials: [],
            pubKeyCredParams: [{ type: "public-key", alg: -7 }],
            attestation: "none"
          });
        }
        const mine = posted.token !== undefined && issued.get(posted.token) === bound;
        if (options.broken === "challenge-before-bad-request" && !mine)
          return refuse(response, 400, "passkey.challenge");
        if (posted.credential === undefined) return refuse(response, 400, "passkey.bad_request");
        if (!mine) return refuse(response, 400, "passkey.challenge");
        if (options.broken !== "token-reusable") issued.set(posted.token as string, "spent");
        return refuse(response, 422, "passkey.invalid");
      }
      response.writeHead(404).end();
    })();
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  return { url: `http://127.0.0.1:${(server.address() as AddressInfo).port}`, server };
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
  });
});

describe("tsa", () => {
  it("passes the four cases against a good server", async () => {
    const result = await run({}, "tsa");
    expect(result.code, result.out + result.err).toBe(0);
    expect(result.report?.results.map((entry) => `${entry.id}:${entry.status}`)).toEqual([
      "TSA-01:PASS",
      "TSA-02:PASS",
      "TSA-03:PASS",
      "TSA-04:PASS"
    ]);
  });

  it.each([
    ["no-store-missing", "TSA-01"],
    ["nonce-dropped", "TSA-01"],
    ["nonce-altered", "TSA-01"],
    ["octet-accepted", "TSA-03"],
    ["der-not-a-sequence", "TSA-04"],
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
      "PKY-08:SKIP"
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
      "PKY-08:SKIP"
    ]);
  });

  it.each([
    ["challenge-before-bad-request", "PKY-03"],
    ["visitor-gets-challenge", "PKY-02"],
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
