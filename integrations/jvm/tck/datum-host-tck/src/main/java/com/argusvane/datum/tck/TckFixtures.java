package com.argusvane.datum.tck;

import java.io.IOException;
import java.io.InputStream;
import java.io.UncheckedIOException;
import java.nio.file.Files;
import java.nio.file.Path;
import java.util.LinkedHashMap;
import java.util.Map;
import java.util.Set;
import java.util.TreeSet;
import tools.jackson.databind.JsonNode;
import tools.jackson.databind.json.JsonMapper;
import tools.jackson.databind.node.ObjectNode;

/**
 * The kit's fixture form and the answers the kernel gives for it: the security suite's endpoint fixture
 * ({@code packages/conformance-suite/fixtures/endpoint-fixture.definition.json}, form {@value #FORM} at version
 * {@value #VERSION}) and its golden control vectors ({@code packages/conformance-suite/golden/abi-1.0.json}, CTL-01 valid,
 * CTL-02 to CTL-04 refused). {@code npm run jvm:assets} copies both into the jar under {@code META-INF/datum-tck/};
 * inside the monorepo the files are also read from the repository when the jar has none (a build before the assets).
 * A host under test serves the fixture form under its id, so the kernel's verdicts can be compared byte for byte.
 */
public final class TckFixtures {

    static final JsonMapper JSON = JsonMapper.builder().build();

    /** The fixture form's id. */
    public static final String FORM = "datum-security-suite";

    /** The fixture form's version. */
    public static final String VERSION = "1";

    /**
     * The fixture form under a second key, for the per-route binding case ({@link PdfContract}): two form routes on one
     * host. The same definition, so the same golden verdicts hold for it.
     */
    public static final String FORM_B = "datum-security-suite-b";

    /**
     * The kit's PDF theme, for the per-route binding case ({@link PdfContract}): the host routes {@link #FORM_B} to a
     * binding whose catalog PDF theme is this one, supplying {@link #PDF_THEME} as its object. Its one setting, the text
     * colour {@link #PDF_THEME_TEXT}, is what the test looks for in the PDF's content streams.
     */
    public static final String PDF_THEME_ID = "datum-host-check-pdf";

    /** The text colour of {@link #PDF_THEME_ID}, which no Datum PDF theme uses. */
    public static final String PDF_THEME_TEXT = "#123456";

    /** The marker of the fixture's server-secret rule, which a public copy never carries. */
    public static final String SECRET_MARKER = "ZZSECRETZZ";

    private static final String RESOURCES = "META-INF/datum-tck/";

    /**
     * The kit's hostile rule module as a class-path resource ({@link HardeningContract}): quiet for every answer but
     * six values of the fixture's {@code name} field ({@link #LOOP}, {@link #MEMORY}, {@link #HUGE}, {@link #STRAY},
     * {@link #WARN}, {@link #WARN_AND_REFUSE}).
     */
    public static final String HARDENING_RULES = RESOURCES + "hardening-rules.js";

    /**
     * A sandbox program that answers for ABI 0.9.0, below every host's floor (the in-process hardening tests' fake
     * program, character for character): a host started with it as its sandbox program override must refuse it at the
     * ABI probe ({@code abi_mismatch}) and answer every submission 503 ({@link RuntimeDownContract}).
     */
    public static final String STALE_PROGRAM = RESOURCES + "stale-program.js";

    /**
     * The kit's PDF theme object ({@link #PDF_THEME_ID}, target {@code pdf}) as a class-path resource, the Node kit's
     * {@code fixture-pdf-theme.json} byte for byte: what a host supplies as the PDF theme of the binding {@link #FORM_B}
     * is routed to.
     */
    public static final String PDF_THEME = RESOURCES + "fixture-pdf-theme.json";

    /**
     * The PDF layouts fixture's form ({@link PdfContract}), one required text field {@code name} and six layouts:
     * {@link #LAYOUT_GENERATED} is drawn by the program, {@link #LAYOUT_TEMPLATE} fills a small PDF that has a text field
     * {@code Name}, {@link #LAYOUT_BROKEN} names a template that starts as a PDF and holds none,
     * {@link #LAYOUT_UNMAPPED} fills the good template through a mapping with no source, which the program cannot use,
     * {@link #LAYOUT_SIGNATURE} asks for a signature and {@link #LAYOUT_SIGNATURE_REQUIRED} for one it cannot do without.
     * With no layout named the answer "Ada Lovelace" chooses {@link #LAYOUT_GENERATED}, and any other prints
     * {@link #LAYOUT_SIGNATURE_REQUIRED}, the form's default.
     */
    public static final String PDF_LAYOUTS_FORM = "datum-host-check-layouts";

