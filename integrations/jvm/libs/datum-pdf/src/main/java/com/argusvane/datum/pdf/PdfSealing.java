package com.argusvane.datum.pdf;

import com.argusvane.datum.core.DatumEventPublisher;
import com.argusvane.datum.core.contracts.pdf.PdfSigningHandoff;
import com.argusvane.datum.pdf.PdfService.Completed;
import com.argusvane.datum.pdf.PdfService.SealMode;
import com.argusvane.datum.pdf.verify.Certificates;
import com.argusvane.datum.timestamp.TimestampClientException;
import com.argusvane.datum.timestamp.Timestamper;
import java.time.Clock;
import java.util.ArrayList;
import java.util.Base64;
import java.util.List;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import tools.jackson.databind.JsonNode;
import tools.jackson.databind.node.ArrayNode;
import tools.jackson.databind.node.JsonNodeFactory;
import tools.jackson.databind.node.ObjectNode;

/**
 * Issuing a PDF and sealing it: a {@code document} request rendered under its layout's {@link SealPlan}, judged by
 * the application's validators, then (when the plan has a key) the prepared file's handoff checked
 * ({@link SigningChecks}), signed, timestamped and {@code complete}d. A missing timestamp is a warning, never a
 * failed seal; a PDF to be sealed on a server that has no key is not made ({@link PdfUnavailableException}).
 */
final class PdfSealing {

    /** The service's logger, which operators already filter on. */
    private static final Logger LOG = LoggerFactory.getLogger(PdfService.class);

    private static final JsonNodeFactory NODES = JsonNodeFactory.instance;

    private final PdfCalls calls;
    private final PdfValidators validators;
    private final SealPlanner planner;
    private final Timestamper timestamper;
    private final DatumEventPublisher events;
    private final Clock clock;

    PdfSealing(
            PdfCalls calls,
            PdfValidators validators,
            SealPlanner planner,
            Timestamper timestamper,
            DatumEventPublisher events,
            Clock clock) {
        this.calls = calls;
        this.validators = validators;
        this.planner = planner;
        this.timestamper = timestamper;
        this.events = events;
        this.clock = clock;
    }

    /**
     * Issues a {@code document} request, sealed as planned. A guess that would
     * be refused is not refused yet: the answers may choose another layout, so it renders unsealed first to find out
     * which; when the layout printed is not the one guessed, it renders again by id under that layout's own plan. A
     * layout the answers choose that requires a signature is printed under its own plan too.
     */
    PdfResult issue(ObjectNode request, ObjectNode definition, PdfOptions options, SealMode mode) {
        return issue(request, definition, options, mode, false);
    }

    /**
     * {@link #issue(ObjectNode, ObjectNode, PdfOptions, SealMode)}, saying whether the request names a template layout
     * to fill. A layout named that the program could not use (it answers with one of its own making) is refused before
     * a validator, a key or an event.
     */
    PdfResult issue(ObjectNode request, ObjectNode definition, PdfOptions options, SealMode mode, boolean fill) {
        SealPlanner.TestKey testKey = new SealPlanner.TestKey(clock);
        String asked =
                request.path("layoutId").isString() ? request.path("layoutId").stringValue() : null;
        String guess = asked != null ? asked : PdfLayouts.guess(definition);
        SealPlan plan = planner.plan(guess, definition, mode, testKey);
        boolean probe = asked == null && plan.refuse() != null && !planner.refusesEveryLayout(mode);
        SealPlan rendered = probe ? SealPlan.NONE : plan;
        PdfResult result;
        try {
            result = attempt(request.deepCopy(), rendered);
        } catch (PdfException e) {
            rendered = requiredByChoice(e, request, rendered, definition, options, mode, testKey);
            result = attempt(request.deepCopy(), rendered);
        }
        if (asked != null && "derived".equals(result.layoutKind()) || fill && !"template".equals(result.layoutKind())) {
            LOG.warn(
                    "Datum PDF: a layout asked for of {} cannot be used, and nothing was printed.",
                    options.formKey() == null ? "a form" : options.formKey());
            throw PdfException.layoutNotUsed();
        }
        String printed = !result.layoutId().isEmpty() ? result.layoutId() : guess;
        if (asked == null && (probe || !printed.equals(guess))) {
            // The answers chose: render the layout they chose by id, under its own plan, when that differs
            // from what was rendered.
            SealPlan actual = printed.equals(guess) ? plan : planner.plan(printed, definition, mode, testKey);
            if (rendered.differs(actual)) {
                request.put("layoutId", printed);
                result = attempt(request.deepCopy(), actual);
            }
            plan = actual;
        }
        // The application's validators judge the PDF the answers chose, before any seal: a refused PDF costs no
        // signature.
        result = validators.validated(
                result, "document", options.formKey(), result.signing() != null && plan.signer() != null);
        List<ObjectNode> warnings = new ArrayList<>(result.warnings());
        if (plan.warn() != null) {
            warnings.add(PdfCalls.warning("sealing.unavailable", plan.warn()));
            LOG.warn(
                    "Datum PDF: a PDF of {} was delivered unsealed: {}",
                    options.formKey() == null ? "a form" : options.formKey(),
                    plan.warn());
        }
        if (result.signing() == null || plan.signer() == null) {
            PdfResult plain = warnings.size() == result.warnings().size() ? result : result.withWarnings(warnings);
            events.publish(
                    new PdfRenderedEvent(options.formKey(), "document", plain.bytes(), plain.layoutId(), false, false));
            return plain;
        }
        return seal(result, plan, warnings, options.formKey());
    }

