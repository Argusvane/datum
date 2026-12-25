package com.argusvane.datum.pdf.config;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;

import com.argusvane.datum.pdf.PdfFonts;
import com.argusvane.datum.pdf.SealPreset;
import com.argusvane.datum.pdf.spring.DatumPdfProperties;
import com.argusvane.datum.pdf.spring.DatumPdfVerifyProperties;
import java.util.List;
import java.util.Map;
import org.junit.jupiter.api.Test;
import org.springframework.boot.context.properties.bind.Binder;
import org.springframework.boot.context.properties.source.MapConfigurationPropertySource;

/** {@code datum.pdf.*} converted for the service: the defaults, the documented words, and words that name nothing. */
class DatumPdfPropertiesTest {

    private static DatumPdfProperties bound(Map<String, String> values) {
        return new Binder(new MapConfigurationPropertySource(values))
                .bindOrCreate("datum.pdf", DatumPdfProperties.class);
    }

    @Test
    void theDefaultsAreTwoFontsAndNoSeal() {
        DatumPdfProperties properties = bound(Map.of());
        assertThat(properties.enabled()).isTrue();
        assertThat(properties.toSettings().fontPack()).isEqualTo(PdfFonts.Pack.DEFAULT);
        SealPreset seal = properties.toSettings().sealPreset();
        assertThat(seal.enabled()).isFalse();
        assertThat(seal.certify()).isEqualTo(SealPreset.Certify.NO_CHANGES);
        assertThat(seal.timestamp()).isTrue();
        assertThat(properties.signing().tsa().timeout().toSeconds()).isEqualTo(10);
    }

    /** The literal defaults (kept for the configuration metadata) are the library's. */
    @Test
    void theDefaultsAreTheSettingsDefaults() {
        PdfSettings settings = bound(Map.of()).toSettings();
        assertThat(settings).usingRecursiveComparison().isEqualTo(PdfSettings.defaults());
        assertThat(PdfSettings.defaults().fontPack()).isEqualTo(PdfFonts.Pack.DEFAULT);
    }

    @Test
    void thePresetReadsTheBriefsWords() {
        DatumPdfProperties properties = bound(Map.of(
                "datum.pdf.fonts", "ALL",
                "datum.pdf.seal.enabled", "true",
                "datum.pdf.seal.certify", "annotate",
                "datum.pdf.seal.timestamp", "false",
                "datum.pdf.seal.layouts", "copy",
                "datum.pdf.seal.reason", " ",
                "datum.pdf.seal.visible", "false"));
        SealPreset seal = properties.toSettings().sealPreset();
        assertThat(properties.toSettings().fontPack()).isEqualTo(PdfFonts.Pack.ALL);
        assertThat(seal.certify().permissions()).isEqualTo(3);
        assertThat(seal.seals("copy")).isTrue();
        assertThat(seal.seals("summary")).isFalse();
        assertThat(seal.reason()).isNull();
        assertThat(seal.visible()).isFalse();
        assertThat(seal.timestamp()).isFalse();
    }

    @Test
    void wordsThatNameNothingFailTheStart() {
        DatumPdfProperties fonts = bound(Map.of("datum.pdf.fonts", "comic"));
        assertThatThrownBy(() -> fonts.toSettings().fontPack()).hasMessageContaining("datum.pdf.fonts");
        DatumPdfProperties seal = bound(Map.of("datum.pdf.seal.certify", "everything"));
        assertThatThrownBy(() -> seal.toSettings().sealPreset()).hasMessageContaining("datum.pdf.seal.certify");
    }

    @Test
    void aBlankNameOfABundleOrAPolicyIsNone() {
        DatumPdfProperties blank = bound(Map.of(
                "datum.pdf.signing.ssl-bundle", " ",
                "datum.pdf.signing.tsa.ssl-bundle", "",
                "datum.pdf.signing.tsa.policy", " "));
        assertThat(blank.signing().sslBundle()).isNull();
        assertThat(blank.signing().tsa().sslBundle()).isNull();
        assertThat(blank.signing().tsa().policy()).isNull();
        DatumPdfProperties set = bound(Map.of(
                "datum.pdf.signing.ssl-bundle", " signer ",
                "datum.pdf.signing.tsa.ssl-bundle", "tsa",
                "datum.pdf.signing.tsa.policy", " 1.2.3 "));
        assertThat(set.signing().sslBundle()).isEqualTo("signer");
        assertThat(set.signing().tsa().sslBundle()).isEqualTo("tsa");
        assertThat(set.signing().tsa().policy()).isEqualTo("1.2.3");
    }

    @Test
    void theTextOfThePropertiesCarriesNoCredential() {
        DatumPdfProperties properties = bound(Map.of(
                "datum.pdf.signing.tsa.url", "https://datum:url-secret@tsa.example/tsa",
                "datum.pdf.signing.tsa.bearer-token", "token-secret",
                "datum.pdf.signing.tsa.basic-password", "password-secret"));
        assertThat(properties.toSettings().signing().tsa().bearerToken()).isEqualTo("token-secret");
        assertThat(properties.toString()).contains("timeout=PT10S").doesNotContain("secret");
    }

    /** Only a value the application set wins over a settings bean's own cap, so an unset or empty property reads as not set. */
    @Test
    void theVerifyCapKnowsWhetherItWasSet() {
        for (Map<String, String> unset : List.of(
                Map.<String, String>of(),
                Map.of("datum.runtime.engine", "endive"),
                Map.of("datum.runtime.verify-max-bytes", ""))) {
            DatumPdfVerifyProperties verify = verify(unset);
            assertThat(verify.wasSet()).as(unset.toString()).isFalse();
            assertThat(verify.toBytes()).isEqualTo(PdfSettings.VERIFY_DEFAULT_BYTES);
        }
        DatumPdfVerifyProperties theDefault = verify(Map.of("datum.runtime.verify-max-bytes", "20MB"));
        assertThat(theDefault.wasSet()).as("set to the default itself").isTrue();
        assertThat(verify(Map.of("datum.runtime.verify-max-bytes", "7MB")).toBytes())
                .isEqualTo(7L * 1024 * 1024);
    }

    private static DatumPdfVerifyProperties verify(Map<String, String> values) {
        return new Binder(new MapConfigurationPropertySource(values))
                .bindOrCreate("datum.runtime", DatumPdfVerifyProperties.class);
    }
}
