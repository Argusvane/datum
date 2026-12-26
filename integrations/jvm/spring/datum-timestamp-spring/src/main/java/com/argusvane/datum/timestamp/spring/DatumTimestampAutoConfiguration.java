package com.argusvane.datum.timestamp.spring;

import com.argusvane.datum.core.DatumEventPublisher;
import com.argusvane.datum.core.DatumStartupCheck;
import com.argusvane.datum.core.observation.DatumObservations;
import com.argusvane.datum.springweb.autoconfigure.DatumWebAutoConfiguration;
import com.argusvane.datum.springweb.config.DatumRouteBase;
import com.argusvane.datum.springweb.config.SigningBundles;
import com.argusvane.datum.springweb.config.SpringEventPublisher;
import com.argusvane.datum.springweb.config.SpringResources;
import com.argusvane.datum.springweb.jdbc.ConditionalOnDatumDataSource;
import com.argusvane.datum.springweb.jdbc.DatumDataSource;
import com.argusvane.datum.springweb.jdbc.DatumDataSources;
import com.argusvane.datum.springweb.jdbc.DatumStoreJdbc;
import com.argusvane.datum.springweb.jdbc.JdbcSchemaInitializer;
import com.argusvane.datum.timestamp.KeyStoreTsaKeyMaterial;
import com.argusvane.datum.timestamp.SelfSignedTsaCertificate;
import com.argusvane.datum.timestamp.TimestampAuthority;
import com.argusvane.datum.timestamp.TimestampRequestCustomizer;
import com.argusvane.datum.timestamp.TsaKey;
import com.argusvane.datum.timestamp.TsaKeyException;
import com.argusvane.datum.timestamp.TsaKeyMaterial;
import com.argusvane.datum.timestamp.TsaTimeSource;
import com.argusvane.datum.timestamp.store.InMemoryTsaLog;
import com.argusvane.datum.timestamp.store.TsaClientStore;
import com.argusvane.datum.timestamp.store.TsaLog;
import com.argusvane.datum.timestamp.store.TsaSerialAllocator;
import com.argusvane.datum.timestamp.web.PropertiesTsaClientStore;
import com.argusvane.datum.timestamp.web.TsaCertificates;
import com.argusvane.datum.timestamp.web.TsaEndpoint;
import com.argusvane.datum.timestamp.web.TsaFlood;
import com.argusvane.datum.timestamp.web.TsaHealth;
import com.argusvane.datum.timestamp.web.TsaRoutes;
import com.argusvane.datum.timestamp.web.TsaSettings;
import com.argusvane.datum.web.WebSettings;
import com.argusvane.datum.web.monitoring.DatumCapability;
import com.argusvane.datum.web.monitoring.DatumHealthCheck;
import com.argusvane.datum.web.openapi.DatumEndpointCatalog;
import java.io.IOException;
import java.io.InputStream;
import java.nio.charset.StandardCharsets;
import java.security.cert.X509Certificate;
import java.time.Clock;
import java.util.ArrayList;
import java.util.List;
import javax.sql.DataSource;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.beans.factory.ObjectProvider;
import org.springframework.boot.autoconfigure.AutoConfiguration;
import org.springframework.boot.autoconfigure.condition.ConditionalOnBean;
import org.springframework.boot.autoconfigure.condition.ConditionalOnClass;
import org.springframework.boot.autoconfigure.condition.ConditionalOnMissingBean;
import org.springframework.boot.autoconfigure.condition.ConditionalOnProperty;
import org.springframework.boot.context.properties.EnableConfigurationProperties;
import org.springframework.boot.sql.init.dependency.DependsOnDatabaseInitialization;
import org.springframework.boot.ssl.SslBundles;
import org.springframework.context.ApplicationEventPublisher;
import org.springframework.context.annotation.Bean;
import org.springframework.context.annotation.Configuration;
import org.springframework.context.annotation.Import;
import org.springframework.core.annotation.Order;
import org.springframework.core.io.Resource;
import org.springframework.core.io.ResourceLoader;
import org.springframework.jdbc.core.simple.JdbcClient;
import org.springframework.transaction.PlatformTransactionManager;

