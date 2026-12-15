package com.argusvane.datum.submissions.service;

import com.argusvane.datum.core.DatumException;
import com.argusvane.datum.submissions.service.SubmissionOutcome.Malformed;
import com.argusvane.datum.submissions.service.SubmissionOutcome.Unavailable;
import org.jspecify.annotations.Nullable;

/**
 * How a step deep in the pipeline ends the call with an outcome: thrown only by the submission service's own code
 * (the service, its reader, its context builder, its server stage), never inside a hook's try block, and caught once
 * in {@code SubmissionService.judged}. No stack trace: it is control flow, not a failure.
 */
final class Stop extends RuntimeException {

    private static final long serialVersionUID = 1L;

    private final transient SubmissionOutcome outcome;

    Stop(SubmissionOutcome outcome) {
        super(null, null, false, false);
        this.outcome = outcome;
    }

    /** The outcome the call ends with. */
    SubmissionOutcome outcome() {
        return outcome;
    }

    static Stop malformed(String reason) {
        return new Stop(new Malformed(reason));
    }

    /** No verdict for a reason the run (or the runtime, a data source, a rule module) gave: its own code and exception. */
    static Stop unavailable(DatumException cause) {
        return new Stop(
                new Unavailable(cause.code(), cause.getMessage() == null ? cause.code() : cause.getMessage(), cause));
    }

    /** No verdict because a hook failed or the outcome lacks what a record is stored under. */
    static Stop validatorUnavailable(String reason, @Nullable Throwable cause) {
        return new Stop(new Unavailable(SubmissionService.VALIDATOR_UNAVAILABLE, reason, cause));
    }
}
