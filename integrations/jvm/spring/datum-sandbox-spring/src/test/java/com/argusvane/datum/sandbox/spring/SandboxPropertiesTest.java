package com.argusvane.datum.sandbox.spring;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;

import com.argusvane.datum.core.DatumConfigurationException;
import com.argusvane.datum.sandbox.diagnostics.SettingsReport.Source;
import com.argusvane.datum.sandbox.protocol.ProgramLimits;
import com.argusvane.datum.sandbox.runtime.SandboxSettings;
import com.argusvane.datum.sandbox.wasi.EngineSettings;
import java.time.Duration;
import java.util.HashMap;
import java.util.List;
import java.util.Map;
import org.assertj.core.api.InstanceOfAssertFactories;
import org.junit.jupiter.api.Test;
import org.springframework.boot.actuate.context.properties.ConfigurationPropertiesReportEndpoint;
import org.springframework.boot.actuate.endpoint.Show;
import org.springframework.boot.context.properties.EnableConfigurationProperties;
import org.springframework.boot.context.properties.bind.Binder;
import org.springframework.boot.context.properties.source.MapConfigurationPropertySource;
import org.springframework.boot.test.context.runner.ApplicationContextRunner;
import org.springframework.util.unit.DataSize;

/**
 * The Spring properties map onto {@link SandboxSettings} with the same defaults, and what is clamped is the settings' doing, not
 * the binding's: the same bounds, the same texts, and the report says which key the binding moved.
 */
class SandboxPropertiesTest {

    /** {@code datum.runtime.*} bound from pairs of a key without its prefix and a value. */
    private static DatumSandboxProperties runtime(String... pairs) {
        return bound("datum.runtime", DatumSandboxProperties.class, pairs);
    }

    /** {@code datum.host.*} bound the same way. */
    private static DatumHostProperties host(String... pairs) {
        return bound("datum.host", DatumHostProperties.class, pairs);
    }

    private static <T> T bound(String prefix, Class<T> type, String... pairs) {
        Map<String, String> values = new HashMap<>();
        for (int i = 0; i < pairs.length; i += 2) {
            values.put(prefix + "." + pairs[i], pairs[i + 1]);
        }
        return new Binder(new MapConfigurationPropertySource(values)).bindOrCreate(prefix, type);
    }

    @Test
    void thePropertiesDefaultsAreTheSettingsDefaults() {
        assertThat(runtime().toSettings()).isEqualTo(SandboxSettings.defaults());
        assertThat(runtime().toSettings(host())).isEqualTo(SandboxSettings.defaults());
        assertThat(runtime().toSettings().explain().entries())
                .allSatisfy(entry -> assertThat(entry.source()).isEqualTo(Source.DEFAULT));
    }

    @Test
    void theBytecodeAllowanceIsOffUnlessSetAndReachesTheSettings() {
        assertThat(runtime().allowBytecode()).isFalse();
        assertThat(runtime().toSettings().engine().allowBytecode()).isFalse();
        DatumSandboxProperties properties = runtime("allow-bytecode", "true");
        assertThat(properties.toSettings().engine().allowBytecode()).isTrue();
        assertThat(properties
                        .toSettings()
                        .explain()
                        .get("datum.runtime.allow-bytecode")
                        .source())
                .isEqualTo(Source.CONFIGURED);
    }

    @Test
    void theEngineKeysAreTheSettingsEngine() {
        DatumSandboxProperties properties = runtime("stop-grace", "9s", "max-strays", "11");
        assertThat(properties.toSettings().engine().engineSettings())
                .isEqualTo(new EngineSettings(Duration.ofSeconds(9), 11));
        assertThat(runtime().toSettings().engine().engineSettings()).isEqualTo(EngineSettings.defaults());
        assertThatThrownBy(runtime("stop-grace", "-1s")::toSettings)
                .isInstanceOf(DatumConfigurationException.class)
                .hasMessageContaining("datum.runtime.stop-grace");
        assertThatThrownBy(runtime("max-strays", "-2")::toSettings)
                .isInstanceOf(DatumConfigurationException.class)
                .hasMessageContaining("datum.runtime.max-strays");
    }

    @Test
    void limitsAndLifecycleAreClamped() {
        DatumSandboxProperties properties = runtime(
                "validation.time-limit", "2500ms",
                "validation.memory", "8GB",
                "pdf.concurrency", "500",
                "pdf.wait", "30s",
                "startup-budget", "2h");
        SandboxSettings settings = properties.toSettings();
        ProgramLimits limits = settings.limits(null);
        assertThat(limits.validationSeconds()).isEqualTo(2);
        assertThat(limits.validationMemory()).isEqualTo(ProgramLimits.VALIDATION_MEMORY.max());
        assertThat(limits.maxBodyBytes()).isEqualTo(ProgramLimits.BODY_BYTES.defaultValue());
        assertThat(settings.pdfSlots()).isEqualTo(64);
        assertThat(settings.pdf().slotWait()).isEqualTo(Duration.ofSeconds(10));
        assertThat(settings.lifecycle().startupBudget()).isEqualTo(Duration.ofMinutes(5));
        assertThat(runtime().toSettings().pdfSlots()).isEqualTo(Math.min(2, ProgramLimits.cpus()));
        assertThat(runtime().toSettings().pdf().slotWait()).isEqualTo(Duration.ofSeconds(2));
        assertThat(settings.explain().entries().stream()
                        .filter(entry -> entry.source() == Source.CLAMPED)
                        .map(entry -> entry.key())
                        .toList())
                .containsExactlyInAnyOrder(
                        "datum.runtime.validation.time-limit",
                        "datum.runtime.validation.memory",
                        "datum.runtime.pdf.concurrency",
                        "datum.runtime.pdf.wait",
                        "datum.runtime.startup-budget");
    }