/**
 * The timestamp server on Spring Boot: the RFC 3161 authority, its endpoints on MVC or WebFlux, JDBC stores,
 * health, events and OpenAPI.
 *
 * <p>Off unless {@code datum.tsa.enabled=true}: a host that does not ask has none of these beans and the paths are
 * the application's own (404). Every bean is replaceable by an application bean of the same type. Serial numbers
 * come from the {@code datum_tsa_log} table when the application has one {@code DataSource}; without it they
 * come from memory only when {@code datum.tsa.allow-memory-stores=true} acknowledges it (otherwise the start
 * fails, naming the migration); the start then says so in a WARN: serials are unique only per host, which a server
 * whose tokens are kept must not accept. The signing key comes from
 * {@code datum.tsa.signer.*} (a key store) or, for development, a self-signed certificate.
 */
@AutoConfiguration(
        after = DatumWebAutoConfiguration.class,
        afterName = {
            "org.springframework.boot.jdbc.autoconfigure.DataSourceAutoConfiguration",
            "org.springframework.boot.jdbc.autoconfigure.JdbcTemplateAutoConfiguration"
        })
@ConditionalOnProperty(prefix = "datum", name = "enabled", matchIfMissing = true)
@ConditionalOnProperty(prefix = "datum.tsa", name = "enabled", havingValue = "true")
@EnableConfigurationProperties(DatumTsaProperties.class)
public final class DatumTimestampAutoConfiguration {

    private static final Logger LOG = LoggerFactory.getLogger("datum.tsa");

    // The nested configurations are registered in their @Order, the order these beans have always been registered
    // (and so made) in: the endpoints, then the JDBC stores, then the beans below. Without it they would be registered
    // in
    // the order the compiler lists nested classes, which javac does in reverse.

    /** The endpoints on MVC or WebFlux ({@link TsaWebConfiguration}); each stack configuration carries its own condition. */
    @Configuration(proxyBeanMethods = false)
    @Order(1)
    @Import(TsaWebConfiguration.class)
    static class WebEndpointsConfiguration {}

    /**
     * JDBC serials, log and (when asked for) clients, with the application's one {@code DataSource} and Spring's JDBC.
     * Each store call is a transaction of its own under the
     * application's transaction manager when that is its only one and a JDBC manager of the data source
     * ({@link DatumStoreJdbc}), so a serial is committed before the token is signed and survives any transaction the caller
     * rolls back.
     */
    @Configuration(proxyBeanMethods = false)
    @Order(2)
    @ConditionalOnClass({DataSource.class, JdbcClient.class})
    @ConditionalOnDatumDataSource
    static class Jdbc {

        // Each store asks for the data source marked @DatumDataSource, else the single or primary one, and for
        // the module's tables to be made when datum.jdbc.initialize-schema asks and they are missing; the script makes
        // all
        // three tables, so the second and third find the first and run nothing.

        @Bean
        @ConditionalOnMissingBean(TsaSerialAllocator.class)
        @DependsOnDatabaseInitialization
        JdbcTsaSerialAllocator datumJdbcTsaSerialAllocator(
                @DatumDataSource ObjectProvider<DataSource> datumDataSource,
                ObjectProvider<DataSource> dataSource,
                ObjectProvider<JdbcSchemaInitializer> schema,
                ObjectProvider<PlatformTransactionManager> transactions,
                ObjectProvider<Clock> clock) {
            DataSource chosen = DatumDataSources.prepare(
                    datumDataSource, dataSource, schema, JdbcSchemaInitializer.Schema.TIMESTAMP);
            return new JdbcTsaSerialAllocator(
                    DatumStoreJdbc.forApplication(chosen, transactions), clock.getIfAvailable(Clock::systemUTC));
        }

