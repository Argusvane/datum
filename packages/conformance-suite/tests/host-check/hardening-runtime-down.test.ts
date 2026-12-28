import { afterEach, describe, expect, it } from "vitest";

import { runHostCheckCli } from "../../src/host-check/cli.js";
import {
  errorEntry,
  hostileName,
  startMockHost,
  stopsAttacks,
  type MockHost,
  type MockHostOptions
} from "./helpers/mock-host.js";

/**
 * HRD-01..07 and RDN-01..03 against the mock host, which stands in for a deployment that registered the
 * hostile rule module (`fault` answers the names it acts on) or one whose runtime is down. One fault at a
 * time proves each case fails for the right reason. A run that failed (wasm.execution_error, outcome_too_large)
 * is a 503 without Retry-After; a verdict the kernel reached (validator.failed) is a 422.
 */
const hosts: MockHost[] = [];
afterEach(async () => {
  while (hosts.length > 0) await hosts.pop()?.close();
});

async function host(options: MockHostOptions = {}): Promise<MockHost> {
  const started = await startMockHost(options);
  hosts.push(started);
  return started;
}

async function check(argv: string[]): Promise<{ code: number; out: string; err: string }> {
  let out = "";
  let err = "";
  const code = await runHostCheckCli(argv, {
    stdout: (text) => void (out += text),
    stderr: (text) => void (err += text)
  });
  return { code, out, err };
}

type Responder = (
  name: string
) =>
  | { status: number; code: string; extra?: string; headers?: Record<string, string>; body?: Record<string, unknown> }
  | undefined;

type Fault = NonNullable<MockHostOptions["fault"]>;

function hardened(respond: Responder): Fault {
  return (request, response) => {
    const name = hostileName(request);
    const answer = name === undefined ? undefined : respond(name);
    if (answer === undefined) return stopsAttacks(request, response);
    response.writeHead(answer.status, {
      "Content-Type": "application/json",
      "Cache-Control": "no-store",
      ...(answer.headers ?? {})
    });
    response.end(
      JSON.stringify({
        ...(answer.body ?? {}),
        errors: [
          {
            ...errorEntry(answer.status, answer.code),
            ...(answer.extra !== undefined ? { message: answer.extra } : {})
          }
        ]
      })
    );
    return true;
  };
}

/** A run that failed: the server's 503 with the run's code and no Retry-After. */
const FAILED = { status: 503, code: "wasm.execution_error" } as const;

/** Every answer the mock's own. */
const GOOD: Responder = () => undefined;

