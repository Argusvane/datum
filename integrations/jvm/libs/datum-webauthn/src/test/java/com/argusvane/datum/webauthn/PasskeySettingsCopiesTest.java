package com.argusvane.datum.webauthn;

import static org.assertj.core.api.Assertions.assertThat;

import com.argusvane.datum.core.RecordCopies;
import java.lang.reflect.RecordComponent;
import org.junit.jupiter.api.Test;

/** Every component of PasskeySettings has a withX copy that changes it and nothing else, and its text shows no secret. */
class PasskeySettingsCopiesTest {

    @Test
    void everyComponentHasACopyThatChangesItAlone() throws ReflectiveOperationException {
        assertThat(RecordCopies.assertCopies(PasskeySettings.defaults())).isGreaterThanOrEqualTo(3);
    }

    @Test
    void theTextNamesEveryComponentAndMasksTheSecret() {
        PasskeySettings settings = PasskeySettings.defaults().withRpId("example.org");
        String text =
                settings.withSecret("the HMAC key of registration challenges").toString();
        assertThat(text).contains("rpId=example.org", "secret=***").doesNotContain("HMAC");
        for (RecordComponent component : PasskeySettings.class.getRecordComponents()) {
            assertThat(text).contains(component.getName() + "=");
        }
        assertThat(settings.withSecret("").toString()).contains("secret=,");
    }
}