        @Bean
        @ConditionalOnBean(JdbcTsaSerialAllocator.class)
        @ConditionalOnMissingBean(TsaLog.class)
        @DependsOnDatabaseInitialization
        JdbcTsaLog datumJdbcTsaLog(
                @DatumDataSource ObjectProvider<DataSource> datumDataSource,
                ObjectProvider<DataSource> dataSource,
                ObjectProvider<JdbcSchemaInitializer> schema,
                ObjectProvider<PlatformTransactionManager> transactions) {
            DataSource chosen = DatumDataSources.prepare(
                    datumDataSource, dataSource, schema, JdbcSchemaInitializer.Schema.TIMESTAMP);
            return new JdbcTsaLog(DatumStoreJdbc.forApplication(chosen, transactions));
        }

        @Bean
        @ConditionalOnProperty(prefix = "datum.tsa", name = "client-store", havingValue = "jdbc")
        @ConditionalOnMissingBean(TsaClientStore.class)
        @DependsOnDatabaseInitialization
        JdbcTsaClientStore datumJdbcTsaClientStore(
                @DatumDataSource ObjectProvider<DataSource> datumDataSource,
                ObjectProvider<DataSource> dataSource,
                ObjectProvider<JdbcSchemaInitializer> schema,
                ObjectProvider<PlatformTransactionManager> transactions,
                ObjectProvider<Clock> clock) {
            DataSource chosen = DatumDataSources.prepare(
                    datumDataSource, dataSource, schema, JdbcSchemaInitializer.Schema.TIMESTAMP);
            return new JdbcTsaClientStore(
                    DatumStoreJdbc.forApplication(chosen, transactions), clock.getIfAvailable(Clock::systemUTC));
        }
    }

    /**
     * The in-memory fallback: serials seeded from the clock (the start-up check below WARNs about it). Refused unless
     * {@code datum.tsa.allow-memory-stores=true}: a memory store is one per process,
     * so a second instance would not share it, as the passkey stores in datum-webauthn-spring.
     */
    @Bean
    @ConditionalOnMissingBean(TsaSerialAllocator.class)
    InMemoryTsaLog datumInMemoryTsaLog(TsaSettings settings, ObjectProvider<Clock> clock) {
        settings.acknowledgeMemoryStore(
                "serial allocator (datum_tsa_log)",
                "serials are seeded from the clock and unique only within this host, so a second instance, a restart after the clock was set back "
                        + "or more than 1000 tokens a millisecond could repeat one (RFC 3161 section 2.4.2)");
        return new InMemoryTsaLog(clock.getIfAvailable(Clock::systemUTC));
    }

    /**
     * The WARN for serials that come from memory: the library's start-up check, run once
     * every bean exists by datum-spring-web's runner.
     */
    @Bean
    DatumStartupCheck datumTsaSerialsStartupCheck(ObjectProvider<TsaSerialAllocator> allocators) {
        // Any in-memory allocator in the context is reported, not only a unique one: two allocators would otherwise
        // fall silent.
        return () -> allocators
                .orderedStream()
                .filter(InMemoryTsaLog.class::isInstance)
                .findFirst()
                .map(memory -> InMemoryTsaLog.startupCheck(memory).check())
                .orElse(java.util.List.of());
    }

    /** {@code datum.tsa.*} as the library reads it. */
    @Bean
    @ConditionalOnMissingBean
    TsaSettings datumTsaSettings(DatumTsaProperties properties) {
        return properties.toSettings();
    }

    @Bean
    @ConditionalOnMissingBean(TsaClientStore.class)
    PropertiesTsaClientStore datumPropertiesTsaClientStore(TsaSettings settings) {
        PropertiesTsaClientStore store = new PropertiesTsaClientStore(settings.clients());
        if (settings.access() == TsaSettings.Access.CLIENTS && store.size() == 0) {
            LOG.warn(
                    "datum.tsa.access is clients but datum.tsa.clients is empty: every request will be answered 401. "
                            + "List the SHA-256 of each client key (TsaClientKeys.hash), set datum.tsa.client-store=jdbc, or set access=open.");
        }
        return store;
    }

