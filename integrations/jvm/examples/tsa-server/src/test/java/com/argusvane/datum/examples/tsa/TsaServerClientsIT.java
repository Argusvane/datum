package com.argusvane.datum.examples.tsa;

import com.argusvane.datum.starter.test.DatumTck;
import com.argusvane.datum.tck.HostTarget;
import com.argusvane.datum.tck.TsaContract;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.boot.test.web.server.LocalServerPort;

/**
 * The example for registered clients only ({@code datum.tsa.access=clients}): the host test kit's timestamp contract with a
 * client key, whose last test presents wrong keys until the server takes no more from this address.
 */
@SpringBootTest(
        webEnvironment = SpringBootTest.WebEnvironment.RANDOM_PORT,
        properties = {
            "datum.tsa.access=clients",
            // The SHA-256 of KEY, as an operator registers a client.
            "datum.tsa.clients[0]=6a5c714e222c36a8fe2a7fcbae23bd46d4abe1766da9dc0c56fa34c31f1118ea"
        })
class TsaServerClientsIT implements TsaContract {

    private static final String KEY = "a-client-key-for-this-test-only";

    @LocalServerPort
    int port;

    @Override
    public HostTarget target() {
        return DatumTck.localBuilder(port).tsaClientKey(KEY).build();
    }
}
