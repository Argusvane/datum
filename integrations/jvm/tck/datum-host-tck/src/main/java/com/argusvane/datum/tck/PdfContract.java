package com.argusvane.datum.tck;

import static org.assertj.core.api.Assertions.assertThat;
import static org.junit.jupiter.api.Assumptions.assumeTrue;

import java.io.ByteArrayInputStream;
import java.math.BigInteger;
import java.net.URLDecoder;
import java.nio.charset.StandardCharsets;
import java.security.GeneralSecurityException;
import java.security.MessageDigest;
import java.security.cert.CertificateFactory;
import java.security.cert.X509Certificate;
import java.util.ArrayList;
import java.util.Arrays;
import java.util.HashMap;
import java.util.List;
import java.util.Map;
import java.util.regex.Pattern;
import java.util.stream.Stream;
import javax.naming.InvalidNameException;
import javax.naming.ldap.LdapName;
import org.junit.jupiter.api.Order;
import org.junit.jupiter.api.Test;
import tools.jackson.databind.JsonNode;
import tools.jackson.databind.node.ObjectNode;

/**
 * The server PDF routes over the fixture form with the REAL PDF program: posted answers print (and, when the host
 * holds a signing key, are sealed with a throwaway test certificate, never the server's key; a host that seals and holds none prints nothing), refused answers do
 * not print, nor does a signed document no passkey made, sign seals with the server's own key, the server's chain is public, verify reports every member, checks an
 * RSA signature over each SHA-2 digest and vouches for no signer of a changed file, the reply's headers name the file and say how it was sealed, the body is {@code {document, layoutId, locale, options}} and nothing else, and every
 * refusal has its status and code.
 * The signing tests are assumptions on {@link HostTarget#pdfSigning()}: without a key they report as skipped, never
 * as passed. The per-route test is an assumption on {@link HostTarget#pdfBindings()}, the layouts tests on
 * {@link HostTarget#pdfLayouts()}.
 */
public interface PdfContract extends HostContract {

    /** Every member a signature carries, null when it has nothing to say. */
    List<String> VERDICT_MEMBERS = List.of(
            "field",
            "subFilter",
            "byteRange",
            "value",
            "valueDetail",
            "digestMatches",
            "certificateMatches",
            "coversDocument",
            "intact",
            "signer",
            "signerSource",
            "trust",
            "signedDocumentId",
            "reason",
            "location",
            "name",
            "signingTime",
            "details",
            "changedAfter",
            "trustedAt",
            "certification",
            "timestamp",
            "laterRevisions",
            "laterSignaturesHold",
            "certificationState",
            "commitment");

    /** The one signature of the kit's PDF signed over SHA-256: what the file says, whatever host reads it. */
    String SIGNED_VERDICT = """
            {
              "field": "Signature1",
              "subFilter": "ETSI.CAdES.detached",
              "byteRange": [
                0,
                498,
                3800,
                195
              ],
              "value": "valid",
              "valueDetail": null,
              "digestMatches": true,
              "certificateMatches": true,
              "coversDocument": true,
              "intact": true,
              "signer": {
                "subject": "CN=Datum kit signer",
                "issuer": "CN=Datum kit signer",
                "commonName": "Datum kit signer",
                "serial": "74D4B82A21700CEC48C9E0493A232AF44349A667",
                "notBefore": 1798263655,
                "notAfter": 2489463655,
                "fingerprint": "6d0bf02614171926992ec1df2b164cc0f360ffe93ba9c5e98130f78722bbdc69"
              },
              "signerSource": "signature",
              "trust": "self_signed",
              "signedDocumentId": null,
              "reason": null,
              "location": null,
              "name": null,
              "signingTime": null,
              "details": "signed",
              "changedAfter": {},
              "trustedAt": null,
              "certification": null,
              "timestamp": null,
              "laterRevisions": null,
              "laterSignaturesHold": true,
              "certificationState": null,
              "commitment": null
            }""";

    /** What {@link TckFixtures#SIGNED_DETAILS_PDF_RESOURCE} says otherwise than {@link #SIGNED_VERDICT}. */
    String DETAILED_VERDICT = """
            {
              "field": "Office",
              "byteRange": [
                0,
                594,
                3796,
                796
              ],
              "signer": {
                "subject": "CN=Datum kit office, O=Datum, C=CA",
                "issuer": "CN=Datum kit office, O=Datum, C=CA",
                "commonName": "Datum kit office",
                "serial": "0A2B4C6D8E0F1122334455667788990011223344",
                "notBefore": 1798243200,
                "notAfter": 2492553600,
                "fingerprint": "30e7969db37ca3838822c3429612eed6c2e3eb84bfe20004677cc4328efaf81b"
              },
              "signedDocumentId": "00112233445566778899aabbccddeeff",
              "reason": "Order approved",
              "location": "Montr\\u00e9al",
              "name": "Ada Lovelace",
              "signingTime": "2026-12-26T10:00:00Z",
              "certification": "formFilling",
              "certificationState": "kept",
              "commitment": {
                "type": "approval",
                "statement": "I approve this order."
              }
            }""";

    /** The file embedded in {@link TckFixtures#SIGNED_DETAILS_PDF_RESOURCE}, in a list. */
    String DETAILED_ATTACHMENTS = """
            [
              {
                "name": "order.xml",
                "sha256": "cNTksbjGwUacNh/aKhCAqYeq+dmjKXDNbcwUJ8Nungk=",
                "size": 41,
                "relationship": "Data"
              }
            ]""";

    /** The members the signed revision gives, whatever an update after it writes. */
    List<String> SIGNED_MEMBERS = List.of(
            "byteRange",
            "signer",
            "signerSource",
            "details",
            "signedDocumentId",
            "reason",
            "location",
            "name",
            "signingTime",
            "certification",
            "commitment");

    /** AlgorithmIdentifiers of one length, DER in hex: rsaEncryption, ecdsa-with-SHA256 and the EC key type's own. */
    String RSA_ENCRYPTION = "300d06092a864886f70d0101010500";

    String ECDSA_WITH_SHA256 = "300d06082a8648ce3d040302040100";
    String EC_PUBLIC_KEY = "300d06072a8648ce3d020104020000";

    /** A line after a signed file that changes no object of it. */
    String COMMENT = "\n% added after the signature\n";

    /** The reason of a test seal, whatever the layout or the host's settings say. */
    String TEST_REASON = "Test PDF, not a submission";

    /** Every reason a signed file has no timestamp, as {@code X-Datum-Seal-Note} says it. */
    List<String> TIMESTAMP_NOTES = List.of(
            "timestamp.testSeal", "timestamp.off", "timestamp.notSetUp", "timestamp.unavailable", "timestamp.unusable");

    private Reply post(String path, String body) {
        return http().postJson(target().api(path), body);
    }

    private Reply postAs(String path, String contentType, String body) {
        return http().post(target().api(path), contentType, body.getBytes(StandardCharsets.UTF_8));
    }

    /** The body of a document with these members beside it, as JSON text ({@code "layoutId":"x"}). */
    private static String bodyOf(ObjectNode document, String more) {
        return "{\"document\":" + document + (more.isEmpty() ? "" : "," + more) + "}";
    }

    /** A header value as the hosts write it: percent-encoded UTF-8, every byte but the unreserved characters. */
    private static String decoded(Reply reply, String header) {
        return reply.header(header)
                .map(value -> {
                    assertThat(value).as(header).matches("(?:[A-Za-z0-9\\-._~]|%[0-9A-F]{2})*");
                    return URLDecoder.decode(value, StandardCharsets.UTF_8);
                })
                .orElse(null);
    }

    /** A printed PDF: 200 application/pdf, no-store, %PDF- bytes. */
    private static void assertPdf(Reply reply, String what) {
        assertThat(reply.status()).as(what + ": " + reply).isEqualTo(200);
        assertThat(reply.mediaType()).as(what).isEqualTo("application/pdf");
        assertThat(reply.header("Cache-Control").orElse("")).as(what).contains("no-store");
        assertThat(reply.bytesAsText()).as(what).startsWith("%PDF-");
    }

    private static void assertRefused(Reply reply, int status, String code, String what) {
        assertThat(reply.status()).as(what + ": " + reply).isEqualTo(status);
        assertThat(reply.code()).as(what).isEqualTo(code);
    }