    /** Actuator's configprops endpoint finds a record's value by the property's name, and leaves out one it cannot find. */
    @Test
    void theConfigpropsEndpointListsTheSlotWaitsUnderTheirPropertyName() {
        new ApplicationContextRunner()
                .withUserConfiguration(PropertiesOnly.class)
                .withPropertyValues("datum.runtime.pdf.wait=4s")
                .run(context -> {
                    ConfigurationPropertiesReportEndpoint endpoint =
                            new ConfigurationPropertiesReportEndpoint(List.of(), Show.ALWAYS);
                    endpoint.setApplicationContext(context);
                    Map<String, Object> runtime = endpoint.configurationPropertiesWithPrefix("datum.runtime")
                            .getContexts()
                            .get(context.getId())
                            .getBeans()
                            .values()
                            .iterator()
                            .next()
                            .getProperties();
                    assertThat(runtime.get("pdf"))
                            .asInstanceOf(InstanceOfAssertFactories.MAP)
                            .containsEntry("wait", "PT4S")
                            .doesNotContainKey("slotWait");
                    assertThat(runtime.get("validation"))
                            .asInstanceOf(InstanceOfAssertFactories.MAP)
                            .containsEntry("wait", "PT2S")
                            .doesNotContainKey("slotWait");
                });
    }

    @EnableConfigurationProperties(DatumSandboxProperties.class)
    static class PropertiesOnly {}

    @Test
    void aNegativeWarmUpOrGraceStopsTheStartNamingTheProperty() {
        assertThatThrownBy(runtime("warm-up-runs", "-3")::toSettings)
                .isInstanceOf(IllegalArgumentException.class)
                .hasMessageContaining("datum.runtime.warm-up-runs");
        assertThatThrownBy(runtime("shutdown-grace", "-10s")::toSettings)
                .isInstanceOf(IllegalArgumentException.class)
                .hasMessageContaining("datum.runtime.shutdown-grace");
    }

    /**
     * {@code datum.host.rows-cap}: unset is the program's default; a whole number is set on the settings; a number the
     * program does not read stops the start naming the property, and so does a value that is no whole number, at
     * Boot's own binding.
     */
    @Test
    void theRowCapIsSetOnTheSettingsAndAValueThatIsNoRowCountStopsTheStart() {
        assertThat(runtime().toSettings(host()).host().rowsCap()).isNull();
        DatumHostProperties bound = host("rows-cap", "2000");
        assertThat(bound.rowsCap()).isEqualTo(2000L);
        assertThat(runtime().toSettings(bound).host().rowsCap()).isEqualTo(2000L);
        for (String bad : new String[] {"0", "-1", "9007199254740992"}) {
            DatumHostProperties host = host("rows-cap", bad);
            assertThatThrownBy(() -> runtime().toSettings(host))
                    .as(bad)
                    .hasMessageContaining("datum.host.rows-cap is " + bad);
        }
        for (String bad : new String[] {"many", "1.5", "99999999999999999999"}) {
            assertThatThrownBy(() -> new Binder(new MapConfigurationPropertySource(Map.of("datum.host.rows-cap", bad)))
                            .bind("datum.host", DatumHostProperties.class))
                    .as(bad)
                    .hasMessageContaining("datum.host.rows-cap");
        }
    }

    @Test
    void theHostWordsAreSetOnTheSettingsAndAWordTheProgramDoesNotReadStopsTheStart() {
        DatumHostProperties host = host(
                "formula-errors", "warn",
                "risky-patterns", "allow",
                "time-zone", "America/Toronto",
                "unknown-fields", "reject",
                "log-level", "debug");
        assertThat(runtime().toSettings(host).host())
                .isEqualTo(new SandboxSettings.Host("warn", "allow", "America/Toronto", "reject", "debug"));
        DatumHostProperties zone = host("time-zone", "Not/AZone");
        assertThatThrownBy(() -> runtime().toSettings(zone)).hasMessageContaining("datum.host.time-zone");
        // Every word is an enum, bound relaxed as any Boot enum; Boot's own binding refuses one the program does not
        // read.
        DatumHostProperties bound = host("formula-errors", "Warn", "unknown-fields", "REJECT");
        assertThat(bound.formulaErrors()).isEqualTo(DatumHostProperties.FormulaErrors.WARN);
        assertThat(bound.unknownFields()).isEqualTo(DatumHostProperties.UnknownFields.REJECT);
        assertThatThrownBy(() -> new Binder(new MapConfigurationPropertySource(Map.of("datum.host.log-level", "loud")))
                        .bind("datum.host", DatumHostProperties.class))
                .hasMessageContaining("datum.host");
    }

