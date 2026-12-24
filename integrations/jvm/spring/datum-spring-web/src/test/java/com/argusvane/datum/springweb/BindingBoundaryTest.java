package com.argusvane.datum.springweb;

import static org.assertj.core.api.Assertions.assertThat;

import com.argusvane.datum.core.BindingBoundaryRules;
import org.junit.jupiter.api.Test;

/**
 * datum-spring-web is a binding and nothing more: the one rule is {@link BindingBoundaryRules} (datum-core-test-support), run
 * here with this module's name.
 */
class BindingBoundaryTest extends BindingBoundaryRules {

    BindingBoundaryTest() {
        super("datum-spring-web");
    }

    /** A failure analyzer prints a refusal's own words; it decides no answer. */
    @Override
    protected boolean wiring(String name) {
        return super.wiring(name) || name.endsWith("FailureAnalyzer.java");
    }

    @Test
    void aFailureAnalyzerIsWiring() {
        assertThat(wiring("x/DatumConfigurationFailureAnalyzer.java")).isTrue();
    }
}
