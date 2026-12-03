/**
 * The seed of the engine's seeded fuzz and differential suites.
 *
 * Unset, every suite runs on the fixed seeds it always has, so the normal run, its timing and the
 * recorded goldens stay as they are. `DATUM_FUZZ_SEED` (a whole number) moves every suite onto
 * fresh seeds drawn from it, and `DATUM_FUZZ_RUNS` (a whole number, 1 by default) multiplies how
 * many cases each suite generates. The nightly fuzz job in CI sets both; a failure there names
 * its seed, and the same two variables reproduce it locally.
 */
import { beforeEach } from "vitest";

function wholeNumber(name: string): number | undefined {
  const raw = process.env[name]?.trim();
  if (raw === undefined || raw === "") {
    return undefined;
  }
  const value = Number(raw);
  if (!Number.isSafeInteger(value) || value < 0) {
    throw new Error(`${name} must be a whole number, not ${JSON.stringify(raw)}`);
  }
  return value;
}

/** `DATUM_FUZZ_SEED`, or undefined for the fixed seeds. */
export const FUZZ_SEED = wholeNumber("DATUM_FUZZ_SEED");

/** `DATUM_FUZZ_RUNS`: how many times over each suite's count of generated cases runs. */
export const FUZZ_RUNS = Math.max(1, wholeNumber("DATUM_FUZZ_RUNS") ?? 1);

/**
 * What a suite adds to each of its fixed seeds: 0 unset, otherwise a number spread from
 * `DATUM_FUZZ_SEED` (so seeds 1 and 2 share no generated case) and below 2^28, so a suite that
 * multiplies its seed by a prime still has an exact integer.
 */
export const SEED_OFFSET = FUZZ_SEED === undefined ? 0 : spread(FUZZ_SEED);

function spread(seed: number): number {
  let h = (seed ^ Math.floor(seed / 4294967296)) >>> 0;
  h = Math.imul(h ^ (h >>> 16), 0x45d9f3b) >>> 0;
  h = Math.imul(h ^ (h >>> 16), 0x45d9f3b) >>> 0;
  h = (h ^ (h >>> 16)) >>> 0;
  return h & 0x0fffffff || 1;
}

/** A suite's fixed seed `fixed`, moved by the offset (`fixed` itself when no seed is set). */
export function seedFor(fixed: number): number {
  return (fixed + SEED_OFFSET) >>> 0;
}

/** A suite's count of generated cases, times `DATUM_FUZZ_RUNS`. */
export function runsOf(count: number): number {
  return count * FUZZ_RUNS;
}

/** Whether a seed is set: a suite compared with recorded goldens switches to its invariants then. */
export const FRESH_SEED = FUZZ_SEED !== undefined;

/** The command that runs `file` (under `engine/`) again as this run did. */
export function reproduceCommand(file: string): string {
  const variables = [
    FUZZ_SEED === undefined ? "" : `DATUM_FUZZ_SEED=${FUZZ_SEED}`,
    FUZZ_RUNS > 1 ? `DATUM_FUZZ_RUNS=${FUZZ_RUNS}` : ""
  ]
    .filter(Boolean)
    .join(" ");
  return `${variables}${variables ? " " : ""}npx vitest run ${file}${FUZZ_RUNS > 1 ? " --testTimeout=0" : ""}`;
}

/** `title` with the seed it runs on, when one is set, so a failure's name carries it. */
export function seeded(title: string): string {
  return FUZZ_SEED === undefined
    ? title
    : `${title} [DATUM_FUZZ_SEED=${FUZZ_SEED}${FUZZ_RUNS > 1 ? ` DATUM_FUZZ_RUNS=${FUZZ_RUNS}` : ""}]`;
}

/**
 * Prints the seed and the command that reproduces it beside every failing test of the calling
 * file, when a seed is set (on the fixed seeds the plain run reproduces). `meta` is the file's
 * `import.meta.url`.
 */
export function reportSeedOnFailure(meta: string): void {
  if (FUZZ_SEED === undefined && FUZZ_RUNS === 1) {
    return;
  }
  const file = `tests/${decodeURIComponent(new URL(meta).pathname).split("/engine/tests/").pop()}`;
  beforeEach(({ onTestFailed }) => {
    onTestFailed(() => {
      console.error(
        `Seeded run failed: DATUM_FUZZ_SEED=${FUZZ_SEED ?? "unset"} DATUM_FUZZ_RUNS=${FUZZ_RUNS}. Reproduce from engine/: ${reproduceCommand(file)}`
      );
    });
  });
}