    /** The verify route's report on these bytes, with the members every report has. */
    private JsonNode reportOn(byte[] pdf) {
        Reply reply = http().post(target().api("/pdf/verify"), "application/pdf", pdf);
        assertThat(reply.status()).as(reply.toString()).isEqualTo(200);
        assertThat(reply.header("Cache-Control").orElse("")).contains("no-store");
        JsonNode report = reply.json();
        assertThat(report.path("sha256").asString(""))
                .as("sha256 of the posted bytes")
                .isEqualTo(sha256Hex(pdf));
        assertThat(report.path("bytes").asInt(-1)).as("bytes, their length").isEqualTo(pdf.length);
        assertThat(report.path("signatures").isArray()).as(reply.toString()).isTrue();
        assertThat(report.path("warnings").isArray()).as(reply.toString()).isTrue();
        assertThat(report.path("attachments").isArray()).as(reply.toString()).isTrue();
        for (JsonNode file : report.path("attachments")) {
            assertThat(file.path("name").isString()
                            && file.path("sha256").asString("").matches("[A-Za-z0-9+/]{43}=")
                            && file.path("size").isIntegralNumber()
                            && (!file.has("relationship")
                                    || file.path("relationship").isString()))
                    .as("an attachment {name, sha256, size, relationship?}: " + file)
                    .isTrue();
        }
        assertThat(report.has("documentId")).as(reply.toString()).isTrue();
        if (report.path("documentId").isNull()) {
            assertThat(report.path("documentIdSource").isNull())
                    .as(reply.toString())
                    .isTrue();
        } else {
            assertThat(report.path("documentIdSource").asString("")).isIn("signed", "current");
        }
        for (String member : List.of("name", "revocationChecking", "validationTime")) {
            assertThat(report.path("trustPolicy").has(member))
                    .as("trustPolicy." + member + " in " + reply)
                    .isTrue();
        }
        return report;
    }

    /** The report names the document the host printed. */
    private static void assertDocumentId(JsonNode report, String source) {
        assertThat(report.path("documentId").asString(""))
                .as("documentId of a file the host printed")
                .matches("[0-9a-f]{32}");
        assertThat(report.path("documentIdSource").asString("")).isEqualTo(source);
    }

    /** The PDF with an update appended after its last byte: one new object, and a trailer that no longer names {@code /Info}. */
    private static byte[] updated(byte[] pdf) {
        return updated(
                pdf, Integer.parseInt(last(new String(pdf, StandardCharsets.ISO_8859_1), "/Size (\\d+)")), "null");
    }

    /** The PDF with an update appended that writes this object, a new one or one of the file's. */
    private static byte[] updated(byte[] pdf, int number, String body) {
        String text = new String(pdf, StandardCharsets.ISO_8859_1);
        int size = Integer.parseInt(last(text, "/Size (\\d+)"));
        String root = last(text, "/Root (\\d+ \\d+ R)");
        String previous = last(text, "startxref\\s+(\\d+)");
        String object = number + " 0 obj\n" + body + "\nendobj\n";
        int at = pdf.length + 1;
        String update = "\n" + object + "xref\n" + number + " 1\n" + String.format("%010d", at) + " 00000 n \n"
                + "trailer\n<< /Size " + Math.max(size, number + 1) + " /Root " + root + " /Prev " + previous
                + " >>\nstartxref\n"
                + (at + object.length()) + "\n%%EOF\n";
        return appended(pdf, update);
    }

    /** The update that gives the signature of the kit's detailed PDF another reason and no location. */
    private static byte[] withItsSignatureRewritten(byte[] pdf) {
        String dictionary = last(new String(pdf, StandardCharsets.ISO_8859_1), "\n5 0 obj\n(.*)\nendobj\n")
                .replace("(Order approved)", "(Order refused)")
                .replaceAll(" /Location <[0-9A-F]+>", "");
        return updated(pdf, 5, dictionary);
    }

    /** The kit's PDF signed over SHA-256 with another signature algorithm (hex) named over its RSA signature. */
    private static byte[] signedAs(String algorithm) {
        String text = new String(
                TckFixtures.resource(TckFixtures.SIGNED_PDF_RESOURCES.get("SHA-256")), StandardCharsets.ISO_8859_1);
        int at = text.lastIndexOf(RSA_ENCRYPTION);
        assertThat(at).as("the signed PDF names rsaEncryption").isNotNegative();
        return (text.substring(0, at) + algorithm + text.substring(at + algorithm.length()))
                .getBytes(StandardCharsets.ISO_8859_1);
    }

    private static byte[] appended(byte[] pdf, String text) {
        byte[] tail = text.getBytes(StandardCharsets.US_ASCII);
        byte[] whole = Arrays.copyOf(pdf, pdf.length + tail.length);
        System.arraycopy(tail, 0, whole, pdf.length, tail.length);
        return whole;
    }

    /** What the last match of the pattern in the PDF names. */
    private static String last(String pdf, String pattern) {
        return Pattern.compile(pattern)
                .matcher(pdf)
                .results()
                .reduce((first, second) -> second)
                .orElseThrow(() -> new AssertionError("the PDF names no " + pattern + " to append an update after"))
                .group(1);
    }

    /** The text of the PDF these members print, without compact, which would hide the document's own words in object streams. */
    private String written(String more) {
        Reply reply = post("/pdf", bodyOf(TckFixtures.envelope("CTL-01"), more));
        assertPdf(reply, more);
        return reply.bytesAsText();
    }

    /** The one signature the verify route reports of a PDF. */
    private JsonNode onlySignature(byte[] pdf) {
        return signatureOf(reportOn(pdf));
    }

    /** The one signature of a report. */
    private static JsonNode signatureOf(JsonNode report) {
        JsonNode signatures = report.path("signatures");
        assertThat(signatures).as(signatures.toString()).hasSize(1);
        JsonNode verdict = signatures.path(0);
        for (String member : VERDICT_MEMBERS) {
            assertThat(verdict.has(member)).as(member + " in " + verdict).isTrue();
        }
        return verdict;
    }

    /** The reply is a download of this name. */
    private static void assertFileName(Reply reply, String name) {
        assertThat(reply.header("Content-Disposition")).hasValue("attachment; filename=\"" + name + "\"");
    }

    /** A host that seals its PDFs and holds no key prints nothing: the print's test holds its refusals. */
    private boolean printsNothing() {
        return target().pdfSeal() && !target().pdfSigning();
    }

    private void assumePrints() {
        assumeTrue(
                !printsNothing(),
                "the host seals its PDFs and holds no key (datum.tck.pdf-seal without datum.tck.pdf-signing)");
    }

    /** No file at all: 503 server.unavailable, which trying again does not help. */
    private static void assertNoKey(Reply reply, String what) {
        assertRefused(reply, 503, "server.unavailable", what);
        assertThat(reply.header("Retry-After")).as(what + ": Retry-After").isEmpty();
    }

    /** A signature's token that holds, with its members and the authority that issued it. */
    private static void assertTimestamp(JsonNode timestamp) {
        String said = timestamp.toString();
        assertThat(timestamp.path("coversSignature").asBoolean(false)).as(said).isTrue();
        assertThat(timestamp.path("verified").asBoolean(false)).as(said).isTrue();
        assertThat(timestamp.path("trust").asString("")).as(said).isIn("site", "trusted", "unknown");
        assertThat(timestamp.path("site").isBoolean()).as(said).isTrue();
        assertThat(timestamp.path("site").asBoolean())
                .as(said)
                .isEqualTo(timestamp.path("trust").asString("").equals("site"));
        assertThat(timestamp.path("problem").isNull()).as(said).isTrue();
        assertThat(timestamp.path("time").asString("")).as(said).matches("\\d{4}-\\d\\d-\\d\\dT\\d\\d:\\d\\d:\\d\\d.*");
        assertThat(timestamp.has("tsa")).as(said).isTrue();
        assertThat(timestamp.path("signerSource").asString("")).as(said).isIn("token", "known");
        assertThat(timestamp.path("signer").path("subject").asString(""))
                .as(said)
                .isNotEmpty();
        assertThat(timestamp.path("signer").path("commonName").asString(""))
                .as(said)
                .isNotEmpty();
        assertThat(timestamp.path("signer").path("fingerprint").asString(""))
                .as(said)
                .matches("[0-9a-f]{64}");
    }

