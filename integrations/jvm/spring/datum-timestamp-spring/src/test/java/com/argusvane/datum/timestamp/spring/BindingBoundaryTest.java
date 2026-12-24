package com.argusvane.datum.timestamp.spring;

import com.argusvane.datum.core.BindingBoundaryRules;

/**
 * datum-timestamp-spring is a binding and nothing more: the one rule is {@link BindingBoundaryRules} (datum-core-test-support), run
 * here with this module's name.
 */
class BindingBoundaryTest extends BindingBoundaryRules {

    BindingBoundaryTest() {
        super("datum-timestamp-spring");
    }
}
