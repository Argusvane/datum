import { readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

import { describe, expect, it } from "vitest";

import { controllerFuzz } from "./controller-fuzz.js";

/**
 * The builder's renames, moves of data, removals and their follow-ups, run through the controller
 * and the shell's follow-ups in seeded random sequences, give the same tree, translations, PDF
 * layouts, journeys, scenarios and change announcements, step by step and byte for byte, as the
 * code before the reference index gave. That code's digests are recorded in
 * `golden/controller-fuzz.json` (written by running this file with `REFERENCE_FUZZ_RECORD` set,
 * on that code, never on the code under test).
 */

export const SEEDS = 150;
export const STEPS = 24;

const GOLDEN = join(dirname(fileURLToPath(import.meta.url)), "golden", "controller-fuzz.json");

/**
 * The extended run (duplicates, languages renamed, PDF layouts and a journey open in their
 * designers with drafts) against the code before its followers moved onto the index:
 * `golden/controller-fuzz-extended.json` was recorded on that code.
 */
const EXTENDED_GOLDEN = join(dirname(fileURLToPath(import.meta.url)), "golden", "controller-fuzz-extended.json");

function matchesGolden(file: string, extended: boolean): void {
  const runs = Array.from({ length: SEEDS }, (_, seed) => controllerFuzz(seed + 1, STEPS, extended));
  if (process.env.REFERENCE_FUZZ_RECORD) {
    writeFileSync(file, JSON.stringify(runs) + "\n");
    return;
  }
  const golden = JSON.parse(readFileSync(file, "utf8")) as string[][];
  runs.forEach((run, at) => {
    const step = run.findIndex((digest, index) => digest !== golden[at]![index]);
    expect(step, `seed ${at + 1} first differs at step ${step}`).toBe(-1);
    expect(run.length, `seed ${at + 1}`).toBe(golden[at]!.length);
  });
}

describe("the controller's rewrites on the reference index", () => {
  it(`match the recorded run of the code before it: ${SEEDS} seeds × ${STEPS} edits`, () => {
    matchesGolden(GOLDEN, false);
  }, 120_000);

  it(`match the recorded run of the code before it with copies, languages and open designers: ${SEEDS} seeds × ${STEPS} edits`, () => {
    matchesGolden(EXTENDED_GOLDEN, true);
  }, 180_000);
});