    /**
     * {@code X-Timestamped} says whether the file's signature carries a timestamp, and is there only when the file is
     * signed. {@code X-Datum-Seal-Note} says why a signed one has none, and is {@code seal.missing} or nothing on a file
     * that is not signed.
     */
    private void assertSealTold(Reply reply) {
        String note = decoded(reply, "X-Datum-Seal-Note");
        if (reply.header("X-Signed-By").isEmpty()) {
            assertThat(reply.header("X-Timestamped"))
                    .as("X-Timestamped of a file that is not signed")
                    .isEmpty();
            assertThat(note == null || note.equals("seal.missing"))
                    .as("X-Datum-Seal-Note of a file that is not signed: " + note)
                    .isTrue();
            return;
        }
        JsonNode timestamp = onlySignature(reply.body()).path("timestamp");
        boolean stamped = !timestamp.isNull();
        assertThat(reply.header("X-Timestamped")).as("X-Timestamped").hasValue(String.valueOf(stamped));
        if (stamped) {
            assertTimestamp(timestamp);
            assertThat(note)
                    .as("X-Datum-Seal-Note of a file that has a timestamp")
                    .isNull();
        } else {
            assertThat(note)
                    .as("X-Datum-Seal-Note says why the file has no timestamp: " + reply)
                    .isIn(TIMESTAMP_NOTES);
        }
    }

    private static String sha256Hex(byte[] bytes) {
        try {
            byte[] digest = MessageDigest.getInstance("SHA-256").digest(bytes);
            return String.format("%064x", new BigInteger(1, digest));
        } catch (GeneralSecurityException e) {
            throw new IllegalStateException(e);
        }
    }

    /** The common name of the first certificate of a PEM chain, the signer's. */
    private static String commonNameOf(Reply chain) {
        try {
            X509Certificate signer = (X509Certificate) CertificateFactory.getInstance("X.509")
                    .generateCertificates(new ByteArrayInputStream(chain.body()))
                    .iterator()
                    .next();
            return new LdapName(signer.getSubjectX500Principal().getName())
                    .getRdns().stream()
                            .filter(rdn -> rdn.getType().equalsIgnoreCase("CN"))
                            .map(rdn -> String.valueOf(rdn.getValue()))
                            .findFirst()
                            .orElse("");
        } catch (GeneralSecurityException | InvalidNameException e) {
            throw new AssertionError("the first certificate of the chain does not parse: " + chain, e);
        }
    }

    @Test
    @Order(1401)
    default void postedAnswersPrintAsAPdf() {
        assumePrints();
        Reply reply = post("/pdf", TckFixtures.wrapped(TckFixtures.envelope("CTL-01")));
        assertPdf(reply, "the answers");
        assertThat(decoded(reply, "X-Datum-Layout"))
                .as("the form declares no layout")
                .isEqualTo("default");
        assertThat(reply.header("X-Page-Count"))
                .hasValueSatisfying(count -> assertThat(Integer.parseInt(count)).isGreaterThanOrEqualTo(1));
        JsonNode report = reportOn(reply.body());
        assertDocumentId(report, report.path("signatures").isEmpty() ? "current" : "signed");
    }

    @Test
    @Order(1402)
    default void answersTheServerRefusesAreNotPrinted() {
        ObjectNode refused = TckFixtures.envelope("CTL-02");
        assertRefused(post("/pdf", bodyOf(refused, "")), 422, "required", "render");
        // The answers are judged before the layout is looked up.
        assertRefused(
                post("/pdf/fill", bodyOf(refused, "\"layoutId\":\"datum-tck-no-such-layout\"")),
                422,
                "required",
                "fill");
        if (target().pdfSigning()) {
            assertRefused(post("/pdf/sign", bodyOf(refused, "")), 422, "required", "sign");
        }
        boolean verifies = target().capabilities().contains(Capability.PASSKEYS);
        TckFixtures.signedDocuments().forEach((what, document) -> {
            Reply signed = post("/pdf", TckFixtures.wrapped(document));
            if (verifies) {
                signed.assertSignatureRefused(what);
            } else {
                signed.assertRefused(503, "signing.not_set_up", what);
            }
        });
    }

    @Test
    @Order(1403)
    default void signSealsWithTheServersOwnKeyAndItsChainIsPublic() {
        // An assumption, not an early return: without a key the test reports as skipped, never as a pass.
        assumeTrue(target().pdfSigning(), "the host holds no signing key (datum.tck.pdf-signing)");
        Reply chain = http().get(target().api("/server/certificate"));
        assertThat(chain.status()).as(chain.toString()).isEqualTo(200);
        assertThat(chain.mediaType()).isEqualTo("application/x-pem-file");
        assertThat(chain.header("Cache-Control").orElse("")).contains("no-cache");
        assertThat(chain.text()).contains("-----BEGIN CERTIFICATE-----");
        http().head(target().api("/server/certificate")).assertHeadRefused("the server's chain");

        Reply signed = post("/pdf/sign", TckFixtures.wrapped(TckFixtures.envelope("CTL-01")));
        assertPdf(signed, "sign");
        assertThat(decoded(signed, "X-Signed-By"))
                .as("the server's certificate")
                .isEqualTo(commonNameOf(chain));
        JsonNode verdict = onlySignature(signed.body());
        assertThat(verdict.path("value").asString("")).as(verdict.toString()).isEqualTo("valid");
        assertThat(verdict.path("intact").asBoolean(false))
                .as(verdict.toString())
                .isTrue();
        assertThat(verdict.path("trust").asString("")).as(verdict.toString()).isEqualTo("site");
    }

    @Test
    @Order(1404)
    default void fillNeedsATemplateLayoutAndTheRefusalsComeInOrder() {
        String unknown = bodyOf(TckFixtures.envelope("CTL-01"), "\"layoutId\":\"datum-tck-no-such-layout\"");
        assertRefused(post("/pdf/fill", unknown), 404, "layout.notFound", "an unknown layout to /pdf/fill");
        assertRefused(post("/pdf", unknown), 404, "layout.notFound", "an unknown layout to /pdf");
        ObjectNode values = TckFixtures.controlValues("CTL-01");
        ObjectNode noForm = TckFixtures.envelope("datum-tck-no-such-form", TckFixtures.VERSION, values);
        assertRefused(post("/pdf", bodyOf(noForm, "")), 404, "form.notFound", "an unknown form");
        assertRefused(
                post("/pdf", bodyOf(TckFixtures.envelope("0", values), "")),
                409,
                "form.outdated",
                "another version of the form");
        for (String[] wrong : new String[][] {
            {"/pdf", "text/plain"}, {"/pdf/verify", "application/json"}, {"/pdf/verify", "application/octet-stream"}
        }) {
            assertRefused(
                    postAs(wrong[0], wrong[1], "{}"), 415, "unsupported_media_type", wrong[1] + " to " + wrong[0]);
        }
        assertRefused(
                postAs("/pdf/verify", "application/pdf", "hello"), 400, "pdf.notAPdf", "bytes that are not a PDF");
        assertRefused(
                postAs("/pdf/verify", "application/pdf", "%PDF-1.7\nhello"),
                400,
                "pdf.unreadable",
                "a PDF that cannot be read");
    }

