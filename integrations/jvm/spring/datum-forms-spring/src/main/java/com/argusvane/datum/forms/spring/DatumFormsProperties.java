package com.argusvane.datum.forms.spring;

import com.argusvane.datum.forms.FormsSettings;
import java.time.Duration;
import java.util.List;
import org.springframework.boot.context.properties.ConfigurationProperties;
import org.springframework.boot.context.properties.bind.DefaultValue;

/**
 * {@code datum.forms.*}. Builder and endpoint switches ({@code datum.builder.*}, {@code datum.web.api.*}) belong to the other modules.
 *
 * <p>The Spring binding of {@link FormsSettings}: the checks are the record's, and
 * {@link #toSettings()} is what the library reads. The defaults stay literals here so the configuration metadata
 * names them; a test holds them equal to {@link FormsSettings#defaults()}.
 *
 * @param locations Spring resource patterns of the definition files the default repository reads.
 * @param snapshots The snapshot store and the public-copy cache.
 * @param dataSources Data-source calls.
 * @param tooCostlyMemory How long a definition the kernel could not check in time is refused without another run.
 *     From 1 s to 1 h; outside that the start stops naming this property.
 * @param cache The Cache-Control values of the definition answers.
 */
@ConfigurationProperties("datum.forms")
public record DatumFormsProperties(
        @DefaultValue("classpath:/datum/forms/*.json") List<String> locations,
        @DefaultValue Snapshots snapshots,
        @DefaultValue DataSources dataSources,
        Duration tooCostlyMemory,
        @DefaultValue Cache cache) {

    public DatumFormsProperties {
        locations = locations == null ? List.of() : List.copyOf(locations);
        tooCostlyMemory = tooCostlyMemory == null ? FormsSettings.DEFAULT_TOO_COSTLY_MEMORY : tooCostlyMemory;
    }

    /** These properties as the library's settings. */
    public FormsSettings toSettings() {
        return new FormsSettings(
                locations,
                snapshots.maxEntries(),
                snapshots.publicCopyCacheSize(),
                dataSources.timeout(),
                dataSources.maxThreads(),
                tooCostlyMemory,
                cache.definition(),
                cache.snapshot());
    }

    /**
     * {@code datum.forms.cache.*}: the caching headers of the definition endpoint.
     *
     * @param definition The Cache-Control of the public copy of the current definition. The default is no-store: a
     *     definition can change at any save. The author's copy (public=false) is always no-store.
     * @param snapshot The Cache-Control of the PUBLIC copy of a version asked by hash (sha256 parameter). Unset
     *     follows {@code definition} (no-store). Opt in to a cacheable value only when the read routes are
     *     unauthenticated: a shared cache may then keep the answer, and the kernel can change a public copy's
     *     bytes under the same hash after an upgrade.
     */
    public record Cache(String definition, String snapshot) {

        public Cache {
            definition = definition == null ? FormsSettings.DEFAULT_DEFINITION_CACHE_CONTROL : definition;
        }
    }

    /**
     * Snapshot and public-copy bounds.
     *
     * @param maxEntries The most snapshots the in-memory store keeps (least recently used first out).
     * @param publicCopyCacheSize The most public copies kept, by definition hash.
     */
    public record Snapshots(
            @DefaultValue("500") int maxEntries,
            @DefaultValue("256") int publicCopyCacheSize) {

        public Snapshots {
            FormsSettings.requireAtLeastOne("datum.forms.snapshots.max-entries", maxEntries);
            FormsSettings.requireAtLeastOne("datum.forms.snapshots.public-copy-cache-size", publicCopyCacheSize);
        }
    }

    /**
     * Data-source call limits.
     *
     * @param timeout How long one provider call may take: 15 s by default.
     * @param maxThreads The most provider calls in flight at once; a hung provider can hold this many threads.
     */
    public record DataSources(
            @DefaultValue("15s") Duration timeout,
            @DefaultValue("16") int maxThreads) {

        public DataSources {
            FormsSettings.requirePositive("datum.forms.data-sources.timeout", timeout);
            FormsSettings.requireAtLeastOne("datum.forms.data-sources.max-threads", maxThreads);
        }
    }
}
