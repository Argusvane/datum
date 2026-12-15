/**
 * The renderer tools' shared refusals (`bad-input`, `too-large`, `cancelled`, `busy`,
 * `timeout`), each thrown as a `ToolRefusal` with the catalogue's exact hint, and the budget
 * race the slow tools run their work under.
 */
import { ToolRefusal, type ToolContext } from "../tool-types.js";
import type { Refusal } from "./coerce.js";
import type { FormAgentHost } from "./host.js";

type Ctx = ToolContext<FormAgentHost>;

export function refuse(refusal: Refusal): never {
  throw new ToolRefusal(refusal.code, refusal.message, refusal.hint, refusal.details);
}

export function badInput(
  problems: Array<{ key: string; expected: string }>,
  message = "The arguments do not fit the tool's schema."
): never {
  throw new ToolRefusal(
    "bad-input",
    message,
    "Fix the arguments listed in details.problems; the tool's inputSchema says what each takes.",
    { problems }
  );
}

export function tooLarge(key: string, limit: number, got: number): never {
  throw new ToolRefusal(
    "too-large",
    `${key} carries ${got} entries, over the ${limit} entry limit.`,
    `Send fewer items per call (at most ${limit} for ${key}) and call again for the rest.`,
    { what: "input", limit, got, key }
  );
}

export function cancelled(stillRunning = false): never {
  const details: Record<string, unknown> = {};
  if (stillRunning) {
    details.stillRunning = true;
  }
  throw new ToolRefusal(
    "cancelled",
    "The call was cancelled.",
    "The call was cancelled. If stillRunning is set the action may still complete; call describe_form before retrying.",
    details
  );
}

export function busySubmission(): never {
  throw new ToolRefusal("busy", "A submission is in flight.", "Wait a moment and call describe_form before retrying.", {
    because: "submission"
  });
}

export function timedOut(afterMs: number, stillRunning: boolean): never {
  throw new ToolRefusal(
    "timeout",
    `The call did not finish within ${afterMs} ms.`,
    "The form is still working. Call describe_form to see where things stand.",
    {
      afterMs,
      stillRunning
    }
  );
}

export function checkSignal(ctx: Ctx, stillRunning = false): void {
  if (ctx.signal.aborted) {
    cancelled(stillRunning);
  }
}

/** Races `work` against a budget; `undefined` when the budget ran out first. */
export async function within<T>(work: Promise<T>, ms: number): Promise<{ value: T } | undefined> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const expiry = new Promise<undefined>((resolve) => {
    timer = setTimeout(() => resolve(undefined), ms);
  });
  try {
    return await Promise.race([work.then((value) => ({ value })), expiry]);
  } finally {
    if (timer !== undefined) {
      clearTimeout(timer);
    }
  }
}