    @Test
    @Order(1405)
    default void postedAnswersAreSealedWithATestCertificateNeverTheServersKey() {
        assumeTrue(target().pdfSigning(), "the host holds no signing key (datum.tck.pdf-signing)");
        Reply reply = post("/pdf", TckFixtures.wrapped(TckFixtures.envelope("CTL-01")));
        assertPdf(reply, "the answers");
        // The answers were posted, not submitted: the server's key does not vouch for them.
        assertThat(decoded(reply, "X-Signed-By")).as("a common name").startsWith("Datum test seal");
        String field = decoded(reply, "X-Signature-Field");
        assertThat(field).isNotBlank();
        assertThat(reply.header("X-Timestamped")).as("a test seal").hasValue("false");
        assertThat(decoded(reply, "X-Datum-Seal-Note")).isEqualTo("timestamp.testSeal");
        JsonNode report = reportOn(reply.body());
        assertDocumentId(report, "signed");
        JsonNode verdict = signatureOf(report);
        assertThat(verdict.path("field").asString("")).as(verdict.toString()).isEqualTo(field);
        assertThat(verdict.path("value").asString("")).as(verdict.toString()).isEqualTo("valid");
        for (String member : List.of("digestMatches", "certificateMatches", "coversDocument", "intact")) {
            assertThat(verdict.path(member).asBoolean(false))
                    .as(member + " in " + verdict)
                    .isTrue();
        }
        assertThat(verdict.path("trust").asString("")).as(verdict.toString()).isEqualTo("self_signed");
        assertThat(verdict.path("trustedAt").isNull()).as(verdict.toString()).isTrue();
        assertThat(verdict.path("laterRevisions").isNull())
                .as(verdict.toString())
                .isTrue();
        assertThat(verdict.path("certificationState").asString(null))
                .as(verdict.toString())
                .isEqualTo(verdict.path("certification").isNull() ? null : "kept");
        assertThat(verdict.path("signingTime").asString("")).matches("\\d{4}-\\d\\d-\\d\\dT\\d\\d:\\d\\d:\\d\\d.*");
    }

    @Test
    @Order(1406)
    default void twoRoutesOnOneHostGetEachRoutesCatalogPdfTheme() {
        assumeTrue(
                target().pdfBindings(),
                "the host routes " + TckFixtures.FORM_B + " to a binding whose PDF theme is the kit's "
                        + TckFixtures.PDF_THEME_ID + " and " + TckFixtures.FORM
                        + " to one with another (datum.tck.pdf-bindings)");
        assumePrints();
        Reply host = http().get(target().baseUrl() + target().assetsPath() + "/host.json");
        assertThat(host.status()).as(host.toString()).isEqualTo(200);
        JsonNode bindings = host.json().path("bindings");
        assertThat(bindings.isObject())
                .as("host.json publishes a bindings table: " + host)
                .isTrue();
        String themeA = pdfThemeOf(bindings, TckFixtures.FORM);
        String themeB = pdfThemeOf(bindings, TckFixtures.FORM_B);
        assertThat(themeA)
                .as("the catalog gives the route " + TckFixtures.FORM + " a PDF theme: " + bindings)
                .isNotNull();
        assertThat(themeB)
                .as("the catalog gives the route " + TckFixtures.FORM_B + " a PDF theme: " + bindings)
                .isNotNull();
        assertThat(themeA)
                .as("both routes resolve to one PDF theme: configure one fixture form with another binding")
                .isNotEqualTo(themeB);
        assertThat(themeB)
                .as("the route " + TckFixtures.FORM_B
                        + " resolves to the kit's PDF theme: route it to a binding whose PDF theme is "
                        + TckFixtures.PDF_THEME_ID + ", supplied from " + TckFixtures.PDF_THEME)
                .isEqualTo(TckFixtures.PDF_THEME_ID);
        for (String[] route : new String[][] {{TckFixtures.FORM, themeA}, {TckFixtures.FORM_B, themeB}}) {
            Reply reply = post(
                    "/pdf",
                    TckFixtures.wrapped(
                            TckFixtures.envelope(route[0], TckFixtures.VERSION, TckFixtures.controlValues("CTL-01"))));
            assertThat(reply.status())
                    .as("the PDF of " + route[0] + ": " + reply)
                    .isEqualTo(200);
            assertThat(reply.bytesAsText()).startsWith("%PDF-");
            assertThat(decoded(reply, "X-Datum-Pdf-Theme"))
                    .as("X-Datum-Pdf-Theme of " + route[0])
                    .isEqualTo(route[1]);
            // What the PDF was drawn under, not what the header says: the kit's theme draws its text in PDF_THEME_TEXT.
            boolean drawn = PdfColours.setsFillColour(reply.body(), TckFixtures.PDF_THEME_TEXT);
            if (TckFixtures.PDF_THEME_ID.equals(route[1])) {
                assertThat(drawn)
                        .as("the PDF of " + route[0] + " is drawn under " + TckFixtures.PDF_THEME_ID + " (fill colour "
                                + TckFixtures.PDF_THEME_TEXT
                                + " in its content streams), not only named in X-Datum-Pdf-Theme")
                        .isTrue();
            } else {
                assertThat(drawn)
                        .as("the PDF of " + route[0] + " carries " + TckFixtures.PDF_THEME_ID
                                + "'s text colour, but its route's PDF theme is " + route[1])
                        .isFalse();
            }
        }
    }

    @Test
    @Order(1407)
    default void aChangedFileVouchesForNoSignerAndAnAddedUpdateIsTold() {
        assumeTrue(target().pdfSigning(), "the host holds no signing key (datum.tck.pdf-signing)");
        Reply reply = post("/pdf", TckFixtures.wrapped(TckFixtures.envelope("CTL-01")));
        assertThat(reply.status()).as(reply.toString()).isEqualTo(200);
        // One bit of the header's binary comment: the file still reads, and no longer hashes to what was signed.
        byte[] changed = reply.body().clone();
        int at = 0;
        while (at < changed.length && (changed[at] & 0x80) == 0) {
            at++;
        }
        assertThat(at).as("the PDF has a binary comment in its header").isLessThan(64);
        changed[at] ^= 0x01;
        JsonNode broken = onlySignature(changed);
        assertThat(broken.path("digestMatches").asBoolean(true))
                .as(broken.toString())
                .isFalse();
        assertThat(broken.path("intact").asBoolean(true)).as(broken.toString()).isFalse();
        assertThat(broken.path("trust").asString())
                .as("a signature that is not intact places no signer: " + broken)
                .isEqualTo("unknown");

        JsonNode followed = onlySignature(appended(reply.body(), COMMENT));
        assertThat(followed.path("coversDocument").asBoolean(true))
                .as(followed.toString())
                .isFalse();
        JsonNode later = followed.path("laterRevisions");
        assertThat(later.path("revisions").isInt()
                        && later.path("changes").isArray()
                        && later.has("permitted")
                        && later.path("reliedOnSignatures").isArray())
                .as("laterRevisions says what followed: " + followed)
                .isTrue();
        boolean certifies = !followed.path("certification").isNull();
        if (certifies) {
            assertThat(followed.path("certificationState").asString(""))
                    .as("something follows the signature: " + followed)
                    .isIn("allowed", "broken", "changed");
        } else {
            assertThat(followed.path("certificationState").isNull())
                    .as("a signature that certifies nothing: " + followed)
                    .isTrue();
        }
        boolean allowed = "allowed".equals(followed.path("certificationState").asString(""));
        assertIntact(followed, allowed, allowed ? "self_signed" : "unknown");

        JsonNode revised = onlySignature(updated(reply.body()));
        assertThat(revised.path("coversDocument").asBoolean(true))
                .as(revised.toString())
                .isFalse();
        assertThat(revised.path("certificationState").asString(null))
                .as(revised.toString())
                .isEqualTo(certifies ? "broken" : null);
        assertIntact(revised, false, "unknown");
        JsonNode update = revised.path("laterRevisions");
        assertThat(update.path("revisions").asInt(-1)).as(revised.toString()).isEqualTo(1);
        assertThat(update.path("permitted"))
                .as("an update the seal does not allow, null for a seal that certifies nothing: " + revised)
                .isEqualTo(TckFixtures.JSON.readTree(certifies ? "false" : "null"));
        assertThat(update.path("changes").isEmpty())
                .as("laterRevisions lists what the update changed: " + revised)
                .isFalse();
        for (JsonNode change : update.path("changes")) {
            for (String member : List.of("ref", "kind", "detail")) {
                assertThat(change.path(member).isString())
                        .as(member + " in " + change)
                        .isTrue();
            }
        }
    }

