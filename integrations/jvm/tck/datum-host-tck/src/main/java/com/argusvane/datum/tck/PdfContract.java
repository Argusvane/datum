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
import java.util.Arrays;
import java.util.List;
import java.util.regex.Pattern;
import javax.naming.InvalidNameException;
import javax.naming.ldap.LdapName;
import org.junit.jupiter.api.Order;
import org.junit.jupiter.api.Test;
import tools.jackson.databind.JsonNode;
import tools.jackson.databind.node.ObjectNode;

/**
 * The server PDF routes over the fixture form with the REAL PDF program: posted answers print (and, when the host
 * holds a signing key, are sealed with a throwaway test certificate, never the server's key), refused answers do
 * not print, nor does a signed document no passkey made, sign seals with the server's own key, the server's chain is public, verify reports every member, checks an
 * RSA signature over each SHA-2 digest and vouches for no signer of a changed file, the reply's headers name the file and say how it was sealed, the body is {@code {document, layoutId, locale, options}} and nothing else, and every
 * refusal has its status and code.
 * The signing tests are assumptions on {@link HostTarget#pdfSigning()}: without a key they report as skipped, never
 * as passed. The per-route test is an assumption on {@link HostTarget#pdfBindings()}, the layouts test on
 * {@link HostTarget#pdfLayouts()}.
 */
public interface PdfContract extends HostContract {

    /** Every member a signature carries, null when it has nothing to say. */
    List<String> VERDICT_MEMBERS = List.of(
            "field",
            "value",
            "digestMatches",
            "certificateMatches",
            "coversDocument",
            "intact",
            "trust",
            "signingTime",
            "trustedAt",
            "certification",
            "timestamp",
            "laterRevisions",
            "certificationState");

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
        String text = new String(pdf, StandardCharsets.ISO_8859_1);
        int size = Integer.parseInt(last(text, "/Size (\\d+)"));
        String root = last(text, "/Root (\\d+ \\d+ R)");
        String previous = last(text, "startxref\\s+(\\d+)");
        String object = size + " 0 obj\nnull\nendobj\n";
        int at = pdf.length + 1;
        String update = "\n" + object + "xref\n" + size + " 1\n" + String.format("%010d", at) + " 00000 n \n"
                + "trailer\n<< /Size " + (size + 1) + " /Root " + root + " /Prev " + previous + " >>\nstartxref\n"
                + (at + object.length()) + "\n%%EOF\n";
        return appended(pdf, update);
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

    /** {@code X-Timestamped} says whether the file's signature carries a timestamp, and is there only when the file is signed. */
    private void assertTimestamped(Reply reply) {
        if (reply.header("X-Signed-By").isEmpty()) {
            assertThat(reply.header("X-Timestamped"))
                    .as("X-Timestamped of a file that is not signed")
                    .isEmpty();
            return;
        }
        boolean stamped = !onlySignature(reply.body()).path("timestamp").isNull();
        assertThat(reply.header("X-Timestamped")).as("X-Timestamped").hasValue(String.valueOf(stamped));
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
        assertThat(verdict.path("certificationState").asString(""))
                .as(verdict.toString())
                .isEqualTo("kept");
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

        JsonNode followed = onlySignature(appended(reply.body(), "\n% added after the signature\n"));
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
        assertThat(followed.path("certificationState").asString(""))
                .as("something follows the signature: " + followed)
                .isIn("allowed", "broken", "changed");

        JsonNode revised = onlySignature(updated(reply.body()));
        assertThat(revised.path("coversDocument").asBoolean(true))
                .as(revised.toString())
                .isFalse();
        assertThat(revised.path("certificationState").asString(""))
                .as(revised.toString())
                .isEqualTo("broken");
        JsonNode update = revised.path("laterRevisions");
        assertThat(update.path("revisions").asInt(-1)).as(revised.toString()).isEqualTo(1);
        assertThat(update.path("permitted").asBoolean(true))
                .as("an update the seal does not allow: " + revised)
                .isFalse();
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
        ObjectNode document = TckFixtures.envelope(
                TckFixtures.PDF_LAYOUTS_FORM,
                TckFixtures.VERSION,
                TckFixtures.JSON.createObjectNode().put("name", "Ada Lovelace"));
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
        assertRefused(
                post("/pdf/fill", bodyOf(document, "\"layoutId\":\"" + TckFixtures.LAYOUT_BROKEN + "\"")),
                422,
                "template",
                "a template that cannot be read");
        assertRefused(
                post("/pdf/fill", bodyOf(document, "\"layoutId\":\"" + TckFixtures.LAYOUT_UNMAPPED + "\"")),
                422,
                "template",
                "a template layout that cannot be used");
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
        assertRefused(noKey, 503, "server.unavailable", "sign with no key");
        assertThat(noKey.header("Retry-After")).isEmpty();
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
            if (digest.equals("SHA-256")) {
                assertThat(verdict.path("intact").asBoolean(false))
                        .as(verdict.toString())
                        .isTrue();
                assertThat(verdict.path("trust").asString("")).isEqualTo("self_signed");
            }
        });
    }

    @Test
    @Order(1414)
    default void aPrintIsNamedAndSaysHowItWasSealed() {
        Reply certificate = http().get(target().api("/server/certificate"));
        Reply printed = post("/pdf", TckFixtures.wrapped(TckFixtures.envelope("CTL-01")));
        assertPdf(printed, "the answers");
        assertFileName(printed, TckFixtures.FORM + "-default.pdf");
        assertTimestamped(printed);
        String note = decoded(printed, "X-Datum-Seal-Note");
        if (note != null) {
            assertThat(note).as("X-Datum-Seal-Note").isNotBlank();
        }
        if (certificate.status() == 200) {
            assertThat(note).as("X-Datum-Seal-Note of a host that has a key").isNull();
        } else if (certificate.mediaType().endsWith("json")
                && certificate.code().equals("certificate.notFound")) {
            assertThat(note != null || printed.header("X-Signed-By").isEmpty())
                    .as("a host with no key that sealed a PDF says why: " + printed)
                    .isTrue();
            assertThat(note != null || !target().pdfSeal())
                    .as("a host that seals its PDFs and has no key says so: " + printed)
                    .isTrue();
        }
        if (target().pdfSigning()) {
            assertThat(certificate.status()).as(certificate.toString()).isEqualTo(200);
            assertFileName(certificate, "server-certificate.pem");
            Reply signed = post("/pdf/sign", TckFixtures.wrapped(TckFixtures.envelope("CTL-01")));
            assertPdf(signed, "sign");
            assertFileName(signed, TckFixtures.FORM + "-default-signed.pdf");
            assertTimestamped(signed);
            assertThat(signed.header("X-Datum-Seal-Note"))
                    .as("X-Datum-Seal-Note of the server's own seal")
                    .isEmpty();
        }
        if (target().pdfLayouts()) {
            ObjectNode document = TckFixtures.envelope(
                    TckFixtures.PDF_LAYOUTS_FORM,
                    TckFixtures.VERSION,
                    TckFixtures.JSON.createObjectNode().put("name", "Ada Lovelace"));
            Reply filled = post("/pdf/fill", bodyOf(document, "\"layoutId\":\"" + TckFixtures.LAYOUT_TEMPLATE + "\""));
            assertPdf(filled, "fill");
            assertFileName(filled, TckFixtures.PDF_LAYOUTS_FORM + "-" + TckFixtures.LAYOUT_TEMPLATE + "-filled.pdf");
            assertTimestamped(filled);
        }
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
