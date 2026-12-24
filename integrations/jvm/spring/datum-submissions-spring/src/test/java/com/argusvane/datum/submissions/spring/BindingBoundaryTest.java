package com.argusvane.datum.submissions.spring;

import com.argusvane.datum.core.BindingBoundaryRules;

/**
 * datum-submissions-spring is a binding and nothing more: the one rule is {@link BindingBoundaryRules} (datum-core-test-support), run
 * here with this module's name.
 */
class BindingBoundaryTest extends BindingBoundaryRules {

    BindingBoundaryTest() {
        super("datum-submissions-spring");
    }
}