    @Test
    @Order(1408)
    default void theBodyIsTheDocumentTheLayoutTheLocaleAndTheOptionsAndNothingElse() {
        for (String body : List.of("[]", "1", "{}", "{\"document\":[]}")) {
            assertRefused(post("/pdf", body), 400, "bad_document", body);
        }
        ObjectNode document = TckFixtures.envelope("CTL-01");
        for (String more : List.of(
                "\"datum-tck\":1",
                "\"template\":\"JVBERi0xLjc=\"",
                "\"layoutId\":5",
                "\"layoutId\":\"\"",
                "\"layoutId\":\"" + "x".repeat(129) + "\"",
                "\"locale\":5",
                "\"locale\":\"en CA\"",
                "\"locale\":\"" + "x".repeat(33) + "\"",
                "\"options\":5",
                "\"options\":{\"datum-tck\":1}",
                "\"options\":{\"fonts\":\"datum-tck\"}",
                "\"options\":{\"fonts\":\"ALL\"}",
                "\"options\":{\"compact\":\"yes\"}",
                "\"options\":{\"tagged\":1}",
                "\"options\":{\"pdfa\":\"9z\"}")) {
            assertRefused(post("/pdf", bodyOf(document, more)), 400, "bad_document", more);
        }
        // The limit counts characters, not UTF-16 units or bytes.
        assertRefused(
                post("/pdf", bodyOf(document, "\"layoutId\":\"" + "\uD83D\uDE00".repeat(128) + "\"")),
                404,
                "layout.notFound",
                "a layoutId of 128 characters");
        String layout = "\"layoutId\":\"datum-tck-no-such-layout\"";
        for (String more :
                List.of("", layout + ",\"template\":{\"data\":\"JVBERi0xLjc=\"}", layout + ",\"datum-tck\":1")) {
            assertRefused(post("/pdf/fill", bodyOf(document, more)), 400, "bad_document", "fill with " + more);
        }
        if (target().pdfSigning()) {
            assertRefused(
                    post("/pdf/sign", bodyOf(document, "\"datum-tck\":1")),
                    400,
                    "bad_document",
                    "sign with another member");
        }
    }

    @Test
    @Order(1409)
    default void aBodyThatDoesNotReadOrIsTooLargeIsRefusedAndNotRepeated() {
        Reply notJson = post("/pdf", "datum-tck-not-json");
        assertRefused(notJson, 400, "bad_document", "text that is not JSON");
        assertThat(notJson.text()).doesNotContain("datum-tck-not-json");
        String deep = "{\"document\":{\"a\":" + "[".repeat(70) + "]".repeat(70) + "}}";
        assertRefused(post("/pdf", deep), 400, "bad_document", "a document nested too deep");
        assertRefused(post("/pdf", "{\"document\":{\"a\":\"\\ud800\"}}"), 400, "bad_document", "a lone surrogate");
        assertRefused(
                post(
                        "/pdf",
                        bodyOf(TckFixtures.envelope("CTL-01"), "\"layoutId\":\"default\",\"layoutId\":\"default\"")),
                400,
                "bad_document",
                "a member given twice");
        String huge = "{\"document\":{\"pad\":\"" + "x".repeat(1024 * 1024 + 16) + "\"}}";
        assertRefused(post("/pdf", huge), 413, "bad_document", "a huge body");
        assertRefused(http().postChunkedJson(target().api("/pdf"), huge), 413, "bad_document", "a huge chunked body");
        byte[] pdf = Arrays.copyOf("%PDF-1.7\n".getBytes(StandardCharsets.US_ASCII), 20 * 1024 * 1024 + 16);
        assertRefused(
                http().post(target().api("/pdf/verify"), "application/pdf", pdf),
                413,
                "bad_document",
                "a huge file to verify");
    }

    @Test
    @Order(1410)
    default void theDefaultLayoutALocaleAndOptionsAreTaken() {
        assumePrints();
        for (String more : List.of(
                "\"layoutId\":\"default\",\"locale\":\"fr-CA\","
                        + "\"options\":{\"fonts\":\"standard\",\"compact\":true,\"tagged\":true,\"pdfa\":false}",
                "\"layoutId\":null,\"locale\":null,\"options\":null")) {
            Reply reply = post("/pdf", bodyOf(TckFixtures.envelope("CTL-01"), more));
            assertPdf(reply, more);
            assertThat(decoded(reply, "X-Datum-Layout")).as(more).isEqualTo("default");
        }
        assertThat(written("\"locale\":\"fr-CA\",\"options\":{\"tagged\":true,\"pdfa\":false}"))
                .containsPattern("/Lang ?\\(fr-CA\\)")
                .containsPattern("/MarkInfo\\b")
                .doesNotContain("pdfaid:part");
        assertThat(written("\"options\":{\"tagged\":false}")).doesNotContainPattern("/MarkInfo\\b");
        assertThat(written("\"options\":{\"pdfa\":\"2b\"}"))
                .containsPattern("pdfaid:part(?:>|=\")2\\b")
                .containsPattern("pdfaid:conformance(?:>|=\")B\\b");
    }

    @Test
    @Order(1411)
    default void aDeclaredLayoutIsPrintedFilledOrRefusedByName() {
        assumeTrue(
                target().pdfLayouts(),
                "the host has no fixture form " + TckFixtures.PDF_LAYOUTS_FORM + " (datum.tck.pdf-layouts)");
        assumePrints();
        ObjectNode document = layoutsDocument();
        for (String[] good :
                new String[][] {{"/pdf", TckFixtures.LAYOUT_GENERATED}, {"/pdf/fill", TckFixtures.LAYOUT_TEMPLATE}}) {
            Reply reply = post(good[0], bodyOf(document, "\"layoutId\":\"" + good[1] + "\""));
            assertPdf(reply, good[1] + " to " + good[0]);
            assertThat(decoded(reply, "X-Datum-Layout")).isEqualTo(good[1]);
            if (good[0].equals("/pdf/fill")) {
                assertThat(PdfColours.showsText(reply.body(), "Ada Lovelace"))
                        .as("the filled template shows the answer")
                        .isTrue();
            }
        }
        assertRefused(
                post("/pdf/fill", bodyOf(document, "\"layoutId\":\"" + TckFixtures.LAYOUT_GENERATED + "\"")),
                400,
                "layout.notTemplate",
                "fill with a layout that is not a template");
        for (String route :
                target().pdfSigning() ? List.of("/pdf/fill", "/pdf", "/pdf/sign") : List.of("/pdf/fill", "/pdf")) {
            assertRefused(
                    post(route, bodyOf(document, "\"layoutId\":\"" + TckFixtures.LAYOUT_BROKEN + "\"")),
                    422,
                    "template",
                    "a template that cannot be read to " + route);
            assertRefused(
                    post(route, bodyOf(document, "\"layoutId\":\"" + TckFixtures.LAYOUT_UNMAPPED + "\"")),
                    422,
                    "template",
                    "a template layout that cannot be used to " + route);
        }
    }

    @Test
    @Order(1412)
    default void aHostWithNoKeyServesNoCertificateAndDoesNotSign() {
        assumeTrue(!target().pdfSigning(), "the host holds a signing key (datum.tck.pdf-signing)");
        Reply certificate = http().get(target().api("/server/certificate"));
        assumeTrue(certificate.status() != 200, "the host holds a signing key, and pdf-signing was not given");
        assumeTrue(certificate.mediaType().endsWith("json"), "the certificate route is off");
        // Without a handler Spring Boot answers its own JSON error, with no Datum code.
        assumeTrue(!certificate.code().isEmpty(), "the certificate route is off");
        assertRefused(certificate, 404, "certificate.notFound", "the certificate of a host with no key");
        assumeTrue(postAs("/pdf/sign", "text/plain", "{}").status() == 415, "the sign route is off");
        assertRefused(post("/pdf/sign", "{}"), 400, "bad_document", "sign with no document");
        assertRefused(
                post("/pdf/sign", TckFixtures.wrapped(TckFixtures.envelope("CTL-02"))),
                422,
                "required",
                "sign with refused answers");
        Reply noKey = post("/pdf/sign", TckFixtures.wrapped(TckFixtures.envelope("CTL-01")));
        assertNoKey(noKey, "sign with no key");
    }

