package com.argusvane.datum.pdf;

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
 * the layout has none of its own; the certificates are always the key's, never the request's.
 */
final class SealPlanner {

    /** The keys of a layout's {@code signature} block that win over the preset's (a {@code PdfSignatureSettings} subset). */
    static final List<String> LAYOUT_KEYS = List.of(
            "subFilter",
            "certify",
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
     * <p>A test mode ({@link SealMode#TEST}, {@link SealMode#TEST_FORCE}) is planned as a real issue, so a layout that
     * requires a seal fails there too while the server has no key, but the key is the issue's throwaway
     * {@link TestSeal} certificate, never the server's: the reason is {@value TestSeal#REASON} and no timestamp is
     * asked for. Whether a test seal is made at all is whether the server has a signing key (a server that signs
     * nothing makes no test seal either).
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
        PdfSigner key = null;
        String why = null;
        if (mode == SealMode.NEVER) {
            why = "a template the caller posted is never sealed with the server's key.";
        } else if (signer == null) {
            why = "the server has no PDF signing key (datum.pdf.signing.*).";
        } else if (test) {
            try {
                key = testKey.get();
            } catch (RuntimeException e) {
                why = "no test certificate could be made: " + e.getMessage();
            }
        } else {
            key = signer;
        }
        if (key == null) {
            if (required) {
                return SealPlan.refuse(
                        String.format("The PDF layout \"%s\" requires a sealed PDF, and %s", layout, why));
            }
            if (test) {
                return SealPlan.warn("The test PDF is not sealed: " + why);
            }
            // A layout's own non-required block already warns through the program (signature.noCertificates); the
            // host's own wish warns here.
            return formSeals ? SealPlan.warn("The server seals its PDFs, and " + why) : SealPlan.NONE;
        }
        ObjectNode spec = NODES.objectNode();
        if (formSeals) {
            String certify = seal.certify().kernelWord();
            if (certify == null) {
                spec.put("certify", false);
            } else {
                spec.put("certify", certify);
            }
            putText(spec, "reason", seal.reason());
            putText(spec, "location", seal.location());
            if (Boolean.FALSE.equals(seal.visible())) {
                spec.put("appearance", false);
            }
        }
        // The layout's own keys win: the program merges the request's over them, so the preset's are left out where
        // the layout has its own.
        for (String name : LAYOUT_KEYS) {
            if (declared != null && declared.has(name)) {
                spec.remove(name);
            }
        }
        if (test) {
            spec.put("reason", TestSeal.REASON);
        }
        boolean wantsTimestamp = (formSeals && seal.timestamp())
                || (declared != null
                        && declared.path("timestamp").isBoolean()
                        && declared.path("timestamp").booleanValue());
        // A test seal asks no timestamp server: nothing about it is evidence.
        boolean timestamp = !test && wantsTimestamp && timestampAvailable;
        spec.put("timestamp", timestamp);
        ArrayNode certificates = spec.putArray("certificates");
        key.certificatesBase64().forEach(certificates::add);
        return new SealPlan(spec, key, timestamp, commitmentOf(declared), null, null, test);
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
        boolean timestamp =
                spec.path("timestamp").isBoolean() && spec.path("timestamp").booleanValue() && timestampAvailable;
        spec.put("timestamp", timestamp);
        ArrayNode certificates = spec.putArray("certificates");
        signer.certificatesBase64().forEach(certificates::add);
        return new SealPlan(spec, signer, timestamp, commitmentOf(spec), null, null, false);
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
     * The commitment {@code complete} must repeat: the block's {@code commitment} exactly as the prepare had it (the
     * program merges the request's settings over the layout's, and the host never sends one of its own), or null
     * when there is none (absent, or JSON null, which the program reads as none).
     *
     * <p>Not normalised here: a host that dropped a whitespace-only statement (or the whole commitment for an unknown
     * type) would hand {@code complete} another commitment than the program's {@code commitmentOf} kept (it keeps every
     * statement but ""), so {@code complete} would rebuild other signed attributes than {@code sign} handed out and
     * refuse them, and a layout whose statement was blank could never be sealed. The program reads only the
     * type and the statement, the same way on both calls, and refuses a bad one at the prepare, before any value
     * is made.
     */
    static JsonNode commitmentOf(ObjectNode block) {
        JsonNode commitment = block == null ? null : block.get("commitment");
        return commitment == null || commitment.isNull() ? null : commitment.deepCopy();
    }
}
