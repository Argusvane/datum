package com.argusvane.datum.submissions.service;

import com.argusvane.datum.forms.FormKeys;
import com.argusvane.datum.sandbox.protocol.DefinitionDepth;
import com.argusvane.datum.sandbox.protocol.JsonSize;
import com.argusvane.datum.submissions.service.SubmissionOutcome.NotFound;
import com.argusvane.datum.submissions.service.SubmissionOutcome.TooLarge;
import com.argusvane.datum.submissions.spi.SubmissionMode;
import java.util.Set;
import java.util.regex.Pattern;
import org.jspecify.annotations.Nullable;
import tools.jackson.databind.JsonNode;
import tools.jackson.databind.node.ObjectNode;

/**
 * The document's rules, the first steps of every call: the size cap, what strict JSON refuses, the nesting, a number
 * past a double, an object, no check members on a delivery, a signed wrapper's members, the form it names, the values
 * object, a check's journey id and the locale. A document that breaks one ends the call ({@link Stop}) before any
 * throttle, hook or repository is asked; one that keeps them is {@link Read}.
 *
 * <p>The HTTP receiver has checked the body around the document before (its JSON, its wrapper's members), so for a
 * request on the routes the first four rules here hold already; another caller meets them here.
 */
final class SubmissionReader {

    /** A locale is a language tag of letters, digits and hyphens. */
    static final Pattern LOCALE = Pattern.compile("^[A-Za-z0-9-]{1,32}$");

    /** The members of a signed wrapper (placement "wrapper"). */
    private static final Set<String> WRAPPER_MEMBERS = Set.of("format", "payload", "signatures");

    /** A document read: the form, the document and its envelope, the answers, the locale, a check's scope. */
    record Read(
            String formKey,
            ObjectNode document,
            ObjectNode envelope,
            ObjectNode values,
            String locale,
            @Nullable String scope,
            @Nullable String pageId,
            @Nullable JsonNode journeyId,
            @Nullable String logLevel) {}

    private final long maxDocumentBytes;

    SubmissionReader(long maxDocumentBytes) {
        this.maxDocumentBytes = maxDocumentBytes;
    }

    /** The document read under its rules, or the call stopped with {@code TooLarge}, {@code Malformed} or {@code NotFound}. */
    Read read(
            FormRef form,
            JsonNode document,
            SubmissionMode mode,
            @Nullable JourneyCheck check,
            @Nullable String level) {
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
        // A journey's check sent as a delivery by mistake: checks are their own call, which keeps nothing.
        if (mode != SubmissionMode.VALIDATE && (isSet(doc, "scope") || isSet(doc, "pageId"))) {
            throw Stop.malformed("This is a check, not a submission.");
        }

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

        JsonNode formId = envelope.path("versionContext").path("form").path("id");
        if (!formId.isString()) {
            throw Stop.malformed("The submission names no form.");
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

        JsonNode journeyId = null;
        if (mode == SubmissionMode.VALIDATE) {
            // A check's journey id is a string or none; a non-string is a malformed check.
            JsonNode named = envelope.path("submission").get("journey");
            JsonNode id = named == null ? null : (named.isObject() ? named.get("id") : named);
            if (id != null && !id.isNull() && !id.isString()) {
                throw Stop.malformed("A check names its journey by a string id.");
            }
            journeyId = id == null || id.isNull() ? null : id;
        }

        JsonNode localeNode = envelope.path("submission").get("locale");
        String locale;
        if (localeNode == null || localeNode.isNull()) {
            locale = "en";
        } else if (localeNode.isString()
                && LOCALE.matcher(localeNode.stringValue()).matches()) {
            locale = localeNode.stringValue();
        } else if (mode == SubmissionMode.VALIDATE) {
            // A check reads a locale that is not a tag as "en" (it keeps nothing); a delivery is refused for it.
            locale = "en";
        } else {
            throw Stop.malformed("The submission locale is not a language tag.");
        }
        String scope = check == null ? null : check.scope();
        String pageId = check == null ? null : check.pageId();
        return new Read(
                formId.stringValue(), doc, envelope, (ObjectNode) values, locale, scope, pageId, journeyId, level);
    }

    /** Present and not null. */
    private static boolean isSet(ObjectNode node, String name) {
        JsonNode value = node.get(name);
        return value != null && !value.isNull();
    }
}
