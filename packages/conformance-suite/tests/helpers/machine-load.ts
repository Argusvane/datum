import { availableParallelism, loadavg } from "node:os";

/**
 * How much the suite's time bounds are stretched for this machine right now: the one-minute load average per core,
 * never below 1 and at most 8. An idle machine or a CI runner (a load under its core count) gets 1, so the bounds hold
 * as written; a machine running other builds beside the tests gets more time in proportion, so a vector that took
 * 650 ms against a 500 ms bound while eight other processes shared each core is not reported as a regression. Read
 * when a run starts, so a load that comes and goes is followed run by run.
 */
export function machineTimeScale(): number {
  const perCore = (loadavg()[0] ?? 0) / availableParallelism();
  return Math.min(8, Math.max(1, Math.round(perCore * 10) / 10));
}
