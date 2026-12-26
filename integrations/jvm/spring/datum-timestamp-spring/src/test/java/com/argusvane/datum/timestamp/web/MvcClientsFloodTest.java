package com.argusvane.datum.timestamp.web;

import static org.assertj.core.api.Assertions.assertThat;

import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.boot.webmvc.test.autoconfigure.AutoConfigureMockMvc;
import org.springframework.test.web.servlet.MockMvc;

/** Client keys with two tokens per window (30 minutes), counted per client. */
@SpringBootTest(
        classes = TsaMvcTestApp.class,
        properties = {
            "datum.tsa.enabled=true",
            "datum.tsa.allow-memory-stores=true",
            "datum.tsa.access=clients",
            "datum.tsa.signer.self-signed=true",
            "datum.tsa.flood.limit=2",
            "datum.tsa.flood.window=30m",
            "datum.tsa.clients[0]=c2931b824fd8a71cdfbdb5a24c62eaed4b9d2dde904e70cc4f1a29378bdb9102",
            "datum.tsa.clients[1]=a8a39bf8877a0b30461bbeeff9ba6aaee34de0700852894ce07d75c889c5c365",
            "spring.main.web-application-type=servlet"
        })
@AutoConfigureMockMvc
class MvcClientsFloodTest extends TsaContract {

    @Autowired
    MockMvc mvc;

    @Override
    protected Reply send(String method, String path, byte[] body, String... headers) {
        return MvcTransport.send(mvc, method, path, body, headers);
    }

    @Test
    void aClientsRequestsAreLimitedPerClientAndAnotherClientIsNot() {
        assertThat(stamp("Authorization", "Bearer " + KEY_ONE).status()).isEqualTo(200);
        assertThat(stamp("Authorization", "Bearer " + KEY_ONE).status()).isEqualTo(200);
        Reply third = stamp("Authorization", "Bearer " + KEY_ONE);

        assertThat(third.status()).isEqualTo(429);
        assertThat(Integer.parseInt(third.headers().getFirst("Retry-After")))
                .as("what is left of the window")
                .isBetween(1680, 1800);
        assertThat(stamp("Authorization", "Bearer " + KEY_TWO).status()).isEqualTo(200);
    }
}