    /**
     * The plan of the layout the answers chose, when the program refused to print it unsealed because it requires a
     * signature; the request then names that layout by id. The refusal does not name it, so the program is asked which
     * layout it chooses ({@code build}, which draws nothing and needs no certificate). Any other refusal is thrown
     * again. On a server with no key the layout is refused as one named by its id is.
     */
    private SealPlan requiredByChoice(
            PdfException refused,
            ObjectNode request,
            SealPlan rendered,
            ObjectNode definition,
            PdfOptions options,
            SealMode mode,
            SealPlanner.TestKey testKey) {
        if (rendered.spec() != null || rendered.refuse() != null || !"signature".equals(refused.kernelCode())) {
            throw refused;
        }
        if (planner.lacksKey(mode)) {
            LOG.warn(
                    "Datum PDF: the layout chosen for {} requires a signature and the server has no PDF signing key.",
                    options.formKey() == null ? "a form" : options.formKey());
            throw new PdfUnavailableException(PdfUnavailableException.NO_KEY, refused);
        }
        if (request.path("layoutId").isString()) {
            throw refused;
        }
        ObjectNode build = request.deepCopy();
        build.remove("signature");
        PdfRequests.stamp(build, "build");
        String chosen =
                calls.answer(build, false, true).answer().path("layoutId").asString("");
        SealPlan plan = planner.plan(chosen, definition, mode, testKey);
        if (chosen.isEmpty() || plan.spec() == null && plan.refuse() == null) {
            throw refused;
        }
        request.put("layoutId", chosen);
        return plan;
    }

    /** Renders once under a plan. */
    private PdfResult attempt(ObjectNode request, SealPlan plan) {
        if (plan.refuse() != null) {
            throw plan.unavailable()
                    ? new PdfUnavailableException(plan.refuse())
                    : PdfException.signature(plan.refuse());
        }
        if (plan.spec() == null) {
            request.remove("signature");
            return calls.produced(calls.answer(request, false, false));
        }
        request.set("signature", plan.spec().deepCopy());
        return prepareSignature(request);
    }

    /** A {@code document} request with a {@code signature}: the prepare half of a seal. */
    PdfResult prepareSignature(ObjectNode request) {
        JsonNode signature = request.get("signature");
        if (signature == null || !signature.isObject()) {
            throw PdfException.noPdf("A signature is prepared only for a request that carries one.");
        }
        PdfResult result = calls.produced(calls.answer(request, false, false));
        if (result.signing() == null) {
            throw PdfException.noPdf("The PDF program prepared no signature.");
        }
        return result;
    }

