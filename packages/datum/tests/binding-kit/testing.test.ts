// @vitest-environment node
// The results a binding's own check script prints and the exit code kit:check reads from it (testing/results.mjs).
import { execFile } from "node:child_process";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { KIT } from "./load.js";

describe("a binding's own check script", () => {
  let dir: string;
  beforeEach(() => {
    dir = mkdtempSync(join(tmpdir(), "kit-testing-"));
  });
  afterEach(() => rmSync(dir, { recursive: true, force: true }));

  const run = (body: string) =>
    new Promise<{ code: number; out: string }>((done) => {
      const file = join(dir, "script.mjs");
      writeFileSync(
        file,
        `import { assert, createResults, eq } from ${JSON.stringify(`file://${join(KIT, "testing", "results.mjs")}`)};
const { check, say, finish } = createResults("demo checks");
${body}
finish();
`
      );
      execFile(process.execPath, [file], (error, stdout) =>
        done({ code: error ? Number(error.code) : 0, out: stdout.toString() })
      );
    });

  it("exits 0 when every check passes, those that await and those that do not", async () => {
    const result = await run(`
      check("plain", () => assert(true, "no"));
      await check("awaits", async () => eq([1], [1], "list"));
      say("NOTE", "N-1", "said");`);
    expect(result.out).toBe("PASS  plain\nPASS  awaits\nNOTE  N-1  said\n\ndemo checks: 2 pass, 0 fail, 1 note\n");
    expect(result.code).toBe(0);
  });

  it.each([
    ["throws", `check("bad", () => eq(1, 2, "count"));`],
    ["rejects", `await check("bad", async () => eq(1, 2, "count"));`]
  ])("exits 1 when one check of several %s, and runs the ones after it", async (_how, bad) => {
    const result = await run(`${bad} check("good", () => undefined);`);
    expect(result.out).toContain("FAIL  bad\n      count: expected 2, got 1");
    expect(result.out).toContain("PASS  good");
    expect(result.out).toContain("demo checks: 1 pass, 1 fail");
    expect(result.code).toBe(1);
  });

  it("exits 1 when nothing ran", async () => {
    expect((await run("")).code).toBe(1);
  });
});
