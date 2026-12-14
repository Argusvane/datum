/**
 * Delivery after acceptance: the submission handlers the host's registry and the installed
 * plugins provide, run in order over the accepted envelope. A handler that throws is isolated:
 * SUBMISSION_HANDLER_FAILED reports it and the submission stays accepted.
 */
import type { CanonicalSubmission } from "../../../core/submission/canonical-submission.js";
import type { SubmissionHandlerDefinition } from "../../../core/submission/submission-handler.js";
import type { SignedSubmissionDocument } from "../../../core/submission/signing.js";
import type { EventBus } from "../../../core/events/event-bus.js";
import { FormEventType } from "../../../core/events/event-types.js";

/** The submission handlers of one runtime, in the order they run. */
export class SubmissionHandlers {
  private readonly handlers: SubmissionHandlerDefinition[] = [];
  private readonly eventBus: EventBus;

  constructor(eventBus: EventBus) {
    this.eventBus = eventBus;
  }

  public add(handlers: readonly SubmissionHandlerDefinition[]): void {
    this.handlers.push(...handlers);
  }

  /** Runs every handler over `submission`; the failures, one per handler that threw. */
  public async run(
    submission: CanonicalSubmission,
    context: { formId: string; modeId: string; signed: SignedSubmissionDocument | undefined }
  ): Promise<Array<{ id: string; message: string }>> {
    const { formId, modeId, signed } = context;
    const handlerErrors: Array<{ id: string; message: string }> = [];
    for (const handler of this.handlers) {
      try {
        await handler.handle(submission, {
          modeId,
          formId,
          ...(signed ? { signed } : {})
        });
      } catch (error) {
        const message = error instanceof Error ? error.message : String(error);
        handlerErrors.push({ id: handler.id, message });
        this.eventBus.publish({
          id: `submission_handler_failed_${handler.id}_${Date.now()}`,
          type: FormEventType.SUBMISSION_HANDLER_FAILED,
          timestamp: Date.now(),
          source: "runtime",
          formId,
          data: { modeId, handlerId: handler.id, message }
        });
      }
    }
    return handlerErrors;
  }
}