    public static final String LAYOUT_GENERATED = "summary";
    public static final String LAYOUT_TEMPLATE = "paper";
    public static final String LAYOUT_BROKEN = "broken";
    public static final String LAYOUT_UNMAPPED = "unmapped";
    public static final String LAYOUT_SIGNATURE = "signature";
    public static final String LAYOUT_SIGNATURE_REQUIRED = "signature-required";

    /** The PDF layouts fixture as a class-path resource, the Node kit's {@code pdf-layouts-form.json} byte for byte. */
    public static final String PDF_LAYOUTS_FORM_RESOURCE = RESOURCES + "pdf-layouts-form.json";

    /**
     * The form of the fixture whose answers choose a signed layout ({@link PdfContract}), one required text field
     * {@code name} and five generated layouts: {@link #LAYOUT_GENERATED}, the default, asks for no signature; "Grace
     * Hopper" chooses {@link #LAYOUT_SIGNATURE_REQUIRED}, which cannot do without one and names no certification, "Alan
     * Turing" {@link #LAYOUT_SIGNATURE_OWN}, whose {@code signature} block has settings of its own, "Katherine
     * Johnson" {@link #LAYOUT_SIGNATURE_LOOSE}, whose block says {@code false} to a certification and to a timestamp, and
     * "Dorothy Vaughan" {@link #LAYOUT_SIGNATURE_ROOT}, whose block is on the configuration of its root, where the builder
     * writes it, and certifies for {@code noChanges}.
     */
    public static final String PDF_CHOSEN_LAYOUTS_FORM = "datum-host-check-chosen-layouts";

    public static final String LAYOUT_SIGNATURE_OWN = "signature-own";
    public static final String LAYOUT_SIGNATURE_LOOSE = "signature-loose";
    public static final String LAYOUT_SIGNATURE_ROOT = "signature-root";

    /** That fixture as a class-path resource, the Node kit's {@code pdf-chosen-layouts-form.json} byte for byte. */
    public static final String PDF_CHOSEN_LAYOUTS_FORM_RESOURCE = RESOURCES + "pdf-chosen-layouts-form.json";

    /**
     * One small PDF per digest ({@link PdfContract}) as class-path resources, the Node kit's byte for byte, by the digest's
     * name: signed by one throwaway self-signed RSA key as {@code openssl cms -sign -cades -md <digest>} signs, so the
     * signature algorithm is {@code rsaEncryption}, which names no digest.
     */
    public static final Map<String, String> SIGNED_PDF_RESOURCES = Map.of(
            "SHA-256", RESOURCES + "signed-rsa-sha256.pdf",
            "SHA-384", RESOURCES + "signed-rsa-sha384.pdf",
            "SHA-512", RESOURCES + "signed-rsa-sha512.pdf");

    /**
     * A PDF whose signature says all it can ({@link PdfContract}) as a class-path resource, the Node kit's byte for byte:
     * a reason, a location, a name, a time, a certification that lets forms be filled in and a commitment, over a file
     * that has a document key and one embedded file. Signed by another throwaway self-signed RSA key.
     */
    public static final String SIGNED_DETAILS_PDF_RESOURCE = RESOURCES + "signed-details.pdf";

    /**
     * An update that signs {@link #SIGNED_DETAILS_PDF_RESOURCE} again: appended to that file it adds the field
     * {@code Clerk}, signed over the whole of it by a throwaway self-signed EC key, which the first signature's
     * certification permits.
     */
    public static final String SIGNED_DETAILS_COUNTERSIGNATURE_RESOURCE =
            RESOURCES + "signed-details-countersignature.pdf";

    /**
     * A small PDF ({@link PdfContract}) whose signature {@code Signature1} certifies it for no changes at all, the Node
     * kit's byte for byte: signed by a throwaway self-signed EC key.
     */
    public static final String SIGNED_NO_CHANGES_PDF_RESOURCE = RESOURCES + "signed-no-changes.pdf";