    @Bean
    @ConditionalOnMissingBean
    TsaFlood datumTsaFlood(ObjectProvider<Clock> clock) {
        LOG.warn(
                "Datum: the timestamp server's request counter is in memory: each application instance counts on its own. "
                        + "Supply a TsaFlood bean for one limit across instances (docs/spring.md, Rate limiting).");
        return new InMemoryTsaFlood(clock.getIfAvailable(Clock::systemUTC));
    }

    @Bean
    @ConditionalOnMissingBean
    TsaKeyMaterial datumTsaKeyMaterial(
            TsaSettings settings,
            DatumTsaProperties properties,
            ObjectProvider<Clock> clock,
            ObjectProvider<SslBundles> bundles) {
        TsaSettings.Signer signer = settings.signer();
        String bundle = properties.signer().sslBundle();
        if (bundle != null && signer.selfSigned()) {
            throw new IllegalStateException(
                    "Set only one of datum.tsa.signer.ssl-bundle and datum.tsa.signer.self-signed, not both.");
        }
        if (bundle != null) {
            SigningBundles.Lookup found = SigningBundles.key(bundles, bundle, "datum.tsa.signer.ssl-bundle");
            if (found.problem() != null) {
                throw new TsaKeyException(found.problem());
            }
            SigningBundles.Key key = found.key();
            return new KeyStoreTsaKeyMaterial(
                    key.store(), key.alias(), key.password(), clock.getIfAvailable(Clock::systemUTC));
        }
        if (signer.selfSigned()) {
            LOG.warn(
                    "datum.tsa.signer.self-signed is on: the timestamp server signs with a throw-away certificate made now, which no client "
                            + "trusts and which changes at every start. Development only; set datum.tsa.signer.ssl-bundle for anything else.");
            TsaKey key = SelfSignedTsaCertificate.create("Datum development timestamp server");
            return TsaKeyMaterial.of(key);
        }
        LOG.warn(
                "The timestamp server has no signing key (datum.tsa.signer.ssl-bundle is empty): every request will be answered with a "
                        + "systemFailure refusal and datum-tsa health is DOWN.");
        return () -> {
            throw new TsaKeyException("The site has no timestamp server certificate.");
        };
    }

    /**
     * Where the server gets its time: the application's {@link Clock} bean (the system clock without one), always
     * available. An application that must stop issuing when the clock is not trustworthy supplies its own
     * {@link TsaTimeSource} bean.
     */
    @Bean
    @ConditionalOnMissingBean
    TsaTimeSource datumTsaTimeSource(ObjectProvider<Clock> clock) {
        return TsaTimeSource.of(clock.getIfAvailable(Clock::systemUTC));
    }

    /**
     * The authority. The application's {@link TimestampRequestCustomizer} beans, in the framework's order
     * ({@code @Order}; equal orders keep registration order), run for every token before it is signed. Each token asked of
     * it is a {@code datum.tsa.issue} observation when the application has an {@code ObservationRegistry} (the
     * {@link DatumObservations} bean of datum-spring-web), under the HTTP request's or the seal's; none without one.
     */
    @Bean
    @ConditionalOnMissingBean
    TimestampAuthority datumTimestampAuthority(
            TsaKeyMaterial keys,
            TsaSerialAllocator serials,
            TsaSettings settings,
            TsaTimeSource time,
            ObjectProvider<TimestampRequestCustomizer> customizers,
            ObjectProvider<DatumObservations> observations) {
        return new TimestampAuthority(
                keys,
                settings.policy(),
                settings.accuracy(),
                time,
                serials,
                settings.acceptedPolicies(),
                customizers.orderedStream().toList(),
                observations.getIfAvailable(DatumObservations::none));
    }

    @Bean
    @ConditionalOnMissingBean
    TsaCertificates datumTsaCertificates(TsaKeyMaterial keys, TsaSettings settings, ResourceLoader resources) {
        List<List<X509Certificate>> retired = new ArrayList<>();
        for (String location : settings.retiredCertificates()) {
            retired.add(TsaCertificates.parsePem(read(resources, location)));
        }
        return new TsaCertificates(keys, retired);
    }