    @Test
    @Order(1413)
    default void anRsaSignatureIsCheckedOverEachSha2Digest() {
        TckFixtures.SIGNED_PDF_RESOURCES.forEach((digest, resource) -> {
            JsonNode verdict = onlySignature(TckFixtures.resource(resource));
            assertThat(verdict.path("field").asString(""))
                    .as(verdict.toString())
                    .isEqualTo("Signature1");
            assertThat(verdict.path("value").asString(""))
                    .as("an RSA signature over " + digest + ": " + verdict)
                    .isEqualTo("valid");
            for (String member : List.of("digestMatches", "certificateMatches", "intact")) {
                assertThat(verdict.path(member).asBoolean(false))
                        .as(member + " over " + digest + ": " + verdict)
                        .isTrue();
            }
            assertThat(verdict.path("trust").asString("")).isEqualTo("self_signed");
        });
        JsonNode wrongKey = onlySignature(signedAs(ECDSA_WITH_SHA256));
        assertThat(wrongKey.path("value").asString(""))
                .as("an algorithm the key is not for: " + wrongKey)
                .isEqualTo("invalid");
        assertThat(wrongKey.path("valueDetail").isNull())
                .as(wrongKey.toString())
                .isTrue();
        JsonNode keyType = onlySignature(signedAs(EC_PUBLIC_KEY));
        assertThat(keyType.path("value").asString(""))
                .as("a key type's identifier for an algorithm: " + keyType)
                .isEqualTo("unchecked");
        assertThat(keyType.path("valueDetail").asString(""))
                .as(keyType.toString())
                .isNotBlank();
        for (JsonNode verdict : List.of(wrongKey, keyType)) {
            assertThat(verdict.path("intact").asBoolean(true))
                    .as(verdict.toString())
                    .isFalse();
            assertThat(verdict.path("trust").asString(""))
                    .as(verdict.toString())
                    .isEqualTo("unknown");
        }
    }

    @Test
    @Order(1414)
    default void aPrintIsNamedAndSaysHowItWasSealed() {
        Reply printed = post("/pdf", TckFixtures.wrapped(TckFixtures.envelope("CTL-01")));
        String fill = bodyOf(layoutsDocument(), "\"layoutId\":\"" + TckFixtures.LAYOUT_TEMPLATE + "\"");
        if (printsNothing()) {
            assertRefused(
                    post("/pdf", TckFixtures.wrapped(TckFixtures.envelope("CTL-02"))),
                    422,
                    "required",
                    "refused answers on a host with no key to seal with");
            assertNoKey(printed, "a print to be sealed with no key");
            if (target().pdfLayouts()) {
                assertNoKey(post("/pdf/fill", fill), "a fill to be sealed with no key");
            }
            return;
        }
        assertPdf(printed, "the answers");
        assertFileName(printed, TckFixtures.FORM + "-default.pdf");
        assertSealTold(printed);
        if (target().pdfSigning()) {
            Reply certificate = http().get(target().api("/server/certificate"));
            assertThat(certificate.status()).as(certificate.toString()).isEqualTo(200);
            assertFileName(certificate, "server-certificate.pem");
            Reply signed = post("/pdf/sign", TckFixtures.wrapped(TckFixtures.envelope("CTL-01")));
            assertPdf(signed, "sign");
            assertFileName(signed, TckFixtures.FORM + "-default-signed.pdf");
            assertSealTold(signed);
            assertThat(decoded(signed, "X-Datum-Seal-Note"))
                    .as("the server's own seal")
                    .isNotEqualTo("timestamp.testSeal");
        }
        if (target().pdfLayouts()) {
            Reply filled = post("/pdf/fill", fill);
            assertPdf(filled, "fill");
            assertFileName(filled, TckFixtures.PDF_LAYOUTS_FORM + "-" + TckFixtures.LAYOUT_TEMPLATE + "-filled.pdf");
            assertSealTold(filled);
        }
    }

    @Test
    @Order(1415)
    default void verifyTellsEveryMemberOfASignature() {
        byte[] pdf = TckFixtures.resource(TckFixtures.SIGNED_PDF_RESOURCES.get("SHA-256"));
        JsonNode expected = TckFixtures.JSON.readTree(SIGNED_VERDICT);
        JsonNode report = reportOn(pdf);
        assertThat(report.path("attachments"))
                .as("attachments of a file with none")
                .isEmpty();
        assertVerdict(signatureOf(report), expected);
        JsonNode followed = onlySignature(updated(pdf));
        assertFollowed(followed, expected);
        assertThat(followed.path("changedAfter")).as(followed.toString()).isEmpty();
        assertThat(followed.path("certificationState").isNull())
                .as(followed.toString())
                .isTrue();

        byte[] detailed = TckFixtures.resource(TckFixtures.SIGNED_DETAILS_PDF_RESOURCE);
        ObjectNode details = ((ObjectNode) expected.deepCopy());
        details.setAll((ObjectNode) TckFixtures.JSON.readTree(DETAILED_VERDICT));
        JsonNode told = reportOn(detailed);
        assertThat(told.path("attachments"))
                .as("attachments of a file with one")
                .isEqualTo(TckFixtures.JSON.readTree(DETAILED_ATTACHMENTS));
        assertThat(told.path("documentId")).isEqualTo(details.path("signedDocumentId"));
        assertThat(told.path("documentIdSource").asString("")).isEqualTo("signed");
        assertVerdict(signatureOf(told), details);
        JsonNode rewritten = onlySignature(withItsSignatureRewritten(detailed));
        assertFollowed(rewritten, details);
        assertThat(rewritten.path("changedAfter"))
                .as(rewritten.toString())
                .isEqualTo(TckFixtures.JSON.readTree("{\"reason\":\"Order refused\",\"location\":null}"));
        assertThat(rewritten.path("certificationState").asString(""))
                .as(rewritten.toString())
                .isEqualTo("broken");

        String stamped = new String(
                TckFixtures.resource(TckFixtures.SIGNED_TIMESTAMPED_PDF_RESOURCE), StandardCharsets.US_ASCII);
        assertUnnamed(onlySignature(nameThatIsNoUtf32(stamped).getBytes(StandardCharsets.US_ASCII)));
        JsonNode unnamed = onlySignature(namesThatAreNoText(stamped).getBytes(StandardCharsets.US_ASCII));
        assertUnnamed(unnamed);
        JsonNode timestamp = unnamed.path("timestamp");
        assertThat(timestamp.path("verified").asBoolean(true))
                .as(timestamp.toString())
                .isFalse();
        assertThat(timestamp.path("trust").asString(""))
                .as(timestamp.toString())
                .isEqualTo("invalid");
    }

    /**
     * The timestamped file with bit 7 of one letter set in every "Datum kit" its certificates and signatures name: the
     * signer's name and its authority's are no UTF-8, and an unchecked decoder reads half a surrogate pair there.
     */
    private static String namesThatAreNoText(String text) {
        return text.replace("6d206b6974", "ed206b6974");
    }

    /**
     * The timestamped file with every "Datum kit office", its signer's name, a UniversalString of as many octets that
     * opens with the two halves of a surrogate pair: UTF-32 has neither, though a decoder that takes them makes one
     * character.
     */
    private static String nameThatIsNoUtf32(String text) {
        return text.replace("0c10446174756d206b6974206f6666696365", "1c100000d83d0000de000000006100000062");
    }

    /** The signature is reported with no certificate that reads, and does not count. */
    private static void assertUnnamed(JsonNode verdict) {
        assertThat(verdict.path("digestMatches").asBoolean(false))
                .as(verdict.toString())
                .isTrue();
        assertThat(verdict.path("certificateMatches").asBoolean(true))
                .as(verdict.toString())
                .isFalse();
        assertThat(verdict.path("value").asString("")).as(verdict.toString()).isEqualTo("unchecked");
        assertThat(verdict.path("valueDetail").asString(""))
                .as(verdict.toString())
                .isNotEmpty();
        for (String member : List.of("signer", "signerSource")) {
            assertThat(verdict.path(member).isNull())
                    .as(member + " in " + verdict)
                    .isTrue();
        }
        assertIntact(verdict, false, "unknown");
    }

    /** The signature's every member has the value expected. */
    private static void assertVerdict(JsonNode verdict, JsonNode expected) {
        for (String member : VERDICT_MEMBERS) {
            assertThat(verdict.path(member)).as(member).isEqualTo(expected.path(member));
        }
    }

