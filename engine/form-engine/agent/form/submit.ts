/**
 * The renderer catalogue's `submit`: the person's own submission path, attributed to the agent
 * through its submission events alone, with the page's provenance account attached.
 */
import type { FormEvent } from "../../core/events/event-bus.js";
import { FormEventType } from "../../core/events/event-types.js";
import { resolveLocalizedText } from "../../core/localization/localized-text.js";
import { ToolRefusal, type AgentTool, type ToolData, within } from "../tool-types.js";
import { READ_BUDGET_MS, SUBMIT_BUDGET_MS, HANDLE_PROPERTY, type Input, type FormToolsShared } from "./context.js";
import { ERRORS_CAP, ensureMemo, pageContext, submitInfo } from "./describe.js";
import type { FormAgentHost } from "./host.js";
import { wordErrors } from "./messages.js";
import { cancelled, busySubmission, timedOut, checkSignal } from "./refusals.js";

function refusedByOf(events: readonly FormEvent[]): "validation" | "journey" | "wasm" | "envelope" | "host" {
  for (const event of events) {
    if (event.type === FormEventType.SUBMISSION_BLOCKED_ENVELOPE) {
      return "envelope";
    }
    if (event.type === FormEventType.SUBMISSION_FAILED) {
      const data = event.data as { source?: unknown; reason?: unknown; stage?: unknown } | undefined;
      if (data?.source === "wasm") {
        return "wasm";
      }
      if (data?.source === "journey-server" || data?.reason === "journey-exit") {
        return "journey";
      }
      if (data?.source === "server" || data?.stage === "host" || data?.reason === "signing-provider-missing") {
        return "host";
      }
    }
  }
  return "validation";
}

