package com.argusvane.datum.submissions.service;

import com.argusvane.datum.core.DatumException;
import com.argusvane.datum.forms.FormKeys;
import com.argusvane.datum.sandbox.protocol.DefinitionDepth;
import com.argusvane.datum.sandbox.protocol.JsonSize;
import com.argusvane.datum.submissions.service.SubmissionOutcome.NotFound;
import com.argusvane.datum.submissions.service.SubmissionOutcome.TooLarge;
import com.argusvane.datum.submissions.service.SubmissionOutcome.Unavailable;
import java.util.Set;
import java.util.function.BooleanSupplier;
import java.util.regex.Pattern;
import org.jspecify.annotations.Nullable;
import tools.jackson.databind.JsonNode;
import tools.jackson.databind.node.ObjectNode;

/**
 * The document's rules, the first steps of every call: the size cap, what strict JSON refuses, the nesting, a number
 * past a double, an object, no check members in the envelope, a signed wrapper's members, a signature this host can check,
 * the form and version it names, the values object, the journey id and the locale. A document that breaks one ends the call ({@link Stop}) before any
 * throttle, hook or repository is asked; one that keeps them is {@link Read}.
 *
 * <p>The HTTP receiver has checked the body around the document before (its JSON, its wrapper's members), so for a
 * request on the routes the first four rules here hold already; another caller meets them here.
 */
final class SubmissionReader {

    /** A locale is a language tag of letters, digits and hyphens. */
    static final Pattern LOCALE = Pattern.compile("^[A-Za-z0-9-]{1,32}$");

    /** The code of a signed document on a host that cannot check a signature. */
    static final String SIGNING_NOT_SET_UP = "signing.not_set_up";

    /** The members of a signed wrapper (placement "wrapper"). */
    private static final Set<String> WRAPPER_MEMBERS = Set.of("format", "payload", "signatures");

    /** A document read: the form and version, the document and its envelope, the answers, the locale, a check's scope. */
    record Read(
            String formKey,
            String formVersion,
            ObjectNode document,
            ObjectNode envelope,
            ObjectNode values,
            String locale,
            @Nullable String scope,
            @Nullable String pageId,
            @Nullable JsonNode journeyId) {}

    private final long maxDocumentBytes;

    /** Whether this host can check a signature now. */
    private final BooleanSupplier checksSignatures;

    SubmissionReader(long maxDocumentBytes, BooleanSupplier checksSignatures) {
        this.maxDocumentBytes = maxDocumentBytes;
        this.checksSignatures = checksSignatures;
    }

    /** The document read under its rules, or the call stopped with {@code TooLarge}, {@code Malformed}, {@code NotFound} or {@code Unavailable}. */
    Read read(FormRef form, JsonNode document, @Nullable JourneyCheck check) {
        // First: every rule below walks the whole tree, and a caller with no bytes has had no cap applied to it. The
        // measure never exceeds the bytes of a text that reads as the tree, so a body a route took is never refused
        // here.
        if (JsonSize.exceeds(document, maxDocumentBytes)) {
            throw new Stop(new TooLarge(maxDocumentBytes));
        }
        if (SubmissionService.holdsUnpairedSurrogate(document)) {
            throw Stop.malformed("The submission is not JSON.");
        }
        if (DefinitionDepth.jsonDepth(document) > SubmissionService.DOCUMENT_DEPTH) {
            throw Stop.malformed(
                    "The submission nests more than " + SubmissionService.DOCUMENT_DEPTH + " levels deep.");
        }
        // 1e999 and an integer too long for a double could not be written into the run's context:
        // Jackson reads the first as an infinite double, the second as a BigInteger the kernel's JSON.parse would
        // turn into Infinity.
        if (SubmissionService.hasNonFiniteNumber(document)) {
            throw Stop.malformed("The submission holds a number outside the range of a number.");
        }
        if (!document.isObject()) {
            throw Stop.malformed("The submission is not a JSON object.");
        }
        ObjectNode doc = (ObjectNode) document;
        // A signed wrapper (placement "wrapper") carries the envelope as its payload and is exactly format,
        // payload and signatures: a member beside them would be kept but never judged. Any payload member makes a
        // document a wrapper.
        ObjectNode envelope = doc;
        if (doc.has("payload")) {
            for (String name : doc.propertyNames()) {
                if (!WRAPPER_MEMBERS.contains(name)) {
                    throw Stop.malformed("A signed document holds only format, payload and signatures.");
                }
            }
            if (!doc.path("signatures").isArray()
                    || !doc.path("format").isObject()
                    || !doc.get("payload").isObject()) {
                throw Stop.malformed(
                        "A signed document needs a signing format, a payload object and a list of signatures.");
            }
            envelope = (ObjectNode) doc.get("payload");
        }
        // A check names its scope beside the document; inside it the members would be kept and never read.
        if (envelope.has("scope") || envelope.has("pageId")) {
            throw Stop.malformed("The envelope holds the members of a check.");
        }
        JsonNode embedded = envelope.get("signatures");
        if (embedded != null && !embedded.isNull() && !embedded.isArray()) {
            throw Stop.malformed("An envelope lists its signatures.");
        }
        // A wrapper is signed whatever its list holds; an envelope is when its own list holds something. Nothing signed
        // is taken unverified, so a host that cannot check a signature says so before the form is looked up.
        boolean signed = envelope != doc || (embedded != null && !embedded.isEmpty());
        if (signed && !checksSignatures.getAsBoolean()) {
            String message = "Signed submissions are not set up on this server yet.";
            throw new Stop(
                    new Unavailable(SIGNING_NOT_SET_UP, message, new DatumException(SIGNING_NOT_SET_UP, 503, message)));
        }

        JsonNode formId = envelope.path("versionContext").path("form").path("id");
        if (!formId.isString()) {
            throw Stop.malformed("The submission names no form.");
        }
        JsonNode formVersion = envelope.path("versionContext").path("form").path("version");
        if (!formVersion.isString()) {
            throw Stop.malformed("The submission names no version of its form.");
        }
        if (!FormKeys.isValid(formId.stringValue())) {
            // No form can have such a key: answered as unknown without asking a repository, and never echoed.
            throw new Stop(new NotFound(formId.stringValue()));
        }
        if (form.key() != null && !form.key().equals(formId.stringValue())) {
            // The caller said which form this is and the document names another: judging it against either would be
            // judging what the caller did not mean.
            throw Stop.malformed("The submission names another form.");
        }
        JsonNode values = envelope.path("submission").path("values");
        if (!values.isObject()) {
            throw Stop.malformed("The submission has no values object.");
        }

        // The journey id as it came: one that is not a string is no journey of any form, and the journey step says so.
        JsonNode named = envelope.path("submission").get("journey");
        JsonNode id = named == null ? null : (named.isObject() ? named.get("id") : named);
        JsonNode journeyId = id == null || id.isNull() ? null : id;

        JsonNode localeNode = envelope.path("submission").get("locale");
        String locale;
        if (localeNode == null) {
            locale = "en";
        } else if (localeNode.isString()
                && LOCALE.matcher(localeNode.stringValue()).matches()) {
            locale = localeNode.stringValue();
        } else {
            throw Stop.malformed("The submission locale is not a language tag.");
        }
        String scope = check == null ? null : check.scope();
        String pageId = check == null ? null : check.pageId();
        return new Read(
                formId.stringValue(),
                formVersion.stringValue(),
                doc,
                envelope,
                (ObjectNode) values,
                locale,
                scope,
                pageId,
                journeyId);
    }
}
