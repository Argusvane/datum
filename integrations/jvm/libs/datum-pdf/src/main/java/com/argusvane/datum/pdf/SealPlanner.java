package com.argusvane.datum.pdf;

import com.argusvane.datum.forms.translation.TranslationCatalog;
import com.argusvane.datum.pdf.PdfService.SealMode;
import java.time.Clock;
import java.util.List;
import java.util.Set;
import tools.jackson.databind.JsonNode;
import tools.jackson.databind.node.ArrayNode;
import tools.jackson.databind.node.JsonNodeFactory;
import tools.jackson.databind.node.ObjectNode;

/**
 * What sealing one PDF takes, decided from the host's {@link SealPreset}, the printed layout's own {@code signature}
 * block and the {@link SealMode}, before anything is rendered: the {@link SealPlan}. The preset's keys go in where
 * the layout has none of its own, except {@code certify}, where the stricter of the two goes in; the certificates are
 * always the key's, never the request's.
 */
final class SealPlanner {

    /** The keys of a layout's {@code signature} block that win over the preset's (a {@code PdfSignatureSettings} subset). */
    static final List<String> LAYOUT_KEYS = List.of(
            "subFilter",
            "field",
            "name",
            "reason",
            "location",
            "contactInfo",
            "appearance",
            "placeholderBytes",
            "commitment");

    /**
     * The settings a caller may give {@link PdfService#signWithServerKey(byte[], ObjectNode, PdfOptions)} (a
     * {@code PdfSignatureSettings}).
     */
    static final Set<String> SETTINGS_KEYS = Set.of(
            "subFilter",
            "digestAlgorithm",
            "certify",
            "field",
            "name",
            "reason",
            "location",
            "contactInfo",
            "appearance",
            "timestamp",
            "required",
            "placeholderBytes",
            "commitment");

    /** The commitment types the program knows. */
    private static final Set<String> COMMITMENT_TYPES =
            Set.of("approval", "origin", "receipt", "delivery", "sender", "creation");

    private static final JsonNodeFactory NODES = JsonNodeFactory.instance;

    /**
     * The throwaway key of one issue, made when first needed, one per request, so a plan made twice (the answers
     * choosing the layout) does not differ by its certificate alone.
     */
    static final class TestKey {

        private final Clock clock;
        private PdfSigner key;
        private RuntimeException failure;

        TestKey(Clock clock) {
            this.clock = clock;
        }

        PdfSigner get() {
            if (key == null && failure == null) {
                try {
                    key = TestSeal.key(clock);
                } catch (RuntimeException e) {
                    failure = e;
                }
            }
            if (failure != null) {
                throw failure;
            }
            return key;
        }
    }

    private final SealPreset seal;
    private final PdfSigner signer;
    private final boolean timestampAvailable;

    SealPlanner(SealPreset seal, PdfSigner signer, boolean timestampAvailable) {
        this.seal = seal;
        this.signer = signer;
        this.timestampAvailable = timestampAvailable;
    }

    /**
     * What sealing one layout takes. The signature to prepare (settings and certificates) and
     * the key, or none; whether to timestamp; the commitment complete must repeat; why the render must fail, or why
     * it goes out unsealed.
     *
     * <p>A PDF to be sealed on a server with no signing key is refused as unavailable, in every mode but
     * {@link SealMode#NEVER}: never delivered unsealed, and never sealed with a test certificate in the key's place.
     *
     * <p>The test mode ({@link SealMode#TEST}) is planned as a real issue, but the key is the issue's throwaway
     * {@link TestSeal} certificate, never the server's: the reason is {@value TestSeal#REASON} and no timestamp is
     * asked for.
     */
    SealPlan plan(String layout, ObjectNode definition, SealMode mode, TestKey testKey) {
        ObjectNode declared = PdfLayouts.signature(definition, layout);
        // NEVER still asks the preset, so a PDF the preset would have sealed says why it was not.
        boolean formSeals = mode.forced() || seal.seals(layout);
        if (!formSeals && declared == null) {
            return SealPlan.NONE;
        }
        boolean required = declared != null
                && declared.path("required").isBoolean()
                && declared.path("required").booleanValue();
        boolean test = mode.test();
        if (mode == SealMode.NEVER) {
            String why = "a template the caller posted is never sealed with the server's key.";
            if (required) {
                return SealPlan.refuse(
                        String.format("The PDF layout \"%s\" requires a sealed PDF, and %s", layout, why));
            }
            // A layout's own non-required block already warns through the program (signature.noCertificates); the
            // host's own wish warns here.
            return formSeals ? SealPlan.warn("The server seals its PDFs, and " + why) : SealPlan.NONE;
        }
        if (signer == null) {
            return formSeals || required ? SealPlan.noKey() : SealPlan.NONE;
        }
        PdfSigner key = signer;
        if (test) {
            try {
                key = testKey.get();
            } catch (RuntimeException e) {
                return SealPlan.refuse("No test certificate could be made: " + e.getMessage());
            }
        }
        ObjectNode spec = NODES.objectNode();
        if (formSeals) {
            putCertify(spec, declared == null ? null : declared.get("certify"));
            putText(spec, "reason", seal.reason());
            putText(spec, "location", seal.location());
            if (Boolean.FALSE.equals(seal.visible())) {
                spec.put("appearance", false);
            }
        }
        // The layout's other keys win: the program merges the request's over them, so the preset's are left out where
        // the layout has its own.
        for (String name : LAYOUT_KEYS) {
            if (declared != null && declared.has(name)) {
                spec.remove(name);
            }
        }
        if (test) {
            spec.put("reason", TestSeal.REASON);
        }
        // The preset decides: a layout may ask for a timestamp, and its false does not switch off the preset's.
        boolean wantsTimestamp = (formSeals && seal.timestamp())
                || (declared != null
                        && declared.path("timestamp").isBoolean()
                        && declared.path("timestamp").booleanValue());
        // A test seal asks no timestamp server: nothing about it is evidence.
        SealNote noTimestamp = test ? SealNote.TIMESTAMP_TEST_SEAL : noTimestamp(wantsTimestamp);
        boolean timestamp = noTimestamp == null;
        spec.put("timestamp", timestamp);
        ArrayNode certificates = spec.putArray("certificates");
        key.certificatesBase64().forEach(certificates::add);
        return new SealPlan(spec, key, timestamp, noTimestamp, layoutCommitment(declared), null, false, null, test);
    }

