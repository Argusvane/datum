import { runSuite as runSuiteStrict, type RunSuiteOptions } from "../../src/run.js";
import { runPdfVectors as runPdfVectorsStrict, type PdfRunOptions } from "../../src/runners/pdf/index.js";

import { machineTimeScale } from "./machine-load.js";

export { machineTimeScale };

/** `runSuite` with the time bounds scaled by {@link machineTimeScale}, unless the options name a scale of their own. */
export function runSuite(options: RunSuiteOptions): ReturnType<typeof runSuiteStrict> {
  return runSuiteStrict({ timeScale: machineTimeScale(), ...options });
}

/** `runPdfVectors` with the time bounds scaled by {@link machineTimeScale}, unless the options name a scale of their own. */
export function runPdfVectors(options: PdfRunOptions): ReturnType<typeof runPdfVectorsStrict> {
  return runPdfVectorsStrict({ timeScale: machineTimeScale(), ...options });
}

/** The CLI flag carrying {@link machineTimeScale}, for a test that spawns the command. */
export function timeScaleArgs(): string[] {
  return ["--time-scale", String(machineTimeScale())];
}
