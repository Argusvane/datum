package com.argusvane.datum.pdf;

import com.argusvane.datum.core.observation.DatumObservation;
import com.argusvane.datum.core.observation.DatumObservationNames;
import com.argusvane.datum.core.observation.DatumObservations;
import com.argusvane.datum.forms.FormKeys;
import java.util.function.Supplier;

/**
 * One operation of {@link PdfService}, observed: {@value DatumObservationNames#PDF} with its op from the
 * start and, at the end, the outcome, how the PDF was sealed and where its timestamp came from (never a byte, a digest or
 * an answer), the form's key (high-cardinality) when it is a well-formed key. Every program run, slot wait, seal and
 * timestamp of the operation is inside it. An operation another one calls (a signed submission renders one) is part of
 * the outer observation, not one of its own. Without observations the work runs as it is.
 */
final class PdfObserver {

    private final DatumObservations observations;
    private final String timestampSource;
    /** Set while an observed operation runs on this thread, so an operation it calls is part of it. */
    private final ThreadLocal<Boolean> observing = new ThreadLocal<>();

    PdfObserver(DatumObservations observations, String timestampSource) {
        this.observations = observations;
        this.timestampSource = timestampSource;
    }

    <T> T observed(String op, String formKey, Supplier<T> work) {
        if (!observations.enabled() || observing.get() != null) {
            return work.get();
        }
        // Started before the flag is set, and the flag set only inside the try whose finally clears it: a handler,
        // filter or
        // convention that throws in start (Micrometer does not catch them) must not leave the flag on this pooled
        // thread, or
        // every later operation on it would go unobserved without a word.
        DatumObservation observation =
                observations.start(DatumObservationNames.PDF, "datum pdf " + op, DatumObservationNames.OP, op);
        try {
            observing.set(Boolean.TRUE);
            if (formKey != null && FormKeys.isValid(formKey)) {
                observation.highCardinality(DatumObservationNames.FORM, formKey);
            }
            T answer = work.get();
            observation
                    .lowCardinality(DatumObservationNames.OUTCOME, "ok")
                    .lowCardinality(DatumObservationNames.SEAL, sealOf(answer))
                    .lowCardinality(DatumObservationNames.TIMESTAMP, timestampOf(answer));
            return answer;
        } catch (RuntimeException | Error e) {
            observation
                    .lowCardinality(DatumObservationNames.OUTCOME, DatumObservations.outcomeOf(e))
                    .lowCardinality(DatumObservationNames.SEAL, DatumObservationNames.NONE)
                    .lowCardinality(DatumObservationNames.TIMESTAMP, DatumObservationNames.NONE)
                    .error(e);
            throw e;
        } finally {
            observation.close();
            observing.remove();
        }
    }

    /** {@code server}, {@code test} or {@code none}: how an operation's PDF was sealed. */
    private static String sealOf(Object answer) {
        if (answer instanceof PdfResult result && result.seal() != null) {
            return result.seal().test() ? "test" : "server";
        }
        return DatumObservationNames.NONE;
    }

    /** Where a sealed PDF's timestamp came from: the source word ({@code site}, {@code custom}, {@code server}), or none. */
    private String timestampOf(Object answer) {
        boolean timestamped = answer instanceof PdfResult result
                ? result.timestamped()
                : answer instanceof PdfService.Completed completed && completed.timestamped();
        if (!timestamped) {
            return DatumObservationNames.NONE;
        }
        return switch (timestampSource) {
            case "" -> DatumObservationNames.NONE;
            case "site", "custom" -> timestampSource;
            default -> "server";
        };
    }
}