    @Test
    void theDiagnosticsKeysBindOntoTheSettingsAndAWordNoModeHasStopsTheStart() {
        DatumSandboxProperties bound = runtime(
                "diagnostics.trace", "Failures",
                "diagnostics.report", "false",
                "diagnostics.capture.enabled", "true",
                "diagnostics.capture.directory", "/var/tmp/datum-captures",
                "diagnostics.capture.max-runs", "5",
                "diagnostics.capture.max-bytes", "1MB",
                "diagnostics.capture.queue-bytes", "2MB");
        SandboxSettings settings = bound.toSettings();
        assertThat(settings.diagnostics())
                .isEqualTo(new SandboxSettings.Diagnostics(
                        com.argusvane.datum.sandbox.diagnostics.TraceMode.FAILURES,
                        new com.argusvane.datum.sandbox.diagnostics.CaptureSettings(
                                true,
                                java.nio.file.Path.of("/var/tmp/datum-captures"),
                                5,
                                DataSize.ofMegabytes(1).toBytes(),
                                DataSize.ofMegabytes(2).toBytes()),
                        false));
        assertThat(settings.explain().get("datum.runtime.diagnostics.trace").source())
                .isEqualTo(Source.CONFIGURED);
        assertThat(settings.explain()
                        .get("datum.runtime.diagnostics.capture.directory")
                        .value())
                .isEqualTo("/var/tmp/datum-captures");

        DatumSandboxProperties defaults = runtime();
        assertThat(defaults.toSettings().diagnostics()).isEqualTo(SandboxSettings.Diagnostics.defaults());
        assertThatThrownBy(() -> new Binder(
                                new MapConfigurationPropertySource(Map.of("datum.runtime.diagnostics.trace", "loud")))
                        .bind("datum.runtime", DatumSandboxProperties.class))
                .hasMessageContaining("datum.runtime");
        assertThatThrownBy(runtime("diagnostics.capture.max-runs", "0")::toSettings)
                .isInstanceOf(DatumConfigurationException.class)
                .hasMessageContaining("datum.runtime.diagnostics.capture.max-runs");
    }

    /** An empty value is not set: the default is used and the report says so. */
    @Test
    void anEmptyValueReadsAsNotSet() {
        SandboxSettings settings = runtime(
                        "stop-grace", "",
                        "validation.wait", "",
                        "pdf.memory", "",
                        "diagnostics.trace", "",
                        "diagnostics.capture.directory", "")
                .toSettings(host("rows-cap", "", "time-zone", "", "log-level", ""));
        assertThat(settings).isEqualTo(SandboxSettings.defaults());
        assertThat(settings.explain().entries())
                .allSatisfy(entry -> assertThat(entry.source()).as(entry.key()).isEqualTo(Source.DEFAULT));
        assertThat(runtime().programs().sandbox()).isNull();
        assertThat(host().rowsCap()).isNull();
        assertThat(host().timeZone()).isNull();
    }

    /** The configuration metadata the IDE shows: datum.runtime.* and datum.host.* are this module's. */
    @Test
    void configurationMetadataIsGenerated() throws Exception {
        try (java.io.InputStream in =
                getClass().getClassLoader().getResourceAsStream("META-INF/spring-configuration-metadata.json")) {
            assertThat(in).isNotNull();
            String metadata = new String(in.readAllBytes(), java.nio.charset.StandardCharsets.UTF_8);
            assertThat(metadata)
                    .contains(
                            "datum.runtime.fail-fast",
                            "datum.runtime.allow-bytecode",
                            "datum.runtime.validation.concurrency",
                            "datum.runtime.stop-grace",
                            "datum.runtime.max-strays",
                            "datum.runtime.programs.sandbox",
                            "datum.host.time-zone",
                            "datum.host.unknown-fields",
                            "datum.runtime.diagnostics.trace",
                            "datum.runtime.diagnostics.report",
                            "datum.runtime.diagnostics.capture.enabled",
                            "datum.runtime.diagnostics.capture.directory",
                            "datum.runtime.diagnostics.capture.max-runs",
                            "datum.runtime.diagnostics.capture.max-bytes",
                            "datum.runtime.diagnostics.capture.queue-bytes")
                    .doesNotContain("datum.runtime.verify-max-bytes");
            // Each new key carries its description and, where it has one, its default, as the other keys do.
            assertThat(metadata)
                    .contains("Which runs get one trace line")
                    .contains("personal data")
                    .contains("\"defaultValue\": \"off\"");
        }
    }
}
