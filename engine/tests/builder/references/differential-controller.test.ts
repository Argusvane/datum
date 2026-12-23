import { readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

import { describe, expect, it } from "vitest";

import { FRESH_SEED, reportSeedOnFailure, runsOf, seeded, seedFor } from "../../fuzz-seed.js";
import { controllerFuzz, controllerFuzzProblems } from "./controller-fuzz.js";

/**
 * The builder's renames, moves of data, removals and their follow-ups, run through the controller
 * and the shell's follow-ups in seeded random sequences, give the same tree, translations, PDF
 * layouts, journeys, scenarios and change announcements, step by step and byte for byte, as the
 * code before the reference index gave. That code's digests are recorded in
 * `golden/controller-fuzz.json` (written by running this file with `REFERENCE_FUZZ_RECORD` set,
 * on that code, never on the code under test).
 *
 * The goldens fit their recorded seeds only, so with `DATUM_FUZZ_SEED` set (see `../../fuzz-seed.ts`)
 * the comparison is skipped and fresh seeds are held to what holds on any seed instead: a run is
 * the same twice, an edit refuses only with a plain Error (never a TypeError or the like), every
 * step the history holds undone gives back the tree and translations the run started from, and
 * all of them redone again give back the ones it ended on.
 */

export const SEEDS = 150;
export const STEPS = 24;

const GOLDEN = join(dirname(fileURLToPath(import.meta.url)), "golden", "controller-fuzz.json");

/**
 * The extended run (duplicates, languages renamed, PDF layouts and a journey open in their
 * designers with drafts) against the code before its followers moved onto the index:
 * `golden/controller-fuzz-extended.json` was recorded on that code, but for one step. A duplicate's
 * rule that plucks a column of a section copied with it reads the copy's key (masked in the digests,
 * `fixed-kinds.ts`), so it follows a later rename of that key and the rename announces it (seed 23,
 * step 18, `renamed.rules`), where that code named nothing: that step is as the code under test gives it.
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

reportSeedOnFailure(import.meta.url);

describe(seeded("the controller's rewrites on the reference index"), () => {
  it.skipIf(FRESH_SEED)(
    `match the recorded run of the code before it: ${SEEDS} seeds × ${STEPS} edits`,
    () => {
      matchesGolden(GOLDEN, false);
    },
    120_000
  );

  it.skipIf(FRESH_SEED)(
    `match the recorded run of the code before it with copies, languages and open designers: ${SEEDS} seeds × ${STEPS} edits`,
    () => {
      matchesGolden(EXTENDED_GOLDEN, true);
    },
    180_000
  );

  it.runIf(FRESH_SEED)(
    `hold their invariants on fresh seeds: ${runsOf(SEEDS)} seeds × ${STEPS} edits, plain and extended`,
    () => {
      const problems: string[] = [];
      for (let at = 0; at < runsOf(SEEDS); at += 1) {
        const seed = seedFor(at + 1);
        for (const extended of [false, true]) {
          problems.push(
            ...controllerFuzzProblems(seed, STEPS, extended).map(
              (problem) => `controllerFuzz(${seed}, ${STEPS}, ${extended}): ${problem}`
            )
          );
        }
      }
      expect(problems).toEqual([]);
    },
    600_000
  );
});
