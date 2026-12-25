import { randomUUID } from "node:crypto";

import { environment } from "../run.js";
import type { EndpointRun } from "../runners/endpoint/endpoint-runner.js";
import type { BuilderRun } from "../runners/endpoint/profiles/builder-lifecycle.js";
import type { PdfRunOutput } from "../runners/pdf/pdf-runner.js";
import { VECTORS } from "../vectors/index.js";
import { SUITE_NAME, SUITE_VERSION, VECTOR_SET_ID } from "../version.js";
import { redactArgv } from "./json.js";
import { decideVerdict, summarize, type Report, type RunnerName, type VectorResult } from "./model.js";

export interface RunnerReportContext {
  failOn: "fail" | "warn";
  gate: "release" | "full";
  argv: readonly string[];
  startedAt: Date;
  startedMs: number;
  /** The catalogue the run used (the vector count in the report). */
  vectorCount?: number;
}

type Sections = Pick<Report, RunnerName>;

/** Every runner's section, in the report's key order. */
const SECTIONS = Object.keys({
  program: true,
  endpoint: true,
  builder: true,
  parity: true,
  pdf: true
} satisfies Record<RunnerName, true>) as RunnerName[];

/**
 * The report of one runner's run: on its own, or merged into the report of the runners before it, so
 * one file carries every runner's section and results. The verdict is recomputed over all the
 * results; a program that did not start, the reasons the run gives and the reasons the report before
 * it was INCONCLUSIVE for make it INCONCLUSIVE (a FAIL still outranks that).
 */
function withRunner<Name extends RunnerName>(
  base: Report | undefined,
  mode: Name,
  run: { results: readonly VectorResult[]; inconclusive: readonly string[]; section: NonNullable<Report[Name]> },
  context: RunnerReportContext
): Report {
  const results = [...(base?.results ?? []), ...run.results];
  const startupError = base?.program?.startupError ?? null;
  const decision = decideVerdict(results, {
    failOn: context.failOn,
    inconclusive: [
      ...(startupError !== null ? [`the program did not start: ${startupError}`] : []),
      ...(base?.verdict === "INCONCLUSIVE" ? base.reasons : []),
      ...run.inconclusive
    ]
  });
  const held: Sections = { ...base, [mode]: run.section };
  return {
    schemaVersion: 1,
    suite: base?.suite ?? {
      name: SUITE_NAME,
      version: SUITE_VERSION,
      vectorSet: VECTOR_SET_ID,
      vectorCount: context.vectorCount ?? VECTORS.length
    },
    run: {
      id: base?.run.id ?? randomUUID(),
      startedAt: base?.run.startedAt ?? context.startedAt.toISOString(),
      finishedAt: new Date().toISOString(),
      durationMs: Math.round(performance.now() - context.startedMs),
      modes: [...(base?.run.modes ?? []), mode],
      gate: context.gate,
      argv: base?.run.argv ?? redactArgv(context.argv)
    },
    environment: base?.environment ?? environment(),
    ...(Object.fromEntries(
      SECTIONS.filter((name) => held[name] !== undefined).map((name) => [name, held[name]])
    ) as Sections),
    summary: summarize(results),
    verdict: decision.verdict,
    reasons: decision.reasons,
    results
  };
}

/** The report with an endpoint run in it: a preflight that failed, a run that was rate limited out and writes that were refused make it INCONCLUSIVE. */
export const withEndpoint = (base: Report | undefined, run: EndpointRun, context: RunnerReportContext): Report =>
  withRunner(base, "endpoint", { ...run, section: run.endpoint }, context);

/** The report with a builder run in it: a form that could not be made, a budget that ran out and a cleanup that is incomplete make it INCONCLUSIVE. */
export const withBuilder = (base: Report | undefined, run: BuilderRun, context: RunnerReportContext): Report =>
  withRunner(base, "builder", { ...run, section: run.builder }, context);

/** The report with a PDF run in it. */
export const withPdf = (base: Report | undefined, run: PdfRunOutput, context: RunnerReportContext): Report =>
  withRunner(
    base,
    "pdf",
    {
      results: run.results,
      inconclusive: run.results.some((result) => result.status === "ERROR") ? ["the PDF program did not start"] : [],
      section: run.report
    },
    context
  );