    /**
     * A small PDF ({@link PdfContract}) whose signature {@code Signature1} carries a timestamp, the Node kit's byte for
     * byte: the signer's and the timestamp authority's are throwaway self-signed EC keys. The token is the last thing in
     * {@code /Contents}, and its own signature value the last thing in the token.
     */
    public static final String SIGNED_TIMESTAMPED_PDF_RESOURCE = RESOURCES + "signed-timestamped.pdf";

    /**
     * The host context fixture's form ({@link HostContextContract}): {@code name} required, and {@code admin_note} required
     * and shown only when {@code host.role = "admin"}, one journey {@code main} of one page {@code p1} holding both.
     */
    public static final String HOST_CONTEXT_FORM = "datum-host-context";

    /**
     * The host context fixture as a class-path resource, written by hand (not generated): the same bytes the Node kit
     * ({@code datum-host-check}) is to ship as its {@code host-context-form.json}.
     */
    public static final String HOST_CONTEXT_FORM_RESOURCE = RESOURCES + "host-context-form.json";

    /**
     * The request header the TEST-ONLY host context provider reads ({@link HostContextContract}): present, the provider
     * answers {@code {"role": <its value>}} for {@link #HOST_CONTEXT_FORM}; absent, it supplies no context. A deployment
     * that takes real submissions never wires such a provider: a client chooses this header.
     */
    public static final String TEST_ROLE_HEADER = "X-Datum-Test-Role";

    /**
     * The data source the TEST-ONLY provider answers with what it was told ({@link DataSourcesContract}): one item each
     * for {@code locale}, {@code form} and {@code q}, the name as the value and what the request said (or the empty
     * string) as the label.
     */
    public static final String ECHO_SOURCE = "datum-tck-echo";

    /** The data source whose provider fails, with an error whose text holds {@link #SOURCE_MARKER}. */
    public static final String FAILING_SOURCE = "datum-tck-fails";

    /** The text of {@link #FAILING_SOURCE}'s error, which no reply carries. */
    public static final String SOURCE_MARKER = "ZZSOURCEZZ";

    /** The digest of CTL-01's document as {@link #envelope(String)} builds it: the SHA-256 of its canonical text. */
    public static final String CTL01_DIGEST = "9aab11942b2890acdd7a8b2cc4d3ed27cc093e5b4b5db12d12327c6a49abe9ef";

    /** The answer that ends the fixture's journey {@code main} at its exit page. */
    public static final String STOP = "STOPZZ";

    /** The answer that makes the hostile module loop forever. */
    public static final String LOOP = "datum-tck-loop";

    /** The answer that makes it take memory without bound. */
    public static final String MEMORY = "datum-tck-memory";

    /** The answer that makes it answer an error of 40 MiB. */
    public static final String HUGE = "datum-tck-huge";

    /** The answer that makes it import {@code qjs:std} to write a forged outcome to stdout after the run's answer frame. */
    public static final String STRAY = "datum-tck-stray";

    /** The answer it warns about ({@link #RULE_WARNING}) and accepts. */
    public static final String WARN = "datum-tck-warn";

    /** The answer it warns about and refuses, with {@link #RULE_ERROR}. */
    public static final String WARN_AND_REFUSE = "datum-tck-warn-refuse";

    /** The code of the module's warning. */
    public static final String RULE_WARNING = "datum.tck.warning";

    /** The code of the error beside it. */
    public static final String RULE_ERROR = "datum.tck.error";

    private static final String GOLDEN_IN_REPO = "packages/conformance-suite/golden/abi-1.0.json";
    private static final String FORM_IN_REPO = "packages/conformance-suite/fixtures/endpoint-fixture.definition.json";

    private static JsonNode golden;
    private static ObjectNode form;

    private TckFixtures() {}

    /** The hostile rule module's source ({@link #HARDENING_RULES}), to register for the fixture form. */
    public static String hardeningRules() {
        try (InputStream in = TckFixtures.class.getClassLoader().getResourceAsStream(HARDENING_RULES)) {
            if (in == null) {
                throw new IllegalStateException("The kit's " + HARDENING_RULES + " is not on the class path.");
            }
            return new String(in.readAllBytes(), java.nio.charset.StandardCharsets.UTF_8);
        } catch (IOException e) {
            throw new UncheckedIOException(e);
        }
    }

