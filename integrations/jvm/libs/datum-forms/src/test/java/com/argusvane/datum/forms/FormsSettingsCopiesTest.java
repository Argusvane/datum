package com.argusvane.datum.forms;

import static org.assertj.core.api.Assertions.assertThat;

import com.argusvane.datum.core.RecordCopies;
import org.junit.jupiter.api.Test;

/** Every component of FormsSettings has a builder setter that changes it and nothing else. */
class FormsSettingsCopiesTest {

    @Test
    void everyComponentHasASetterThatChangesItAlone() throws ReflectiveOperationException {
        assertThat(RecordCopies.assertCopies(FormsSettings.defaults())).isGreaterThanOrEqualTo(4);
    }
}
