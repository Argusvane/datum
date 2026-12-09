/**
 * The refusals several of the builder's tool bodies raise in the same words. The main agent chunk
 * imports this module, so the lazy bodies reach it there instead of each carrying a copy.
 */
import { ToolRefusal } from "../tool-types.js";

/** What a bad-input refusal lists. */
export interface InputProblem {
  key: string;
  expected: string;
}

/** The registrar's `bad-input` shape, raised by the catalogue for what the schema subset cannot say. */
export function badInput(
  problems: readonly InputProblem[],
  message = "The arguments do not fit the tool's schema."
): ToolRefusal {
  return new ToolRefusal(
    "bad-input",
    message,
    "Fix the arguments listed in details.problems; the tool's inputSchema says what each takes.",
    {
      problems: problems.map((problem) => ({ ...problem }))
    }
  );
}

/** The `too-large { what: "input" }` refusal for a list over its cap. */
export function tooLarge(key: string, limit: number, got: number): ToolRefusal {
  return new ToolRefusal(
    "too-large",
    `${key} carries ${got} entries, over the ${limit} entry limit.`,
    `Send fewer items per call (at most ${limit} for ${key}) and call again for the rest.`,
    {
      what: "input",
      limit,
      got,
      key
    }
  );
}

/** A part of the builder this page leaves out: its feature is off, or (`hidden`) the host hides its workspace. */
export function featureOff(feature: string, hidden?: true): ToolRefusal {
  return new ToolRefusal(
    "feature-off",
    hidden === true ? `The host hides the ${feature} workspace.` : `The ${feature} feature is off in this host.`,
    "This page does not allow that; tell the person instead of retrying.",
    hidden === true ? { feature, hidden: true } : { feature }
  );
}
