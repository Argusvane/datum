package com.argusvane.datum.submissions.service;

import com.argusvane.datum.submissions.spi.CandidateSubmission;
import com.argusvane.datum.submissions.spi.SubmissionError;
import com.argusvane.datum.submissions.spi.SubmissionValidator;
import com.argusvane.datum.submissions.spi.ValidatorResult;
import java.util.ArrayList;
import java.util.List;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;

/**
 * The server stage: the application's {@link SubmissionValidator}s, in order, over the values the sandbox judged.
 * Their errors block, their warnings never do, and every finding is marked as the server's. A validator that throws
 * (anything short of the JVM failing) ends the call with {@code validator_unavailable} ({@link Stop}); an
 * {@link Error} is not caught and reaches the caller.
 */
final class ServerStage {

    /** The service's logger, which operators already filter on. */
    private static final Logger LOG = LoggerFactory.getLogger(SubmissionService.class);

    private final List<SubmissionValidator> validators;

    ServerStage(List<SubmissionValidator> validators) {
        this.validators = validators;
    }

    /**
     * Every validator in order: errors as blocking, warnings as warnings, each marked as the server's.
     *
     * @param logFailures whether a validator that throws is logged (not for a dry run's)
     */
    List<SubmissionError> judge(CandidateSubmission candidate, boolean logFailures, String formKey) {
        List<SubmissionError> found = new ArrayList<>();
        for (SubmissionValidator validator : validators) {
            ValidatorResult result;
            try {
                result = validator.validate(candidate);
            } catch (Exception e) {
                // An exception is validator_unavailable; an Error is not caught and reaches the caller.
                if (logFailures) {
                    LOG.error("The server stage for {} threw: {}", formKey, e.getMessage(), e);
                }
                throw Stop.validatorUnavailable("A server validator threw.", e);
            }
            if (result == null) {
                continue;
            }
            for (SubmissionError error : result.errors()) {
                found.add(new SubmissionError(
                                error.field(), error.code(), error.message(), "error", error.stage(), error.source())
                        .fromServer());
            }
            for (SubmissionError warning : result.warnings()) {
                SubmissionError marked = warning.withDefaultSeverity("warning");
                if (marked.blocks()) {
                    marked = new SubmissionError(
                            marked.field(),
                            marked.code(),
                            marked.message(),
                            "warning",
                            marked.stage(),
                            marked.source());
                }
                found.add(marked.fromServer());
            }
        }
        return found;
    }
}
