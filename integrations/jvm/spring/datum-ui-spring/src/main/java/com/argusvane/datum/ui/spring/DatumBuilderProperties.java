package com.argusvane.datum.ui.spring;

import com.argusvane.datum.ui.UiSettings;
import org.springframework.boot.context.properties.ConfigurationProperties;
import org.springframework.boot.context.properties.bind.DefaultValue;
import org.springframework.util.unit.DataSize;

/**
 * {@code datum.builder.*}: whether this application is a place where forms are authored.
 *
 * <p>Off by default. A visitor-facing site serves the form bundle only; the builder bundle (about 1.4 MB plus its
 * chunks and fonts) and the write endpoints exist when {@code datum.builder.enabled=true}.
 *
 * <p>The Spring binding of {@link UiSettings}: the asset gate and the write endpoints read the one
 * {@code UiSettings} bean made from these properties, so they cannot disagree about the switch.
 *
 * @param enabled Serve the builder bundle and register the form write endpoints.
 * @param maxDefinitionSize The largest definition a save reads; counted on the raw stream before parsing (413 over
 *     it). From 1 B to 64 MB.
 */
@ConfigurationProperties(prefix = "datum.builder")
public record DatumBuilderProperties(
        @DefaultValue("false") boolean enabled,
        @DefaultValue("1MB") DataSize maxDefinitionSize) {

    /** These properties as the library's settings; a test holds the defaults equal. */
    public UiSettings toSettings() {
        return new UiSettings(enabled, maxDefinitionSize.toBytes());
    }
}
