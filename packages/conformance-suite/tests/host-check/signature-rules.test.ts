import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";

import type { FormDefinition } from "@argusvane/datum-engine";
import {
  InMemorySubmissionStore,
  createKernelValidator,
  createSubmissionService,
  errorResponse,
  parseReceiveRequest,
  parseStrictJson,
  parseValidateRequest,
  receiveResponse,
  validateResponse,
  type FormSigningSettings
} from "@argusvane/datum-submissions";
import { afterEach, describe, expect, it } from "vitest";

import { runHostCheckCli } from "../../src/host-check/cli.js";
import { FORM_B, form } from "../../src/host-check/fixtures.js";
import type { HostCheckReport } from "../../src/host-check/report.js";

// The TypeScript submissions service behind the routes a host has, held to the kit's signature cases as the Spring Boot
// example is: the fixture form takes no signature (SUB-14), and its copy takes one under `signing` (PKY-09). The signing
// block says `told`, which is the form's own unless a test makes the two differ.
const servers: Server[] = [];
afterEach(() => {
  while (servers.length > 0) servers.pop()?.close();
});

async function run(
  signing: FormSigningSettings,
  told: FormSigningSettings = signing,
  answered: (status: number, body: unknown) => [number, unknown] = (status, body) => [status, body],
  off?: string
): Promise<{ code: number; out: string; statuses: string[] }> {
  const service = createSubmissionService({
    store: new InMemorySubmissionStore(),
    validator: createKernelValidator(),
    envelopeVerifier: {
      credentials: () => undefined,
      expectedOrigins: ["http://localhost"],
      rpId: "localhost",
      requireUserVerification: false
    }
  });
  await service.register(form() as unknown as FormDefinition);
  await service.register({ ...form(), id: FORM_B } as unknown as FormDefinition, { signing });
  const server = createServer((request, response) => {
    void (async () => {
      const url = new URL(request.url ?? "/", "http://x");
      const chunks: Buffer[] = [];
      for await (const chunk of request) chunks.push(chunk as Buffer);
      const send = (status: number, body: unknown): void => {
        response.writeHead(status, { "Content-Type": "application/json", "Cache-Control": "no-store" });
        response.end(JSON.stringify(body));
      };
      if (url.pathname === "/api/webauthn/passkeys") {
        const block = { scope: "envelope", statement: "", ...told, ready: true, signIn: false };
        return send(200, { passkeys: [], signing: block });
      }
      // What Spring Boot answers where nothing is mapped.
      if (url.pathname === off) return send(404, { status: 404, error: "Not Found", path: off });
      const text = Buffer.concat(chunks).toString();
      try {
        const body = parseStrictJson(text === "" ? "{}" : text);
        if (url.pathname === "/api/submissions") {
          const reply = receiveResponse(await service.receive(parseReceiveRequest(body)));
          return send(...answered(reply.status, reply.body));
        }
        if (url.pathname === "/api/submissions/validate") {
          const reply = validateResponse(await service.validate(parseValidateRequest(body)));
          return send(reply.status, reply.body);
        }
        return send(404, { errors: [{ code: "not_found" }] });
      } catch (error) {
        const refusal = errorResponse(error);
        if (refusal === undefined) return send(500, { errors: [{ code: "server.error" }] });
        return send(...answered(refusal.status, refusal.body));
      }
    })();
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  servers.push(server);
  const dir = mkdtempSync(join(tmpdir(), "datum-host-check-signatures-"));
  let out = "";
  const write = (text: string): void => void (out += text);
  try {
    const code = await runHostCheckCli(
      [
        ...["--endpoint", `http://127.0.0.1:${(server.address() as AddressInfo).port}`, "--out", dir],
        // With a route off the host names no submissions capability: its preflight would stop the run.
        ...["--capabilities", off === undefined ? "submissions,passkeys" : "passkeys", "--signing-form", FORM_B],
        ...["--only", off === undefined ? "SUB-14,PKY-09" : "PKY-09"],
        ...["--person-header", "X-Person=person", "--other-person-header", "X-Person=other"]
      ],
      { stdout: write, stderr: write }
    );
    const report = JSON.parse(readFileSync(join(dir, "report.json"), "utf8")) as HostCheckReport;
    return { code, out, statuses: report.results.map((entry) => `${entry.id}:${entry.status}`) };
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

const STATEMENT = "I confirm that these answers are mine.";

describe("the signature cases against the TypeScript submissions service", () => {
  it.each([
    ["required, over a statement", { mode: "required", statement: STATEMENT }],
    ["optional", { mode: "optional" }],
    ["over the submission alone", { mode: "optional", scope: "submission", statement: STATEMENT }],
    ["over the values alone", { mode: "required", scope: "values" }]
  ] as const)("passes a form whose signature is %s", async (_what, signing) => {
    const result = await run(signing);
    expect(result.statuses, result.out).toEqual(["SUB-14:PASS", "PKY-09:PASS"]);
    expect(result.code).toBe(0);
  });

  it.each([
    ["the form's scope is another", { mode: "required", scope: "values" }, { mode: "required" }],
    ["the form's statement is another", { mode: "required", statement: "Other." }, { mode: "required" }],
    ["the form takes none", { mode: "off" }, { mode: "optional" }],
    ["the form requires none", { mode: "optional" }, { mode: "required" }]
  ] as const)("fails a host whose signing block says otherwise: %s", async (_what, signing, told) => {
    const result = await run(signing, told);
    expect(result.statuses, result.out).toEqual(["SUB-14:PASS", "PKY-09:FAIL"]);
  });

  it.each([
    ["/api/submissions", "the submissions route is off"],
    ["/api/submissions/validate", "the validate route is off"]
  ])("skips PKY-09 where %s is not served", async (route, message) => {
    const result = await run({ mode: "required" }, undefined, undefined, route);
    expect(result.out).toContain(message);
    expect(result.statuses, result.out).toEqual(["PKY-09:SKIP"]);
  });

  it.each([
    ["signature.stale", "another scope: expected HTTP 409"],
    ["signature.unknown", "a passkey nobody has: expected HTTP 422"],
    ["signature.required", "unsigned: expected HTTP 422"]
  ])("fails a host that takes what is %s", async (code, message) => {
    const result = await run({ mode: "required" }, undefined, (status, body) =>
      JSON.stringify(body).includes(code) ? [200, {}] : [status, body]
    );
    expect(result.out).toContain(message);
    expect(result.statuses).toContain("PKY-09:FAIL");
  });
});
