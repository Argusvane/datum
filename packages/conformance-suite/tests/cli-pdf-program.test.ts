import { execFileSync, spawnSync } from "node:child_process";
import { join } from "node:path";

import { describe, expect, it } from "vitest";

import type { Report } from "../src/report/model.js";
import { PACKAGE_ROOT, REPO_ROOT } from "./helpers/paths.js";
import { hasPdfProgram, PDF_PROGRAM_PATH } from "./helpers/pdf-programs.js";

// vitest gives an imported CommonJS module every named export; plain Node 22 does not, so only a spawn of the bundle
// shows whether the PDF runner can load pdf-lib under the Node it runs on.
describe.skipIf(!hasPdfProgram())("the built bundle, spawned on the kernel's PDF program", () => {
  it("inspects PDF output with pdf-lib from the bundle: OUT-03 and OUT-10 pass against the kernel's program", () => {
    execFileSync(process.execPath, [join(PACKAGE_ROOT, "scripts", "build-cli.mjs")], {
      cwd: PACKAGE_ROOT,
      stdio: "pipe"
    });
    const run = spawnSync(
      process.execPath,
      [
        join(PACKAGE_ROOT, "bin", "datum-security-check.mjs"),
        ...["--pdf-program", PDF_PROGRAM_PATH, "--only", "OUT-03,OUT-10", "--format", "json", "--out", "-"]
      ],
      { cwd: REPO_ROOT, encoding: "utf8", timeout: 300_000, maxBuffer: 64 * 1024 * 1024 }
    );
    const report = JSON.parse(run.stdout) as Report;
    for (const id of ["OUT-03", "OUT-10"]) {
      const row = report.results.find((result) => result.id === id);
      expect(row?.status, `${id}: ${row?.notes}`).toBe("PASS");
    }
    expect(run.status, run.stderr).toBe(0);
  }, 360_000);
});