    /** The signature is told to be followed by an update, and keeps what its own revision gives. */
    private static void assertFollowed(JsonNode followed, JsonNode expected) {
        assertThat(followed.path("laterRevisions").isObject())
                .as(followed.toString())
                .isTrue();
        for (String member : SIGNED_MEMBERS) {
            assertThat(followed.path(member))
                    .as(member + " of a signature that an update follows")
                    .isEqualTo(expected.path(member));
        }
        assertThat(followed.path("coversDocument").asBoolean(true))
                .as(followed.toString())
                .isFalse();
        for (String member : List.of("digestMatches", "laterSignaturesHold")) {
            assertThat(followed.path(member).asBoolean(false))
                    .as(member + " in " + followed)
                    .isTrue();
        }
    }

    @Test
    @Order(1416)
    default void aLayoutThatAsksForASignatureIsToldOrRefusedOnAHostWithNoKey() {
        assumeTrue(
                target().pdfLayouts(),
                "the host has no fixture form " + TckFixtures.PDF_LAYOUTS_FORM + " (datum.tck.pdf-layouts)");
        assumeTrue(!target().pdfSigning() && !target().pdfSeal(), "the host holds a signing key or seals its PDFs");
        assumeTrue(
                http().get(target().api("/server/certificate")).status() != 200,
                "the host holds a signing key, and pdf-signing was not given");
        Reply unsigned =
                post("/pdf", bodyOf(layoutsDocument(), "\"layoutId\":\"" + TckFixtures.LAYOUT_SIGNATURE + "\""));
        assertPdf(unsigned, "a layout that asks for a signature");
        assertThat(unsigned.header("X-Signed-By")).as("a host with no key").isEmpty();
        assertThat(decoded(unsigned, "X-Datum-Seal-Note")).isEqualTo("seal.missing");
        assertNoKey(
                post(
                        "/pdf",
                        bodyOf(layoutsDocument(), "\"layoutId\":\"" + TckFixtures.LAYOUT_SIGNATURE_REQUIRED + "\"")),
                "a layout that requires a signature");
        Reply chosen = post("/pdf", bodyOf(layoutsDocument(), ""));
        assertPdf(chosen, "the layout the answer chose");
        assertThat(decoded(chosen, "X-Datum-Layout")).isEqualTo(TckFixtures.LAYOUT_GENERATED);
        assertNoKey(
                post("/pdf", bodyOf(layoutsDocument("Grace Hopper"), "")),
                "a default layout that requires a signature");
        assertNoKey(
                post("/pdf", bodyOf(chosenBy("Grace Hopper"), "")),
                "a layout the answer chose that requires a signature");
    }

    @Test
    @Order(1417)
    default void aLayoutThatAsksForASignatureIsSealedOnAHostWithAKey() {
        assumeTrue(target().pdfSigning(), "the host holds no signing key (datum.tck.pdf-signing)");
        assumeTrue(
                target().pdfLayouts(),
                "the host has no fixture form " + TckFixtures.PDF_CHOSEN_LAYOUTS_FORM + " (datum.tck.pdf-layouts)");
        // What the host asks for on each route: the signature of the layout that leaves both to it, printed first.
        Map<String, HostSeal> hosts = new HashMap<>();
        assertSealed("Grace Hopper", null, TckFixtures.LAYOUT_SIGNATURE_REQUIRED, hosts);
        assertSealed("Alan Turing", null, TckFixtures.LAYOUT_SIGNATURE_OWN, hosts);
        assertSealed("Ada Lovelace", TckFixtures.LAYOUT_SIGNATURE_OWN, TckFixtures.LAYOUT_SIGNATURE_OWN, hosts);
        assertSealed("Katherine Johnson", null, TckFixtures.LAYOUT_SIGNATURE_LOOSE, hosts);
        assertSealed("Dorothy Vaughan", null, TckFixtures.LAYOUT_SIGNATURE_ROOT, hosts);
    }

    /** What a host's own settings give a signature: its certification, or null, and its {@code X-Timestamped}. */
    record HostSeal(String certification, String timestamped) {}

    /** Which of two certifications permits less after the signature; null, an approval signature, permits the most. */
    private static String stricter(String one, String other) {
        return Stream.of("noChanges", "formFilling", "annotations")
                .filter(level -> level.equals(one) || level.equals(other))
                .findFirst()
                .orElse(null);
    }

    /**
     * The answers print and sign as this layout, sealed with a test certificate and with the server's own key, and the
     * layout never loosens the host's seal.
     */
    private void assertSealed(String name, String asked, String layout, Map<String, HostSeal> hosts) {
        for (String route : List.of("/pdf", "/pdf/sign")) {
            String what = layout + " to " + route + (asked == null ? ", chosen by the answer" : ", asked for");
            Reply reply = post(route, bodyOf(chosenBy(name), asked == null ? "" : "\"layoutId\":\"" + asked + "\""));
            assertPdf(reply, what);
            assertThat(decoded(reply, "X-Datum-Layout")).as(what).isEqualTo(layout);
            boolean test = route.equals("/pdf");
            assertThat(decoded(reply, "X-Signed-By")).as(what).isNotBlank();
            assertThat(decoded(reply, "X-Signed-By").startsWith("Datum test seal"))
                    .as(what + " is sealed with a test certificate")
                    .isEqualTo(test);
            if (test) {
                assertThat(decoded(reply, "X-Datum-Seal-Note")).as(what).isEqualTo("timestamp.testSeal");
            }
            JsonNode verdict = onlySignature(reply.body());
            assertThat(verdict.path("value").asString(""))
                    .as(verdict.toString())
                    .isEqualTo("valid");
            assertIntact(verdict, true, test ? "self_signed" : "site");
            if (test) {
                assertThat(verdict.path("reason").asString(""))
                        .as(verdict.toString())
                        .isEqualTo(TEST_REASON);
            }
            String certification = verdict.path("certification").asString(null);
            String timestamped = reply.header("X-Timestamped").orElse(null);
            HostSeal host = hosts.computeIfAbsent(route, key -> new HostSeal(certification, timestamped));
            boolean root = layout.equals(TckFixtures.LAYOUT_SIGNATURE_ROOT);
            boolean own = root || layout.equals(TckFixtures.LAYOUT_SIGNATURE_OWN);
            assertThat(certification)
                    .as("certification of " + what)
                    .isEqualTo(
                            own
                                    ? stricter(host.certification(), root ? "noChanges" : "formFilling")
                                    : host.certification());
            if (layout.equals(TckFixtures.LAYOUT_SIGNATURE_LOOSE)) {
                assertThat(timestamped).as("X-Timestamped of " + what).isEqualTo(host.timestamped());
            }
            if (own) {
                assertThat(verdict.path("location").asString(""))
                        .as(verdict.toString())
                        .isEqualTo("Ottawa");
                assertThat(verdict.path("commitment"))
                        .isEqualTo(TckFixtures.JSON.readTree(
                                "{\"type\":\"approval\",\"statement\":\"Approved as filed.\"}"));
                if (!test) {
                    assertThat(verdict.path("reason").asString(""))
                            .as(verdict.toString())
                            .isEqualTo("Order filed");
                }
            }
        }
    }

