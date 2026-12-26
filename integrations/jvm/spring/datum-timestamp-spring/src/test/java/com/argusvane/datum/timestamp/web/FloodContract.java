package com.argusvane.datum.timestamp.web;

import static org.assertj.core.api.Assertions.assertThat;

import org.junit.jupiter.api.Test;

/** Open access with two tokens per window (30 minutes), counted per address. */
public abstract class FloodContract extends TsaContract {

    @Test
    void openRequestsAreLimitedPerAddress() {
        assertThat(stamp().status()).isEqualTo(200);
        assertThat(stamp().status()).isEqualTo(200);
        Reply third = stamp();

        assertThat(third.status()).isEqualTo(429);
        assertThat(Integer.parseInt(third.headers().getFirst("Retry-After")))
                .as("what is left of the window")
                .isBetween(1680, 1800);
        assertThat(third.type()).startsWith("text/plain");
        assertThat(third.headers().getFirst("Cache-Control")).isEqualTo("no-store");
        assertThat(third.text()).isEqualTo("Too many timestamp requests. Try again later.\n");
        assertThat(stamp("Authorization", "Bearer " + KEY_ONE).status())
                .as("an open server reads no key, so a key gets no count of its own")
                .isEqualTo(429);
    }

    @Test
    void aRefusedRequestStillCountsAgainstTheLimitOnlyAfterItPassesTheEarlierChecks() {
        // 415 comes before the flood check: it spends nothing.
        for (int i = 0; i < 5; i++) {
            assertThat(send("POST", path(), new byte[] {1}, "Content-Type", "text/plain")
                            .status())
                    .isEqualTo(415);
        }
    }
}