    /**
     * The canonical JSON text of a value (RFC 8785): members sorted by UTF-16 code unit, no white space. A definition's
     * {@code ETag} is the SHA-256 of this text. Numbers are written plainly, which is what the RFC asks for the whole
     * numbers and short decimals a definition holds.
     */
    static String canonicalJson(JsonNode value) {
        if (value.isObject()) {
            java.util.TreeMap<String, JsonNode> members = new java.util.TreeMap<>();
            value.properties().forEach(member -> members.put(member.getKey(), member.getValue()));
            java.util.StringJoiner out = new java.util.StringJoiner(",", "{", "}");
            members.forEach((name, member) -> out.add(JSON.writeValueAsString(name) + ":" + canonicalJson(member)));
            return out.toString();
        }
        if (value.isArray()) {
            java.util.StringJoiner out = new java.util.StringJoiner(",", "[", "]");
            value.forEach(item -> out.add(canonicalJson(item)));
            return out.toString();
        }
        if (value.isNumber()) {
            java.math.BigDecimal number = value.decimalValue();
            return number.signum() == 0 ? "0" : number.stripTrailingZeros().toPlainString();
        }
        return JSON.writeValueAsString(value);
    }

    /** The {@code ETag} that names these bytes: their SHA-256 in lower-case hex, in quotes. */
    static String sha256Tag(byte[] content) {
        try {
            byte[] digest = java.security.MessageDigest.getInstance("SHA-256").digest(content);
            return "\"" + java.util.HexFormat.of().formatHex(digest) + "\"";
        } catch (java.security.NoSuchAlgorithmException e) {
            throw new IllegalStateException(e);
        }
    }

    /** The golden control answers ({@code {controls: {CTL-01: {accepted, errors, values}}}}). */
    public static synchronized JsonNode golden() {
        if (golden == null) {
            golden = JSON.readTree(read("golden.json", GOLDEN_IN_REPO));
        }
        return golden;
    }

    /** The fixture form's definition, as a host serves it from its forms location. */
    public static synchronized ObjectNode form() {
        if (form == null) {
            form = (ObjectNode) JSON.readTree(read("fixture-form.json", FORM_IN_REPO));
        }
        return form.deepCopy();
    }

    /** The fixture definition's bytes, to copy into a host's forms location. */
    public static byte[] formBytes() {
        return read("fixture-form.json", FORM_IN_REPO);
    }

    /** The host context fixture's definition ({@link #HOST_CONTEXT_FORM_RESOURCE}). */
    public static ObjectNode hostContextForm() {
        return (ObjectNode) JSON.readTree(resource(HOST_CONTEXT_FORM_RESOURCE));
    }

    /** The bytes of a class-path resource the kit's jar carries. */
    static byte[] resource(String name) {
        try (InputStream in = TckFixtures.class.getClassLoader().getResourceAsStream(name)) {
            if (in == null) {
                throw new IllegalStateException("The kit's " + name + " is not on the class path.");
            }
            return in.readAllBytes();
        } catch (IOException e) {
            throw new UncheckedIOException(e);
        }
    }

    /** The suite's valid answers (its {@code validValues()}), nested as a browser sends them. */
    public static ObjectNode validValues() {
        return (ObjectNode) JSON.readTree(
                "{\"name\":\"Ada Lovelace\",\"code\":\"AB1234\",\"addr\":{\"city\":\"Ottawa\",\"pick\":\"ok\"},"
                        + "\"tags\":{\"x\":true,\"y\":false},\"rows\":[{\"sku\":\"s1\",\"n\":1}]}");
    }

    /** The answers of one control vector, as the suite's {@code CONTROL_VALUES} builds them. */
    public static ObjectNode controlValues(String control) {
        ObjectNode values = validValues();
        switch (control) {
            case "CTL-01" -> {}
            case "CTL-02" -> values.put("name", "");
            case "CTL-03" -> values.put("name", "x".repeat(41));
            case "CTL-04" -> values.put("code", "abc");
            default -> throw new IllegalArgumentException(control);
        }
        return values;
    }

    /** The envelope a form posts for these values at this version. */
    public static ObjectNode envelope(String version, ObjectNode values) {
        return envelope(FORM, version, values);
    }

    /** The envelope of the form of this id ({@link #FORM}, or its copy {@link #FORM_B}). */
    public static ObjectNode envelope(String formId, String version, ObjectNode values) {
        ObjectNode envelope = JSON.createObjectNode();
        ObjectNode context = envelope.putObject("versionContext");
        context.putObject("form").put("id", formId).put("version", version);
        context.putObject("client")
                .put("runtimeVersion", "x")
                .put("rendererVersion", "x")
                .put("schemaVersion", "1");
        ObjectNode submission = envelope.putObject("submission");
        submission.put("locale", "en");
        submission.set("values", values);
        return envelope;
    }

