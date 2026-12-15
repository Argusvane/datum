/**
 * Datum timestamp: an RFC 3161 Time-Stamp Authority, server and client, with no Spring and no Datum runtime.
 *
 * <p>An RFC 3161 timestamp server: {@link com.argusvane.datum.timestamp.TimestampQuery}
 * reads requests and writes them, {@link com.argusvane.datum.timestamp.TimestampAuthority} issues tokens
 * (Bouncy Castle's {@code tsp} package, certificates carried as given) or refuses with a
 * {@link com.argusvane.datum.timestamp.TimestampRefusal}, {@link com.argusvane.datum.timestamp.TimestampToken}
 * reads and checks tokens, {@link com.argusvane.datum.timestamp.TimestampClient} asks a named server.
 * SPIs: {@link com.argusvane.datum.timestamp.TsaKeyMaterial} and {@link com.argusvane.datum.timestamp.TsaTimeSource}
 * here, the log, serial and client stores in {@code store} ({@link com.argusvane.datum.timestamp.store.TsaSerialAllocator},
 * {@link com.argusvane.datum.timestamp.store.TsaLog}, {@link com.argusvane.datum.timestamp.store.TsaClientStore}, with
 * the in-memory {@link com.argusvane.datum.timestamp.store.InMemoryTsaLog} and the client key format), and the client's
 * HTTP seam in {@code transport} ({@link com.argusvane.datum.timestamp.transport.TsaTransport}). The DER codec, the
 * certificate rules and the key checks stay package-private in this package, which the query, the token, the authority
 * and the client all read. The endpoints, stores and auto-configuration live in the {@code web} and {@code spring}
 * sub-packages.
 */
package com.argusvane.datum.timestamp;
