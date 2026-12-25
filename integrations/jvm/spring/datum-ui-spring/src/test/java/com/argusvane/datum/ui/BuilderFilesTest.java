package com.argusvane.datum.ui;

import static org.assertj.core.api.Assertions.assertThat;

import com.argusvane.datum.ui.spring.DatumBuilderProperties;
import java.util.Map;
import java.util.Set;
import org.junit.jupiter.api.Test;
import org.springframework.boot.context.properties.bind.Binder;
import org.springframework.boot.context.properties.source.MapConfigurationPropertySource;
import tools.jackson.databind.json.JsonMapper;

class BuilderFilesTest {

    private static DatumBuilderProperties bound(Map<String, String> values) {
        return new Binder(new MapConfigurationPropertySource(values))
                .bindOrCreate("datum.builder", DatumBuilderProperties.class);
    }

    @Test
    void theListAndTheNameRulesBothWithhold() {
        BuilderFiles files = new BuilderFiles(Set.of("Special/Chunk.js"));
        assertThat(files.isBuilderFile("special/chunk.js")).isTrue();
        assertThat(files.isBuilderFile("datum-builder-anything.js")).isTrue();
        assertThat(files.isBuilderFile("builder-fonts/x.woff2")).isTrue();
        assertThat(files.isBuilderFile("builder-files.json")).isTrue();
        assertThat(files.isBuilderFile("datum-form.js")).isFalse();
        assertThat(files.isBuilderFile("fonts/geist.woff2")).isFalse();
        assertThat(files.isBuilderFile(null)).isFalse();
    }

    @Test
    void theJarsListIsRead() {
        BuilderFiles files = BuilderFiles.load(
                getClass().getClassLoader(), JsonMapper.builder().build());
        assertThat(files.size()).isGreaterThan(10);
        assertThat(files.isBuilderFile("datum-builder.js")).isTrue();
    }

    @Test
    void anAbsentListLeavesTheNameRules() {
        BuilderFiles files =
                BuilderFiles.load(new ClassLoader(null) {}, JsonMapper.builder().build());
        assertThat(files.size()).isZero();
        assertThat(files.isBuilderFile("datum-builder.js")).isTrue();
    }

    @Test
    void theGateOpensOnlyWithTheSwitch() {
        BuilderFiles files = new BuilderFiles(Set.of());
        DatumBuilderProperties off = bound(Map.of());
        assertThat(new BuilderAssetGate(files, off.toSettings()).withheld("datum-builder.js"))
                .isTrue();
        assertThat(new BuilderAssetGate(files, off.toSettings()).withheld("datum-form.js"))
                .isFalse();
        DatumBuilderProperties on = bound(Map.of("datum.builder.enabled", "true"));
        assertThat(new BuilderAssetGate(files, on.toSettings()).withheld("datum-builder.js"))
                .isFalse();
        assertThat(bound(Map.of()).toSettings())
                .as("the literal defaults are the library's")
                .isEqualTo(UiSettings.defaults());
    }

    @Test
    void propertiesDefaultAndBind() {
        DatumBuilderProperties defaults = bound(Map.of());
        assertThat(defaults.enabled()).isFalse();
        assertThat(defaults.maxDefinitionSize().toBytes()).isEqualTo(1024 * 1024);
        DatumBuilderProperties set =
                bound(Map.of("datum.builder.enabled", "true", "datum.builder.max-definition-size", "256KB"));
        assertThat(set.enabled()).isTrue();
        assertThat(set.maxDefinitionSize().toBytes()).isEqualTo(256 * 1024);
    }
}
