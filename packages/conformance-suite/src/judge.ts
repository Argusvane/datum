import { describe, evaluate, type CustomPredicate, type Expectation, type PredicateEnv } from "./predicates.js";
import type { Observation } from "./observation.js";
import type { ResultStatus } from "./report/model.js";
import type { Gate } from "./vectors/schema.js";

export interface Judgement {
  pass: boolean;
  warn: boolean;
  reason: string;
}

/** One expectation against one observation, plus the wall-clock bound (a hang is a FAIL). */
export function judge(
  expect: Expectation,
  observation: Observation,
  env: PredicateEnv,
  limitMs: number | null
): Judgement {
  const result = evaluate(expect, observation, env);
  if (!result.pass) {
    return { pass: false, warn: false, reason: result.reason };
  }
  if (limitMs !== null && env.elapsedMs !== undefined && env.elapsedMs > limitMs) {
    return { pass: false, warn: false, reason: `took ${Math.round(env.elapsedMs)} ms, over the ${limitMs} ms bound` };
  }
  return { pass: true, warn: result.warn === true, reason: result.reason };
}

/**
 * A wall-clock bound stretched by a time scale (`--time-scale`), kept to a thousandth of a millisecond so a report
 * reads 1575 ms rather than 1575.0000000000002.
 */
export function scaleBound(limitMs: number, timeScale: number): number {
  return timeScale === 1 ? limitMs : Math.round(limitMs * timeScale * 1000) / 1000;
}

/** The gate semantics: enforced FAILs fail; advisory FAILs warn; pending FAILs are XFAIL and passes XPASS. */
export function statusFor(judgement: Pick<Judgement, "pass" | "warn">, gate: Gate): ResultStatus {
  switch (gate.status) {
    case "enforced":
      if (!judgement.pass) return "FAIL";
      return judgement.warn ? "WARN" : "PASS";
    case "advisory":
      if (!judgement.pass) return "WARN";
      return judgement.warn ? "WARN" : "PASS";
    case "pending":
      return judgement.pass ? "XPASS" : "XFAIL";
  }
}

export function expectedText(expect: Expectation, customs: Record<string, CustomPredicate>): string {
  return describe(expect, customs);
}