    /** The envelope of a control vector at the fixture's version. */
    public static ObjectNode envelope(String control) {
        return envelope(VERSION, controlValues(control));
    }

    /** The envelope of these answers given through the journey this JSON names ({@code {"id":"main"}}). */
    static ObjectNode journeyEnvelope(ObjectNode values, String journey) {
        ObjectNode envelope = envelope(VERSION, values);
        ((ObjectNode) envelope.get("submission")).set("journey", JSON.readTree(journey));
        return envelope;
    }

    /** An object holding objects, {@code levels} of them, the innermost one empty. */
    static ObjectNode nestedObjects(int levels) {
        ObjectNode value = JSON.createObjectNode();
        for (int level = 1; level < levels; level++) {
            ObjectNode outer = JSON.createObjectNode();
            outer.set("d", value);
            value = outer;
        }
        return value;
    }

    /**
     * Signed documents no host accepts, CTL-01 each, by what they are: the wrapper with a signature no passkey made in
     * its list and with none, and the envelope that carries one.
     */
    static Map<String, ObjectNode> signedDocuments() {
        ObjectNode wrapper = signedWrapper(envelope("CTL-01"));
        forge(wrapper);
        ObjectNode embedded = envelope("CTL-01");
        forge(embedded);
        Map<String, ObjectNode> documents = new LinkedHashMap<>();
        documents.put("a signed wrapper", wrapper);
        documents.put("a signed wrapper with an empty list", signedWrapper(envelope("CTL-01")));
        documents.put("an envelope with a signature", embedded);
        return documents;
    }

    /** {@code {format, payload, signatures: []}}. */
    static ObjectNode signedWrapper(ObjectNode payload) {
        ObjectNode wrapper = JSON.createObjectNode();
        wrapper.putObject("format");
        wrapper.set("payload", payload);
        wrapper.putArray("signatures");
        return wrapper;
    }

    /** Gives the document a list with one signature in it, which no passkey made. */
    static ObjectNode forge(ObjectNode document) {
        document.putArray("signatures").addObject().put("algorithm", "webauthn").put("signature", "forged");
        return document;
    }

    /** {@code {document: envelope}}, the suite's body. */
    public static String wrapped(ObjectNode envelope) {
        ObjectNode body = JSON.createObjectNode();
        body.set("document", envelope);
        return body.toString();
    }

    /** {@code {document: envelope}}, a delivery's body: each one posted is a new submission. */
    public static String delivered(ObjectNode envelope) {
        ObjectNode body = JSON.createObjectNode();
        body.set("document", envelope);
        return body.toString();
    }

    /** The golden {@code code@field} set of a control. */
    public static Set<String> goldenErrors(String control) {
        Set<String> expected = new TreeSet<>();
        golden().path("controls").path(control).path("errors").forEach(error -> expected.add(error.asString()));
        return expected;
    }

    /** The {@code code@field} set of an errors array. */
    public static Set<String> codes(JsonNode errors) {
        Set<String> found = new TreeSet<>();
        for (JsonNode error : errors) {
            found.add(error.path("code").asString() + "@" + error.path("field").asString());
        }
        return found;
    }

    private static byte[] read(String resource, String inRepo) {
        try (InputStream in = TckFixtures.class.getClassLoader().getResourceAsStream(RESOURCES + resource)) {
            if (in != null) {
                return in.readAllBytes();
            }
        } catch (IOException e) {
            throw new UncheckedIOException(e);
        }
        // -Ddatum.repo=<checkout> for a build outside the checkout; else walk up from the working directory.
        String given = System.getProperty("datum.repo");
        Path dir = given != null ? Path.of(given).toAbsolutePath() : Path.of("").toAbsolutePath();
        while (dir != null && !Files.isRegularFile(dir.resolve(inRepo))) {
            dir = dir.getParent();
        }
        if (dir == null) {
            throw new IllegalStateException("The kit's " + RESOURCES + resource + " is not on the class path and "
                    + inRepo + " is not above " + Path.of("").toAbsolutePath()
                    + ": run npm run jvm:assets, or pass -Ddatum.repo=<checkout>.");
        }
        try {
            return Files.readAllBytes(dir.resolve(inRepo));
        } catch (IOException e) {
            throw new UncheckedIOException(e);
        }
    }
}
