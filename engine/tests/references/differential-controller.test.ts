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
 * `golden/controller-fuzz.json` (written by running this file with `REFERENCE_FUZZ_RECORD` set).
 */

export const SEEDS = 150;
export const STEPS = 24;

const GOLDEN = join(dirname(fileURLToPath(import.meta.url)), "golden", "controller-fuzz.json");

describe("the controller's rewrites on the reference index", () => {
  it(`match the recorded run of the code before it: ${SEEDS} seeds × ${STEPS} edits`, () => {
    const runs = Array.from({ length: SEEDS }, (_, seed) => controllerFuzz(seed + 1, STEPS));
    if (process.env.REFERENCE_FUZZ_RECORD) {
      writeFileSync(GOLDEN, JSON.stringify(runs) + "\n");
      return;
    }
    const golden = JSON.parse(readFileSync(GOLDEN, "utf8")) as string[][];
    runs.forEach((run, at) => {
      const step = run.findIndex((digest, index) => digest !== golden[at]![index]);
      expect(step, `seed ${at + 1} first differs at step ${step}`).toBe(-1);
      expect(run.length, `seed ${at + 1}`).toBe(golden[at]!.length);
    });
  }, 120_000);
});
