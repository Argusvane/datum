package com.argusvane.datum.sandbox.spring;

import com.argusvane.datum.core.BindingBoundaryRules;

/**
 * datum-sandbox-spring is a binding and nothing more: the one rule is {@link BindingBoundaryRules} (datum-core-test-support), run
 * here with this module's name.
 */
class BindingBoundaryTest extends BindingBoundaryRules {

    BindingBoundaryTest() {
        super("datum-sandbox-spring");
    }
}