export function submitTool(shared: FormToolsShared): AgentTool<Input, FormAgentHost> {
  const { host, read, resetJournal, announce, emitAction, provenanceOf } = shared;

  const submit: AgentTool<Input, FormAgentHost> = {
    name: "submit",
    title: "Submit the form",
    description:
      "Send the form, exactly as the person pressing Submit would; only call it when the person asked for the form to be submitted. The form's checks run first and a refusal returns the problems to fix (they are then shown to the person). Refused when the submission must be signed by the person, when the form is not on its last page, when it was already submitted, or while another submission is in progress. The page is told which answers you wrote last; a person who changes such an answer afterwards makes it theirs.",
    annotations: { consequentialHint: true },
    inputSchema: {
      type: "object",
      properties: {
        ...HANDLE_PROPERTY,
        expectedRevision: {
          type: "integer",
          minimum: 1,
          description:
            "Recommended: the revision from your last check or get_answers; refused with code 'stale' if anything changed since, so you never submit answers you have not seen."
        }
      }
    },
    async execute(_input, ctx) {
      const reading = await read(ctx);
      const { runtime, memo, state, pages } = reading;
      const info = submitInfo(
        host,
        runtime,
        memo,
        state,
        pages,
        shared.store.submittedClean ? ctx.revision() : undefined,
        ctx.revision()
      );
      if (info.because !== undefined) {
        throw new ToolRefusal(
          "signature-required",
          "This form's submission is signed by the person, so an assistant cannot submit it.",
          "Fill the form and tell the person it is ready: they must press Submit themselves because the submission is signed.",
          { because: info.because }
        );
      }
      if (state.submission.status === "submitting") {
        busySubmission();
      }
      if (info.how === "exit-page" && pages.view !== undefined) {
        throw new ToolRefusal(
          "exit-page",
          "The form has ended on an exit page.",
          "The form has ended here; read the page's message to the person.",
          {
            page: pages.view.pageId,
            title: pages.current?.title ?? pages.view.pageId
          }
        );
      }
      if (info.how === "not-at-end" && pages.view !== undefined) {
        const remaining = pages.view.path.length - 1 - pages.view.index;
        throw new ToolRefusal(
          "not-at-end",
          `The form is on page ${pages.view.number} of ${pages.view.total}; submit is on the last one.`,
          "Move through the remaining pages with navigate {to:'next'}, then submit.",
          {
            page: pages.view.pageId,
            remaining
          }
        );
      }
      if (info.how === "already-submitted") {
        const details: Record<string, unknown> = {
          submittedAt: state.submission.lastAcceptedAt ?? shared.store.submittedAt ?? Date.now()
        };
        if (state.submission.lastSubmissionId !== undefined) {
          details.submissionId = state.submission.lastSubmissionId;
        }
        throw new ToolRefusal(
          "already-submitted",
          "The form was submitted and nothing changed since.",
          "Do not submit twice; tell the person it went through.",
          details
        );
      }
      checkSignal(ctx);
      const observed: FormEvent[] = [];
      shared.store.submitEvents = observed;
      // The start event fires right before `host.submit()`. Linked to a registrar, it
      // goes through `link.emitAction`, which stamps the handle and the revision and reaches
      // `subscribe()`; a catalogue used without one dispatches the shape it can fill.
      emitAction(
        {
          tool: "submit",
          readOnly: false,
          input: { ..._input },
          outcome: { ok: true, code: "started" },
          durationMs: 0,
          changed: false
        },
        { revision: ctx.revision(), sessionId: ctx.session?.id }
      );
      // The `writing` flag is not held across the await: the bus handler attributes the agent's own
      // SUBMISSION_* events to it through `store.submitEvents`, and a value the person's form commits
      // meanwhile stays the person's.
      let outcome: Awaited<ReturnType<FormAgentHost["submit"]>> | undefined;
      let hookError: unknown;
      // The provenance snapshot is taken before the runtime submits,
      // since the bus handler empties the journal on SUBMISSION_COMPLETED, before `datum-submit`.
      const provenance = provenanceOf("agent");
      try {
        const settled = await within(
          host.submit({ agent: true }, provenance).then(
            (value) => ({ outcome: value }),
            (error: unknown) => ({ error })
          ),
          SUBMIT_BUDGET_MS
        );
        if (settled === undefined) {
          timedOut(SUBMIT_BUDGET_MS, true);
        }
        if ("error" in settled.value) {
          hookError = settled.value.error;
        } else {
          outcome = settled.value.outcome;
        }
      } finally {
        shared.store.submitEvents = undefined;
      }
      if (ctx.signal.aborted) {
        cancelled(true);
      }
      const fresh = await ensureMemo(shared.store.memo, host, runtime, ctx.revision(), READ_BUDGET_MS);
      const freshPages = pageContext(runtime, fresh, runtime.state(), reading.locale);
      if (hookError !== undefined) {
        const message = hookError instanceof Error ? hookError.message : String(hookError);
        // The site's own refusal (a beforeSubmit hook, such as the attestation recipe of
        // attestation) is relayed to the person, never worked around by writing the answer again.
        throw new ToolRefusal(
          "rejected",
          "The form's checks refused the submission.",
          "The site refused the submission with the message in details.errors; tell the person what it says and let them act. Do not change answers to get past it unless the person asks.",
          {
            refusedBy: "host",
            errors: [{ code: "hook", message, severity: "error", source: "custom" }]
          }
        );
      }
      if (outcome === undefined || !outcome.accepted) {
        const errors = outcome?.errors ?? [];
        const details: Record<string, unknown> = {
          refusedBy: refusedByOf(observed),
          errors: wordErrors(errors.slice(0, ERRORS_CAP), fresh, reading.fields.messages, freshPages)
        };
        const deliveryErrors = outcome?.result?.handlerErrors?.length;
        if (deliveryErrors !== undefined && deliveryErrors > 0) {
          details.deliveryErrors = deliveryErrors;
        }
        throw new ToolRefusal(
          "rejected",
          "The form's checks refused the submission.",
          "Fix the listed problems with set_answers and submit again when check {scope:'form'} passes.",
          details
        );
      }
      const after = runtime.state();
      resetJournal();
      shared.store.reshapedAt.clear();
      shared.store.submittedClean = true;
      shared.store.restoreSuperseded = true;
      shared.store.submittedAt = after.submission.lastAcceptedAt ?? Date.now();
      const result: ToolData = { status: "accepted", submittedAt: shared.store.submittedAt, locale: after.locale };
      if (after.submission.lastSubmissionId !== undefined) {
        result.submissionId = after.submission.lastSubmissionId;
      }
      const notice = host.notice?.();
      if (notice !== undefined) {
        const message: Record<string, string> = {};
        const title = resolveLocalizedText(notice.title, after.locale);
        const text = resolveLocalizedText(notice.message, after.locale);
        if (title !== undefined) {
          message.title = title;
        }
        if (text !== undefined) {
          message.text = text;
        }
        if (Object.keys(message).length > 0) {
          result.message = message;
        }
      }
      const deliveryErrors = outcome.result?.handlerErrors?.length;
      if (deliveryErrors !== undefined && deliveryErrors > 0) {
        result.deliveryErrors = deliveryErrors;
      }
      announce(reading.texts("agentSubmitted"));
      return result;
    }
  };

  return submit;
}