    /**
     * The stricter of the preset's certification and the layout's. For a layout's word the program does not know none is
     * sent: no level is known to be as strict as the one it asked for. The program does not use such a layout, or, when
     * the block is on the layout's root, refuses to sign it.
     */
    private void putCertify(ObjectNode spec, JsonNode declared) {
        SealPreset.Certify own = layoutCertify(declared);
        if (own == null) {
            return;
        }
        String word = seal.certify().stricter(own).kernelWord();
        if (word == null) {
            spec.put("certify", false);
        } else {
            spec.put("certify", word);
        }
    }

    /**
     * A layout's {@code certify} as the program reads it: absent, JSON null, {@code false} and {@code ""} (the designer's
     * approval signature) name no certification; null for a word the program does not know.
     */
    private static SealPreset.Certify layoutCertify(JsonNode declared) {
        if (declared == null || declared.isNull() || (declared.isBoolean() && !declared.booleanValue())) {
            return SealPreset.Certify.NONE;
        }
        String word = declared.isString() ? declared.stringValue() : null;
        if ("".equals(word)) {
            return SealPreset.Certify.NONE;
        }
        for (SealPreset.Certify level : SealPreset.Certify.values()) {
            if (level.kernelWord() != null && level.kernelWord().equals(word)) {
                return level;
            }
        }
        return null;
    }

    /** Why a seal of the server's key asks no timestamp, or null when it asks one. */
    private SealNote noTimestamp(boolean wanted) {
        if (!wanted) {
            return SealNote.TIMESTAMP_OFF;
        }
        return timestampAvailable ? null : SealNote.TIMESTAMP_NOT_SET_UP;
    }

    /** Whether every layout is refused for want of a key, so no run is needed to learn which one prints. */
    boolean refusesEveryLayout(SealMode mode) {
        return lacksKey(mode) && (mode.forced() || seal.sealsEveryLayout());
    }

    /** Whether a PDF that has to be signed cannot be, for want of a key. */
    boolean lacksKey(SealMode mode) {
        return signer == null && mode != SealMode.NEVER;
    }

    /**
     * The plan of {@link PdfService#signWithServerKey}: the caller's settings (only {@link #SETTINGS_KEYS}), a
     * timestamp only when asked for and a timestamper is set, and the server's certificates whatever the caller said.
     */
    SealPlan serverKey(ObjectNode settings) {
        ObjectNode spec = NODES.objectNode();
        if (settings != null) {
            settings.properties().forEach(entry -> {
                if (SETTINGS_KEYS.contains(entry.getKey())) {
                    spec.set(entry.getKey(), entry.getValue().deepCopy());
                }
            });
        }
        SealNote noTimestamp = noTimestamp(
                spec.path("timestamp").isBoolean() && spec.path("timestamp").booleanValue());
        boolean timestamp = noTimestamp == null;
        spec.put("timestamp", timestamp);
        ArrayNode certificates = spec.putArray("certificates");
        signer.certificatesBase64().forEach(certificates::add);
        return new SealPlan(spec, signer, timestamp, noTimestamp, givenCommitment(spec), null, false, null, false);
    }

    /** A reason or location: trimmed, at most 500 characters (code points, so a cut never splits a pair). */
    private static void putText(ObjectNode spec, String name, String text) {
        if (text == null) {
            return;
        }
        String trimmed = text.trim();
        if (trimmed.isEmpty()) {
            return;
        }
        int count = trimmed.codePointCount(0, trimmed.length());
        spec.put(name, count <= 500 ? trimmed : trimmed.substring(0, trimmed.offsetByCodePoints(0, 500)));
    }

    /**
     * A layout's commitment as the program reads it, which {@code complete} must repeat: the type when the program knows
     * it, and the statement when it is a text that is not blank; null when there is no commitment.
     *
     * <p>The program prepares a layout's signature with this reading, and {@code complete} rebuilds the signed attributes
     * from what it is given and refuses any other: the block as written, with a blank statement, would not do.
     */
    static JsonNode layoutCommitment(ObjectNode block) {
        JsonNode commitment = block == null ? null : block.get("commitment");
        JsonNode type = commitment == null ? null : commitment.get("type");
        if (type == null || !type.isString() || !COMMITMENT_TYPES.contains(type.stringValue())) {
            return null;
        }
        ObjectNode read = NODES.objectNode().put("type", type.stringValue());
        JsonNode statement = commitment.get("statement");
        if (statement != null && statement.isString() && !TranslationCatalog.isBlank(statement.stringValue())) {
            read.put("statement", statement.stringValue());
        }
        return read;
    }

    /**
     * The commitment of the caller's settings, which reach the program as they are and are repeated as they are: it
     * keeps every statement but "" there, and refuses a bad commitment at the prepare. Null when there is none (absent, or
     * JSON null).
     */
    private static JsonNode givenCommitment(ObjectNode settings) {
        JsonNode commitment = settings.get("commitment");
        return commitment == null || commitment.isNull() ? null : commitment.deepCopy();
    }
}