    @Test
    @Order(1418)
    default void aSignatureSomethingFollowsIsIntactOnlyWhenItsCertificationPermitsIt() {
        byte[] detailed = TckFixtures.resource(TckFixtures.SIGNED_DETAILS_PDF_RESOURCE);
        String again = new String(
                TckFixtures.resource(TckFixtures.SIGNED_DETAILS_COUNTERSIGNATURE_RESOURCE), StandardCharsets.US_ASCII);
        JsonNode twice = reportOn(appended(detailed, again));
        assertThat(twice.path("signatures")).as(twice.toString()).hasSize(2);
        JsonNode office = signatureOf(twice, "Office");
        JsonNode clerk = signatureOf(twice, "Clerk");
        assertThat(office.path("value").asString("")).as(office.toString()).isEqualTo("valid");
        assertThat(office.path("coversDocument").asBoolean(true))
                .as(office.toString())
                .isFalse();
        assertIntact(office, true, "self_signed");
        assertHeld(office, true, "allowed");
        assertThat(office.path("laterRevisions").path("permitted").asBoolean(false))
                .as(office.toString())
                .isTrue();
        JsonNode reliedOn = office.path("laterRevisions").path("reliedOnSignatures");
        assertThat(reliedOn).as(office.toString()).hasSize(1);
        assertThat(reliedOn.path(0).path("field").asString("")).isEqualTo("Clerk");
        assertThat(reliedOn.path(0).path("byteRange")).isEqualTo(clerk.path("byteRange"));
        assertThat(clerk.path("value").asString("")).as(clerk.toString()).isEqualTo("valid");
        assertThat(clerk.path("coversDocument").asBoolean(false))
                .as(clerk.toString())
                .isTrue();
        assertIntact(clerk, true, "self_signed");
        assertThat(twice.path("documentIdSource").asString("")).isEqualTo("signed");

        JsonNode wrong = reportOn(appended(detailed, lastDigitChanged(again)));
        JsonNode second = signatureOf(wrong, "Clerk");
        assertThat(second.path("value").asString("")).as(second.toString()).isEqualTo("invalid");
        assertIntact(second, false, "unknown");
        JsonNode first = signatureOf(wrong, "Office");
        assertThat(first.path("value").asString("")).as(first.toString()).isEqualTo("valid");
        assertIntact(first, false, "unknown");
        assertHeld(first, false, "broken");
        assertThat(wrong.path("documentIdSource").asString(""))
                .as("no signature is intact")
                .isEqualTo("current");

        JsonNode rewritten = reportOn(withItsSignatureRewritten(detailed));
        JsonNode plain = reportOn(updated(TckFixtures.resource(TckFixtures.SIGNED_PDF_RESOURCES.get("SHA-256"))));
        for (JsonNode report : List.of(rewritten, plain)) {
            JsonNode followed = signatureOf(report);
            assertThat(followed.path("value").asString(""))
                    .as(followed.toString())
                    .isEqualTo("valid");
            assertIntact(followed, false, "unknown");
        }
        assertThat(rewritten.path("documentIdSource").asString(""))
                .as("a file changed after it was signed")
                .isEqualTo("current");

        JsonNode allowed = onlySignature(appended(detailed, COMMENT));
        assertThat(allowed.path("value").asString("")).as(allowed.toString()).isEqualTo("valid");
        assertThat(allowed.path("coversDocument").asBoolean(true))
                .as(allowed.toString())
                .isFalse();
        assertHeld(allowed, true, "allowed");
        assertIntact(allowed, true, "self_signed");
        JsonNode locked = reportOn(appended(TckFixtures.resource(TckFixtures.SIGNED_NO_CHANGES_PDF_RESOURCE), COMMENT));
        JsonNode broken = signatureOf(locked);
        assertThat(broken.path("value").asString("")).as(broken.toString()).isEqualTo("valid");
        assertThat(broken.path("coversDocument").asBoolean(true))
                .as(broken.toString())
                .isFalse();
        assertThat(broken.path("certification").asString("")).isEqualTo("noChanges");
        assertHeld(broken, true, "broken");
        assertIntact(broken, false, "unknown");
        assertThat(locked.path("documentIdSource").asString(""))
                .as("no signature is intact: " + locked)
                .isNotEqualTo("signed");
    }

    @Test
    @Order(1419)
    default void aTimestampThatDoesNotHoldIsNotCountedAndIsAWarning() {
        String stamped = new String(
                TckFixtures.resource(TckFixtures.SIGNED_TIMESTAMPED_PDF_RESOURCE), StandardCharsets.US_ASCII);
        assertTimestamp(stamped, true);
        assertTimestamp(lastDigitChanged(stamped), false);
        assertTimestamp(tokenOfAnUnknownAlgorithm(stamped), false);
    }

    /** The signature of this file is intact, and its timestamp holds or is not counted, which the warnings tell. */
    private void assertTimestamp(String pdf, boolean holds) {
        JsonNode report = reportOn(pdf.getBytes(StandardCharsets.US_ASCII));
        JsonNode verdict = signatureOf(report);
        assertThat(verdict.path("field").asString("")).isEqualTo("Signature1");
        assertThat(verdict.path("value").asString("")).as(verdict.toString()).isEqualTo("valid");
        assertIntact(verdict, true, "self_signed");
        JsonNode timestamp = verdict.path("timestamp");
        assertThat(timestamp.path("coversSignature").asBoolean(false))
                .as(timestamp.toString())
                .isTrue();
        assertThat(timestamp.path("verified").asBoolean(!holds))
                .as(timestamp.toString())
                .isEqualTo(holds);
        assertThat(timestamp.path("trust").asString("")).isEqualTo(holds ? "unknown" : "invalid");
        assertThat(timestamp.path("problem").asString(null))
                .as(timestamp.toString())
                .isEqualTo(holds ? null : "signature");
        List<String> naming = new ArrayList<>();
        report.path("warnings").forEach(warning -> {
            if (warning.asString("").contains("Signature1")) {
                naming.add(warning.asString(""));
            }
        });
        assertThat(naming.isEmpty())
                .as("the warnings " + report.path("warnings")
                        + " name the signature only when its timestamp is not counted")
                .isEqualTo(holds);
    }

    /** The text of a signed file, or of an update, with the last digit of what its {@code /Contents} holds changed. */
    private static String lastDigitChanged(String text) {
        return Pattern.compile("([1-9a-f])(0+> >>)")
                .matcher(text)
                .replaceFirst(found -> (found.group(1).equals("1") ? "2" : "1") + found.group(2));
    }

    /** The timestamped file with its token's own signature algorithm, ecdsa-with-SHA256, one nobody has assigned. */
    private static String tokenOfAnUnknownAlgorithm(String text) {
        String known = "2a8648ce3d040302";
        int at = text.lastIndexOf(known);
        return text.substring(0, at) + "2a8648ce3d04037f" + text.substring(at + known.length());
    }

    /** The signature of this field in a report. */
    private static JsonNode signatureOf(JsonNode report, String field) {
        for (JsonNode signature : report.path("signatures")) {
            if (field.equals(signature.path("field").asString(""))) {
                return signature;
            }
        }
        throw new AssertionError("no signature " + field + " in " + report);
    }

    private static void assertIntact(JsonNode verdict, boolean intact, String trust) {
        assertThat(verdict.path("intact").asBoolean(!intact))
                .as("intact in " + verdict)
                .isEqualTo(intact);
        assertThat(verdict.path("trust").asString("")).as("trust in " + verdict).isEqualTo(trust);
    }

    private static void assertHeld(JsonNode verdict, boolean laterSignaturesHold, String certificationState) {
        assertThat(verdict.path("laterSignaturesHold").asBoolean(!laterSignaturesHold))
                .as("laterSignaturesHold in " + verdict)
                .isEqualTo(laterSignaturesHold);
        assertThat(verdict.path("certificationState").asString(""))
                .as("certificationState in " + verdict)
                .isEqualTo(certificationState);
    }

    /** The answers of the fixture whose name chooses the layout. */
    private static ObjectNode chosenBy(String name) {
        return TckFixtures.envelope(
                TckFixtures.PDF_CHOSEN_LAYOUTS_FORM,
                TckFixtures.VERSION,
                TckFixtures.JSON.createObjectNode().put("name", name));
    }

    /** The answers of the PDF layouts fixture, the ones that choose its generated layout. */
    private static ObjectNode layoutsDocument() {
        return layoutsDocument("Ada Lovelace");
    }

    private static ObjectNode layoutsDocument(String name) {
        return TckFixtures.envelope(
                TckFixtures.PDF_LAYOUTS_FORM,
                TckFixtures.VERSION,
                TckFixtures.JSON.createObjectNode().put("name", name));
    }

    /** The PDF theme {@code host.json}'s {@code bindings} gives a form route: its binding's catalog entry (else the default's). */
    private static String pdfThemeOf(JsonNode bindings, String formKey) {
        JsonNode routed = bindings.path("routes").path(formKey);
        String binding =
                routed.isString() ? routed.asString() : bindings.path("default").asString("");
        for (JsonNode entry : bindings.path("catalog")) {
            if (binding.equals(entry.path("id").asString())) {
                return entry.path("pdfTheme").isString()
                        ? entry.path("pdfTheme").asString()
                        : null;
            }
        }
        return null;
    }
}