    @Bean(name = TsaRoutes.BEAN_NAME)
    TsaRoutes datumTsaRoutes(TsaSettings settings) {
        return new TsaRoutes(settings);
    }

    /**
     * The base the routes are mapped under, for datum-spring-web's security matchers: from the routes bean, so
     * an application's own {@link TsaSettings} bean with another path moves {@code datum.tsa()} with the routes rather than
     * leaving the application's rule on {@code datum.tsa.path}. Its access too, for the start-up security WARN:
     * open routes need no chain, and the settings bean, not {@code datum.tsa.access}, says whether they are.
     */
    @Bean
    DatumRouteBase datumTsaRouteBase(TsaRoutes routes, TsaSettings settings) {
        return new DatumRouteBase(
                DatumEndpointCatalog.Base.TSA, routes.path(), settings.access() == TsaSettings.Access.OPEN);
    }

    @Bean
    @ConditionalOnMissingBean
    TsaEndpoint datumTsaEndpoint(
            TimestampAuthority authority,
            TsaClientStore clients,
            TsaFlood flood,
            TsaCertificates certificates,
            TsaSettings settings,
            ObjectProvider<WebSettings> web,
            ObjectProvider<DatumEventPublisher> publisher,
            ApplicationEventPublisher events,
            org.springframework.core.env.Environment environment) {
        // An application that renames its session cookie is still refused, on either stack: Spring Boot names
        // the servlet one server.servlet.session.cookie.name and the WebFlux one server.reactive.session.cookie.name.
        java.util.Set<String> extra = new java.util.LinkedHashSet<>();
        for (String key : SESSION_COOKIE_NAMES) {
            String renamed = environment.getProperty(key);
            if (renamed != null && !renamed.isBlank()) {
                extra.add(renamed.strip());
            }
        }
        return new TsaEndpoint(
                authority,
                clients,
                flood,
                certificates,
                settings,
                web.getIfAvailable(WebSettings::defaults).api().busyRetryAfter(),
                SpringEventPublisher.of(publisher, events),
                extra);
    }

    /** Spring Boot's session-cookie name properties: the servlet stack's, then WebFlux's. */
    static final List<String> SESSION_COOKIE_NAMES =
            List.of("server.servlet.session.cookie.name", "server.reactive.session.cookie.name");

    /** The {@code datum-tsa} check's state: the key, the clock, the serial allocator and the access. Replaceable. */
    @Bean
    @ConditionalOnMissingBean
    TsaHealth datumTsaHealth(
            TsaKeyMaterial keys, TsaSerialAllocator serials, TsaSettings settings, TsaTimeSource time) {
        String allocator = serials instanceof JdbcTsaSerialAllocator
                ? "jdbc"
                : serials instanceof InMemoryTsaLog ? "memory" : "custom";
        return new TsaHealth(keys, time, allocator, settings.access().name().toLowerCase(java.util.Locale.ROOT));
    }

    /** The {@code datum-tsa} health check ({@code datum/datum-tsa}), over the {@link TsaHealth} bean. */
    @Bean
    DatumHealthCheck datumTsaHealthCheck(TsaHealth health) {
        return DatumHealthCheck.of(TsaHealth.NAME, health::status);
    }

    /** The {@code timestamp} capability and its endpoint base for {@code host.json}, from the routes bean. */
    @Bean
    DatumCapability datumTimestampCapability(TsaRoutes routes) {
        return DatumCapability.of("timestamp").withEndpoint("tsa", routes.path());
    }

    /** A Spring resource location, or a plain file path: the one rule the PDF module reads this module's locations with too. */
    private static Resource resource(ResourceLoader resources, String location) {
        return SpringResources.location(resources, location);
    }

    private static String read(ResourceLoader resources, String location) {
        try (InputStream in = resource(resources, location).getInputStream()) {
            return new String(in.readAllBytes(), StandardCharsets.UTF_8);
        } catch (IOException e) {
            throw new TsaKeyException(
                    "A retired timestamp certificate file " + location + " cannot be read: " + e.getMessage(), e);
        }
    }
}
