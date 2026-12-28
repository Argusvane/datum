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

/** `no-ui`: the builder runs without a page. `lacks` completes "This builder has no …". */
export function noUi(lacks: string, hint = "This builder runs without its page; nothing can be shown."): ToolRefusal {
  return new ToolRefusal("no-ui", `This builder has no ${lacks}.`, hint, {});
}

/** `chunk-unavailable`: a lazy file of the builder that is still on its way, or did not arrive. */
export function chunkUnavailable(
  what: string,
  state: "loading" | "failed",
  part = "That part of the builder"
): ToolRefusal {
  return state === "loading"
    ? new ToolRefusal(
        "chunk-unavailable",
        `${part} is still loading.`,
        "That part of the builder is still loading; call again in a moment.",
        { what, state }
      )
    : new ToolRefusal(
        "chunk-unavailable",
        `${part} could not be loaded.`,
        "Try once more; if it fails again the host removed that file: tell the person.",
        { what, state }
      );
}

/** `timeout`: the call gave up waiting and the work goes on. `hint` says where to look for its end. */
export function timedOut(afterMs: number, hint: string): ToolRefusal {
  return new ToolRefusal("timeout", `The call did not finish within ${afterMs} ms.`, hint, {
    afterMs,
    stillRunning: true
  });
}

/** `cancelled` when the caller's signal fired before the tool did its work. */
export function cancelledBefore(what: "changed" | "was read" | "was saved", hint: string): ToolRefusal {
  return new ToolRefusal("cancelled", `The call was cancelled before anything ${what}.`, hint, {});
}

/** `refused`: the builder itself said no, in `message`. */
export function refused(
  message: string,
  hint = "Read message; it names the component and the reason. Call get_form if unsure."
): ToolRefusal {
  return new ToolRefusal("refused", message, hint, { message });
}

/** `refused` with the builder's message cut to 300 characters: a designer's or a language's may be long. */
export function refusedInBrief(message: string, hint?: string): ToolRefusal {
  return refused(message.length > 300 ? `${message.slice(0, 299)}…` : message, hint);
}
