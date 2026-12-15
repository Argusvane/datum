package com.argusvane.datum.timestamp;

import static org.assertj.core.api.Assertions.assertThat;

import com.argusvane.datum.core.LibraryBoundaryRules;
import java.io.IOException;
import java.nio.file.Files;
import java.nio.file.Path;
import java.util.List;
import java.util.stream.Stream;
import org.junit.jupiter.api.Test;

/**
 * The library packages of datum-timestamp name no framework, no binding package and no JDBC, and the module holds no binding: the one
 * rule is {@link LibraryBoundaryRules} (datum-core-test-support), run here with this module's name.
 *
 * <p>Beyond that, the RFC 3161 library (the root package with its {@code store} and {@code transport} sub-packages, not
 * {@code web}) works without the Datum runtime: it may use datum-core (DatumException, Jcs), Bouncy Castle and the JDK
 * only, besides its own packages.
 */
class LibraryBoundaryTest extends LibraryBoundaryRules {

    LibraryBoundaryTest() {
        super("datum-timestamp");
    }

    /** The RFC 3161 packages use datum-core, Bouncy Castle and the JDK only. */
    @Test
    void theRootPackageImportsNoSpringAndNoDatumModuleButCore() throws IOException {
        Path root = Path.of("src/main/java/com/argusvane/datum/timestamp");
        List<Path> sources;
        try (Stream<Path> files = Files.walk(root)) {
            sources = files.filter(p -> p.toString().endsWith(".java"))
                    .filter(p -> !root.relativize(p).startsWith("web"))
                    .toList();
        }
        assertThat(sources).isNotEmpty();
        for (Path source : sources) {
            for (String line : Files.readAllLines(source)) {
                if (!line.startsWith("import ")) {
                    continue;
                }
                assertThat(line).as(source.getFileName().toString()).doesNotContain("org.springframework");
                if (line.contains("com.argusvane.datum.")) {
                    assertThat(line)
                            .as(source.getFileName().toString())
                            .containsAnyOf("com.argusvane.datum.core.", "com.argusvane.datum.timestamp.")
                            .doesNotContain("com.argusvane.datum.timestamp.web.");
                }
            }
        }
    }
}