    /**
     * Signs a prepared PDF, timestamps the signature, completes it (the two-call sign and complete). A token the
     * program refuses (it vouches for something else) costs the timestamp, not the seal.
     */
    PdfResult seal(PdfResult prepared, SealPlan plan, List<ObjectNode> warnings, String formKey) {
        PdfSigner key = plan.signer();
        PdfSigningHandoff signing = prepared.signing();
        byte[] toBeSigned = Base64Strict.decode(signing.toBeSigned());
        if (toBeSigned == null || toBeSigned.length == 0) {
            throw PdfException.noPdf("The PDF program handed out nothing to sign.");
        }
        byte[] preparedBytes = prepared.bytes();
        SigningChecks.requireHandoffOver(preparedBytes, signing, toBeSigned);
        long started = System.nanoTime();
        byte[] value;
        try {
            value = key.sign(toBeSigned, signing.signatureAlgorithm());
        } catch (PdfException e) {
            throw e;
        } catch (RuntimeException e) {
            throw PdfException.signature("The server's key could not sign the PDF.", e);
        }
        SigningChecks.requireUsableValue(value, toBeSigned, signing.signatureAlgorithm(), key.leaf());
        ObjectNode completion = NODES.objectNode();
        completion.put("value", Base64.getEncoder().encodeToString(value));
        ArrayNode certificates = completion.putArray("certificates");
        key.certificatesBase64().forEach(certificates::add);
        completion.put("toBeSignedDigest", signing.toBeSignedDigest() == null ? "" : signing.toBeSignedDigest());
        completion.put("field", signing.field() == null ? "" : signing.field());
        if (plan.commitment() != null) {
            completion.set("commitment", plan.commitment().deepCopy());
        }
        SealNote note = plan.noTimestamp();
        if (plan.timestamp()) {
            Stamped stamped = timestamp(value, warnings);
            note = stamped.note();
            if (stamped.token() != null) {
                completion
                        .putObject("timestamp")
                        .put("token", Base64.getEncoder().encodeToString(stamped.token()));
            }
        }
        Completed completed;
        try {
            completed = complete(preparedBytes, completion);
        } catch (PdfException e) {
            if (!completion.has("timestamp")) {
                throw e;
            }
            String said = e.kernelMessage() != null ? e.kernelMessage() : e.getMessage();
            warnings.add(PdfCalls.warning("sealing.timestamp", "The timestamp server’s token was refused: " + said));
            LOG.warn(
                    "Datum PDF: the timestamp token for a PDF of {} was refused, and the PDF was sealed without it: {}",
                    formKey == null ? "a form" : formKey,
                    said);
            completion.remove("timestamp");
            note = SealNote.TIMESTAMP_UNUSABLE;
            completed = complete(preparedBytes, completion);
        }
        byte[] bytes = completed.bytes();
        // Timestamped only when a token was handed over AND the program says it embedded one (its complete answer's
        // `timestamped`): the reply's X-Timestamped and the event must not claim a token the file lacks.
        boolean handedOver = completion.has("timestamp");
        boolean timestamped = handedOver && completed.timestamped();
        if (handedOver && !completed.timestamped()) {
            note = SealNote.TIMESTAMP_UNUSABLE;
            warnings.add(PdfCalls.warning(
                    "sealing.timestamp",
                    "The PDF program did not embed the timestamp token. The PDF is sealed without one."));
            LOG.warn(
                    "Datum PDF: the PDF program did not embed the timestamp token for a PDF of {}; the PDF is sealed without one.",
                    formKey == null ? "a form" : formKey);
        }
        PdfSeal sealed = new PdfSeal(
                Certificates.fingerprint(key.leaf()),
                Certificates.subject(key.leaf()),
                Certificates.commonName(key.leaf()),
                timestamped,
                note,
                signing.field() == null ? "" : signing.field(),
                PdfService.sha256(bytes),
                plan.test());
        double elapsed = prepared.elapsedMs() + (System.nanoTime() - started) / 1e6;
        PdfResult result = prepared.withSeal(bytes, warnings, elapsed, sealed);
        // A test seal is not the server's: the event says unsigned, so a listener recording issued PDFs leaves it out.
        events.publish(new PdfRenderedEvent(formKey, "document", bytes, result.layoutId(), !plan.test(), timestamped));
        return result;
    }

    /**
     * {@code complete}, the second call, without an event (a seal publishes its own, as "document"; the
     * {@link PdfService#complete} op its own). Waits for a slot as long as one render may take.
     */
    Completed complete(byte[] prepared, ObjectNode completion) {
        ObjectNode request = NODES.objectNode();
        request.putObject("pdf").put("data", Base64.getEncoder().encodeToString(prepared));
        request.set("signing", completion.deepCopy());
        PdfRequests.stamp(request, "complete");
        return PdfCalls.completed(calls.answer(request, true, false).answer());
    }

    /** A TimeStampResp (DER), or null and why there is none. */
    private record Stamped(byte[] token, SealNote note) {}

    /**
     * An RFC 3161 token over a signature value: from the timestamp server the host names, or its own authority.
     * None is a warning, never a failed seal: a timestamper that throws,
     * or one that answers nothing.
     */
    private Stamped timestamp(byte[] signature, List<ObjectNode> warnings) {
        byte[] token;
        try {
            token = timestamper.stamp(signature, "sealing");
        } catch (RuntimeException e) {
            String problem = e.getMessage() == null ? "The timestamp server gave no token." : e.getMessage();
            warnings.add(PdfCalls.warning("sealing.timestamp", problem + " The PDF is sealed without one."));
            LOG.warn("Datum PDF: {} The PDF was sealed without a timestamp.", problem);
            boolean unusable = e instanceof TimestampClientException named && named.tokenUnusable();
            return new Stamped(null, unusable ? SealNote.TIMESTAMP_UNUSABLE : SealNote.TIMESTAMP_UNAVAILABLE);
        }
        if (token == null || token.length == 0) {
            warnings.add(PdfCalls.warning(
                    "sealing.timestamp", "The timestamp server gave no token. The PDF is sealed without one."));
            LOG.warn("Datum PDF: the timestamp server gave no token. The PDF was sealed without a timestamp.");
            return new Stamped(null, SealNote.TIMESTAMP_UNAVAILABLE);
        }
        return new Stamped(token, null);
    }
}