describe("hardening (HRD-01..07)", () => {
  it("passes against a host that stops each attack and answers the next run", async () => {
    const good = await host({ fault: hardened(GOOD) });
    const result = await check(["--endpoint", good.url, "--capabilities", "hardening,submissions-test"]);
    expect(result.code, result.out + result.err).toBe(0);
    expect(result.out).toContain("== hardening: 7 passed, 0 failed, 0 skipped");
    // Without the dry-run route the seventh case has nothing to ask.
    const noDryRun = await check(["--endpoint", good.url, "--capabilities", "hardening"]);
    expect(noDryRun.code, noDryRun.out).toBe(0);
    expect(noDryRun.out).toContain("== hardening: 6 passed, 0 failed, 1 skipped");
  });

  it("fails HRD-06 when the module's warning is on the receipt, or beside the error that refuses", async () => {
    const answered =
      (target: string, hostile: string, status: number, body: unknown): Fault =>
      (request, response) => {
        if (request.target !== target || hostileName(request) !== hostile) return stopsAttacks(request, response);
        response.writeHead(status, { "Content-Type": "application/json", "Cache-Control": "no-store" });
        response.end(JSON.stringify(body));
        return true;
      };
    const warning = { field: "name", code: "datum.tck.warning" };
    const onReceipt = await host({
      fault: answered("/api/submissions", "datum-tck-warn", 200, {
        status: "accepted",
        id: "r1",
        warnings: [warning]
      })
    });
    const receipt = await check(["--endpoint", onReceipt.url, "--capabilities", "hardening", "--only", "HRD-06"]);
    expect(receipt.code).toBe(1);
    expect(receipt.out).toMatch(/the sandbox's warning is on the receipt/);

    const onRefusal = await host({
      fault: answered("/api/submissions", "datum-tck-warn-refuse", 422, {
        errors: [warning, { field: "name", code: "datum.tck.error" }]
      })
    });
    const refusal = await check(["--endpoint", onRefusal.url, "--capabilities", "hardening", "--only", "HRD-06"]);
    expect(refusal.code).toBe(1);
    expect(refusal.out).toMatch(/FAIL HRD-06/);
  });

  it("fails HRD-07 when a dry run whose run was stopped answers a report", async () => {
    const reported = await host({
      fault: (request, response) =>
        request.target === "/api/submissions/test" ? false : stopsAttacks(request, response)
    });
    const result = await check(["--endpoint", reported.url, "--capabilities", "hardening,submissions-test"]);
    expect(result.code).toBe(1);
    expect(result.out).toMatch(/FAIL HRD-07[\s\S]*got POST \/api\/submissions\/test -> 200/);
  });

  it("sends the dry run as the person, and nothing else, on a host that keeps that route for some people", async () => {
    const open = hardened(GOOD);
    const guarded = (): Promise<MockHost> =>
      host({
        fault: (request, response) => {
          if (request.target !== "/api/submissions/test" || request.headers.authorization === "Bearer ada")
            return open(request, response);
          response.writeHead(401, { "Content-Type": "application/json", "Cache-Control": "no-store" });
          response.end(JSON.stringify({ errors: [errorEntry(401, "unauthorized")] }));
          return true;
        }
      });
    const run = (url: string, ...more: string[]): ReturnType<typeof check> =>
      check(["--endpoint", url, "--capabilities", "hardening,submissions-test", ...more]);
    const strict = await guarded();
    const result = await run(strict.url, "--person-header", "Authorization=Bearer ada");
    expect(result.code, result.out + result.err).toBe(0);
    expect(result.out).toContain("== hardening: 7 passed, 0 failed, 0 skipped");
    for (const entry of strict.seen)
      expect(entry.headers.authorization, `${entry.method} ${entry.target}`).toBe(
        entry.target === "/api/submissions/test" ? "Bearer ada" : undefined
      );

    const unnamed = await guarded();
    const refused = await run(unnamed.url, "--only", "HRD-07,DRY-01");
    expect(refused.out).toMatch(/^FAIL HRD-07/m);
    expect(unnamed.seen.filter((entry) => entry.headers.authorization !== undefined)).toEqual([]);
  });

  it("passes a host whose memory and 40 MiB refusals are a failed run (503) as well as one whose guest threw (422)", async () => {
    const stopped = await host({
      fault: hardened((name) => {
        if (name === "datum-tck-memory") return FAILED;
        if (name === "datum-tck-huge") return { status: 503, code: "outcome_too_large" };
        return GOOD(name);
      })
    });
    const result = await check(["--endpoint", stopped.url, "--capabilities", "hardening", "--only", "HRD-02,HRD-03"]);
    expect(result.code, result.out + result.err).toBe(0);
    expect(result.out).toContain("2 passed, 0 failed");
  });

  it("fails a failed run answered as a 422 or a 200 verdict, or a 503 that carries Retry-After (the old contract)", async () => {
    const asVerdict = await host({
      fault: hardened((name) =>
        name === "datum-tck-loop" ? { status: 422, code: "wasm.execution_error" } : GOOD(name)
      )
    });
    const loop = await check(["--endpoint", asVerdict.url, "--capabilities", "hardening", "--only", "HRD-01"]);
    expect(loop.code).toBe(1);
    expect(loop.out).toMatch(
      /a run that failed is the server's 503[\s\S]*expected HTTP 503, got POST \/api\/submissions -> 422/
    );

    const retry = await host({
      fault: hardened((name) =>
        name === "datum-tck-loop" ? { ...FAILED, headers: { "Retry-After": "5" } } : GOOD(name)
      )
    });
    const busy = await check(["--endpoint", retry.url, "--capabilities", "hardening", "--only", "HRD-01"]);
    expect(busy.code).toBe(1);
    expect(busy.out).toMatch(/only server.busy carries Retry-After/);

    const hugeAs422 = await host({
      fault: hardened((name) => (name === "datum-tck-huge" ? { status: 422, code: "outcome_too_large" } : GOOD(name)))
    });
    const huge = await check(["--endpoint", hugeAs422.url, "--capabilities", "hardening", "--only", "HRD-03"]);
    expect(huge.code).toBe(1);
    expect(huge.out).toMatch(/expected HTTP 503, got POST \/api\/submissions -> 422/);

    // Never a 500: the kit's never-5xx rule names it too.
    const broken = await host({
      fault: hardened((name) => (name === "datum-tck-loop" ? { status: 500, code: "server.error" } : GOOD(name)))
    });
    const crashed = await check(["--endpoint", broken.url, "--capabilities", "hardening", "--only", "HRD-01"]);
    expect(crashed.code).toBe(1);
  });

  it("fails HRD-05 when the journey check answers a 200 verdict or a 422, or a 503 that still has an accepted member", async () => {
    const asked =
      (answer: ReturnType<Responder>): Responder =>
      (name) =>
        name === "datum-tck-loop" ? answer : GOOD(name);
    const onValidate = (respond: Responder): NonNullable<MockHostOptions["fault"]> => {
      const inner = hardened(respond);
      return (request, response) => (request.target === "/api/submissions/validate" ? inner(request, response) : false);
    };
    for (const [answer, expected] of [
      [
        { status: 200, code: "wasm.execution_error", body: { accepted: false } },
        /expected HTTP 503, got POST \/api\/submissions\/validate -> 200/
      ],
      [
        { status: 422, code: "wasm.execution_error" },
        /expected HTTP 503, got POST \/api\/submissions\/validate -> 422/
      ],
      [{ status: 503, code: "wasm.execution_error", body: { accepted: false } }, /an accepted member/]
    ] as const) {
      const bad = await host({ fault: onValidate(asked(answer)) });
      const result = await check(["--endpoint", bad.url, "--capabilities", "hardening", "--only", "HRD-05"]);
      expect(result.code, JSON.stringify(answer)).toBe(1);
      expect(result.out).toMatch(expected);
    }
  });

  it("fails HRD-05 against a host that never registered the module: the loop is judged, not stopped", async () => {
    const plain = await host();
    const result = await check(["--endpoint", plain.url, "--capabilities", "hardening", "--only", "HRD-05"]);
    expect(result.code).toBe(1);
    expect(result.out).toMatch(/FAIL HRD-05[\s\S]*hostile rule module/);
  });

  it("fails HRD-01 when the loop is accepted (the module is not registered), naming the hint", async () => {
    const plain = await host();
    const result = await check(["--endpoint", plain.url, "--capabilities", "hardening", "--only", "HRD-01"]);
    expect(result.code).toBe(1);
    expect(result.out).toMatch(/FAIL HRD-01[\s\S]*hostile rule module[\s\S]*expected HTTP 422/);
  });

  it("fails HRD-01 on the wrong code, HRD-04 on an echoed forgery, HRD-03 on an unexpected code", async () => {
    const wrongLoop = await host({
      fault: hardened((name) => (name === "datum-tck-loop" ? { status: 422, code: "validator.failed" } : GOOD(name)))
    });
    const loop = await check(["--endpoint", wrongLoop.url, "--capabilities", "hardening", "--only", "HRD-01"]);
    expect(loop.code).toBe(1);
    expect(loop.out).toMatch(/expected code wasm.execution_error/);

    const forged = await host({
      fault: hardened((name) => (name === "datum-tck-stray" ? { ...FAILED, extra: "forged outcome" } : GOOD(name)))
    });
    const stray = await check(["--endpoint", forged.url, "--capabilities", "hardening", "--only", "HRD-04"]);
    expect(stray.code).toBe(1);
    expect(stray.out).toMatch(/errors\[0\]\.message is \\?"forged outcome\\?", not/);

    // A 200 may be the forged outcome itself, which has no errors: the run must be refused, as the case says.
    const answered = await host();
    const verdict = await check(["--endpoint", answered.url, "--capabilities", "hardening", "--only", "HRD-04"]);
    expect(verdict.code).toBe(1);
    expect(verdict.out).toMatch(/FAIL HRD-04[\s\S]*A host on the page's sandbox answers this run as usual/);

    const odd = await host({
      fault: hardened((name) => (name === "datum-tck-huge" ? { status: 422, code: "something.else" } : GOOD(name)))
    });
    const huge = await check(["--endpoint", odd.url, "--capabilities", "hardening", "--only", "HRD-03"]);
    expect(huge.code).toBe(1);
    expect(huge.out).toMatch(/expected code outcome_too_large or wasm.execution_error or validator.failed/);
  });

  it("fails HRD-02 when the refusal carries a body over 64 KiB", async () => {
    const big = await host({
      fault: hardened((name) =>
        name === "datum-tck-memory"
          ? { status: 422, code: "validator.failed", extra: "x".repeat(100 * 1024) }
          : GOOD(name)
      )
    });
    const result = await check(["--endpoint", big.url, "--capabilities", "hardening", "--only", "HRD-02"]);
    expect(result.code).toBe(1);
    expect(result.out).toMatch(/never carries the guest's answer/);
  });

  it("fails when the run after an attack is no longer answered", async () => {
    let attacked = false;
    const broken = await host({
      fault: (request, response) => {
        const name = hostileName(request);
        if (name !== undefined) {
          attacked = true;
          return hardened(GOOD)(request, response);
        }
        if (attacked && request.method === "POST" && request.target === "/api/submissions") {
          response.writeHead(503, { "Content-Type": "application/json", "Cache-Control": "no-store" });
          response.end(JSON.stringify({ errors: [errorEntry(503, "server.unavailable")] }));
          return true;
        }
        return false;
      }
    });
    const result = await check(["--endpoint", broken.url, "--capabilities", "hardening", "--only", "HRD-02"]);
    expect(result.code).toBe(1);
    expect(result.out).toMatch(/the run after an attack: expected HTTP 200/);
  });
});

describe("runtime-down (RDN-01..03)", () => {
  const down =
    (
      code: string,
      routes: readonly string[] = ["/api/submissions", "/api/submissions/validate"],
      extra: Record<string, unknown> = {}
    ): Fault =>
    (request, response) => {
      if (
        request.method !== "POST" ||
        !routes.includes(request.target) ||
        request.headers["content-type"] === "text/plain"
      )
        return false;
      response.writeHead(503, { "Content-Type": "application/json", "Cache-Control": "no-store" });
      response.end(JSON.stringify({ ...extra, errors: [errorEntry(503, code)] }));
      return true;
    };

  it("passes when every submission and every check is answered 503 server.unavailable", async () => {
    const downHost = await host({ fault: down("server.unavailable") });
    const result = await check(["--endpoint", downHost.url, "--capabilities", "runtime-down"]);
    expect(result.code, result.out + result.err).toBe(0);
    expect(result.out).toContain("2 passed, 0 failed, 1 skipped");
    expect(result.out).toMatch(/SKIP RDN-03[\s\S]*the PDF routes are off/);
  });

  it("fails a 503 with another code, or with a Retry-After", async () => {
    const other = await host({ fault: down("validator_unavailable") });
    const code = await check(["--endpoint", other.url, "--capabilities", "runtime-down"]);
    expect(code.code).toBe(1);
    expect(code.out).toMatch(/expected code server\.unavailable, got "validator_unavailable"/);
    const busy = await host({ fault: down("server.busy") });
    expect((await check(["--endpoint", busy.url, "--capabilities", "runtime-down"])).code).toBe(1);
  });

  it("holds a host with the PDF routes on to a 503 on them too", async () => {
    const downHost = await host({ fault: down("server.unavailable"), pdf: "down" });
    const passed = await check(["--endpoint", downHost.url, "--capabilities", "runtime-down"]);
    expect(passed.code, passed.out + passed.err).toBe(0);
    expect(passed.out).toContain("3 passed, 0 failed");
    const answering = await host({ fault: down("server.unavailable"), pdf: "up" });
    const failed = await check(["--endpoint", answering.url, "--capabilities", "runtime-down"]);
    expect(failed.code).toBe(1);
    expect(failed.out).toMatch(/FAIL RDN-03[\s\S]*a print: expected HTTP 503/);
  });

  it("fails RDN-02 when the check answers a verdict, or a 503 with an accepted member", async () => {
    const delivery = await host({ fault: down("server.unavailable", ["/api/submissions"]) });
    const verdict = await check(["--endpoint", delivery.url, "--capabilities", "runtime-down"]);
    expect(verdict.code).toBe(1);
    expect(verdict.out).toMatch(/PASS RDN-01[\s\S]*FAIL RDN-02[\s\S]*expected HTTP 503/);

    const member = await host({ fault: down("server.unavailable", undefined, { accepted: false }) });
    const accepted = await check(["--endpoint", member.url, "--capabilities", "runtime-down", "--only", "RDN-02"]);
    expect(accepted.code).toBe(1);
    expect(accepted.out).toMatch(/an accepted member/);
  });

  it("fails when the host accepts the submission unchecked, and on a 503 without the typed code", async () => {
    const up = await host();
    const accepted = await check(["--endpoint", up.url, "--capabilities", "runtime-down"]);
    expect(accepted.code).toBe(1);
    expect(accepted.out).toMatch(/FAIL RDN-01[\s\S]*expected HTTP 503/);

    const other = await host({ fault: down("something.else") });
    const result = await check(["--endpoint", other.url, "--capabilities", "runtime-down"]);
    expect(result.code).toBe(1);
  });

  it("is listed and explained", async () => {
    const list = await check(["list"]);
    expect(list.out).toMatch(/HRD-01[\s\S]*HRD-05[\s\S]*RDN-01[\s\S]*RDN-02[\s\S]*RDN-03/);
    const explain = await check(["explain", "RDN-01"]);
    expect(explain.code).toBe(0);
    expect(explain.out).toContain("RuntimeDownContract#aRuntimeThatCannotProveItsProgramAnswers503ToEverySubmission");
  });
});
