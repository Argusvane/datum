package com.argusvane.datum.submissions.spring;

import com.argusvane.datum.core.DatumEventPublisher;
import com.argusvane.datum.core.DatumStartupCheck;
import com.argusvane.datum.core.observation.DatumObservations;
import com.argusvane.datum.forms.DefinitionService;
import com.argusvane.datum.forms.datasource.DataSourceOptions;
import com.argusvane.datum.forms.spring.DatumFormsAutoConfiguration;
import com.argusvane.datum.forms.translation.TranslationCatalogStore;
import com.argusvane.datum.sandbox.protocol.ProgramLimits;
import com.argusvane.datum.sandbox.protocol.Sandbox;
import com.argusvane.datum.sandbox.runtime.DatumSandbox;
import com.argusvane.datum.sandbox.runtime.SandboxSettings;
import com.argusvane.datum.sandbox.spring.DatumSandboxAutoConfiguration;
import com.argusvane.datum.springweb.autoconfigure.DatumWebAutoConfiguration;
import com.argusvane.datum.springweb.spring.DatumProperties;
import com.argusvane.datum.springweb.spring.SpringEventPublisher;
import com.argusvane.datum.submissions.metrics.SubmissionMetrics;
import com.argusvane.datum.submissions.receiver.LoggingSubmissionHandler;
import com.argusvane.datum.submissions.receiver.PreCheckStatuses;
import com.argusvane.datum.submissions.receiver.SubmissionReceiver;
import com.argusvane.datum.submissions.service.SubmissionService;
import com.argusvane.datum.submissions.spi.ChoiceOptionsProvider;
import com.argusvane.datum.submissions.spi.HostContextProvider;
import com.argusvane.datum.submissions.spi.HostOptionsCustomizer;
import com.argusvane.datum.submissions.spi.SandboxContextContributor;
import com.argusvane.datum.submissions.spi.SandboxRulesProvider;
import com.argusvane.datum.submissions.spi.SubmissionHandler;
import com.argusvane.datum.submissions.spi.SubmissionPreCheck;
import com.argusvane.datum.submissions.spi.SubmissionSignatureCheck;
import com.argusvane.datum.submissions.spi.SubmissionThrottle;
import com.argusvane.datum.submissions.spi.SubmissionValidator;
import com.argusvane.datum.web.WebSettings;
import com.argusvane.datum.web.json.DatumJsonMapper;
import com.argusvane.datum.web.monitoring.DatumCapability;
import com.argusvane.datum.web.monitoring.DatumMeters;
import java.time.Clock;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.beans.factory.ObjectProvider;
import org.springframework.boot.autoconfigure.AutoConfiguration;
import org.springframework.boot.autoconfigure.condition.ConditionalOnBean;
import org.springframework.boot.autoconfigure.condition.ConditionalOnClass;
import org.springframework.boot.autoconfigure.condition.ConditionalOnMissingBean;
import org.springframework.boot.autoconfigure.condition.ConditionalOnProperty;
import org.springframework.context.ApplicationEventPublisher;
import org.springframework.context.annotation.Bean;
import org.springframework.context.annotation.Configuration;

/**
 * The submissions capability: the receiver and the SPIs' defaults, over the sandbox datum-sandbox-spring provides (its lifecycle,
 * slots and ABI gate; this auto-configuration orders after it). Every bean backs off for
 * an application bean of the same type; {@code datum.enabled=false} switches the whole module off.
 *
 * <p>The class is in sections: the service and the receiver (the
 * transport-neutral {@code SubmissionService} and the HTTP receiver over it); the defaults of the SPIs. The in-memory throttle and the web endpoints are in their own
 * sections or configurations.
 *
 * <p>The Spring binding of the submissions library: the settings records ({@link SandboxSettings}, {@link WebSettings}) do the
 * clamping, the sandbox is datum-sandbox-spring's (a plain class started and stopped by its lifecycle), and events go through the {@code datumEventPublisher} bean ({@link SpringEventPublisher#of}).
 */
@AutoConfiguration(
        after = {DatumWebAutoConfiguration.class, DatumFormsAutoConfiguration.class, DatumSandboxAutoConfiguration.class
        },
        afterName = {
            "org.springframework.boot.jdbc.autoconfigure.DataSourceAutoConfiguration",
            "org.springframework.boot.jdbc.autoconfigure.JdbcTemplateAutoConfiguration"
        })
@ConditionalOnProperty(prefix = "datum", name = "enabled", matchIfMissing = true)
public final class DatumSubmissionsAutoConfiguration {

    private static final Logger LOG = LoggerFactory.getLogger(DatumSubmissionsAutoConfiguration.class);

    /**
     * The {@code submissions} capability ({@code engine}, {@code engineRelease}, {@code engineMode} in {@code info.datum}),
     * with {@code throttle: memory} when the throttle is the in-memory one. Read from the beans the context has, so an
     * application's runtime or throttle is reported as it is.
     */
    @Bean
    DatumCapability datumSubmissionsCapability(
            DatumSandbox runtime, ObjectProvider<SubmissionThrottle> throttle) {
        DatumCapability capability = DatumCapability.of("submissions")
                .withDetail("engine", runtime::engine)
                .withDetail("engineRelease", () -> runtime.engineInfo().version())
                .withDetail("engineMode", () -> runtime.engineInfo().mode());
        if (throttle.getIfAvailable() instanceof InMemorySubmissionThrottle) {
            capability = capability.withDetail("throttle", () -> "memory");
        }
        return capability;
    }

    /**
     * The sandbox a caller runs on, looked up on every call: the runtime's {@code DatumSandboxAutoConfiguration#SANDBOX} bean (datum-sandbox-spring's; as a
     * post-processor left it), else the runtime's refusal naming why it is down (503 {@code server.unavailable}), never a sandbox from around
     * the bean.
     */
    static java.util.function.Supplier<Sandbox> sandboxOf(ObjectProvider<Sandbox> sandbox, DatumSandbox runtime) {
        return () -> {
            Sandbox current = sandbox.getIfAvailable();
            if (current == null) {
                throw runtime.sandboxUnavailable();
            }
            return current;
        };
    }

    // =========================================================================================== the service and the
    // receiver

    /**
     * The submission pipeline with no transport in it: every hook bean in the framework's order, the shared
     * sandbox bean. The HTTP receiver hands every request to this bean, and an application that takes
     * documents another way (a queue consumer, a JDBC batch, a syncing device, a re-validation of stored records on the
     * current version) injects it and calls {@code submit}, {@code validate} or {@code test} with a {@code SubmissionContext}
     * of its channel: the same checks, the same events, its channel on each, the same size cap
     * ({@code datum.web.api.max-body-size}). Replaced by an application bean of this type.
     */
    @Bean
    @ConditionalOnMissingBean
    SubmissionService datumSubmissionService(
            DatumSandbox runtime,
            ObjectProvider<Sandbox> sandbox,
            DefinitionService definitions,
            DataSourceOptions dataSources,
            ObjectProvider<TranslationCatalogStore> catalogs,
            SandboxSettings settings,
            SubmissionHandler handler,
            ObjectProvider<SubmissionThrottle> throttle,
            ObjectProvider<SubmissionPreCheck> preChecks,
            ObjectProvider<SubmissionValidator> validators,
            ObjectProvider<SandboxRulesProvider> rules,
            ObjectProvider<SandboxContextContributor> contributors,
            ObjectProvider<HostOptionsCustomizer> customizers,
            ObjectProvider<SubmissionSignatureCheck> signature,
            ObjectProvider<DatumEventPublisher> publisher,
            ApplicationEventPublisher events,
            ProgramLimits limits,
            ObjectProvider<DatumObservations> observations,
            ObjectProvider<HostContextProvider> hostContext,
            ObjectProvider<ChoiceOptionsProvider> choiceOptions) {
        return SubmissionService.builder()
                // The shared sandbox bean, asked per submission before anything else: a runtime that is down answers
                // 503
                // before any data source is asked.
                .sandbox(sandboxOf(sandbox, runtime))
                .definitions(definitions)
                .dataSources(dataSources)
                // The forms starter's catalog store: a run carries it beside the definition's map.
                .catalogs(catalogs.getIfAvailable())
                .unknownFields(settings.host().unknownFields())
                .logLevel(settings.host().logLevel())
                .lockedAnswers(settings.host().lockedAnswers())
                .handler(handler)
                .throttle(throttle.getIfAvailable())
                // The framework's order (@Order, Ordered, @Priority); equal orders keep registration order.
                .preChecks(preChecks.orderedStream().toList())
                .validators(validators.orderedStream().toList())
                .rulesProviders(rules.orderedStream().toList())
                .contributors(contributors.orderedStream().toList())
                .customizers(customizers.orderedStream().toList())
                .signatureCheck(signature.getIfAvailable())
                // The application's one HostContextProvider, or none: two are refused at start-up (getIfAvailable
                // throws for more than one), never one picked silently, since the context decides which rules are
                // judged.
                .hostContext(hostContext.getIfAvailable())
                // The application's one ChoiceOptionsProvider, or none, refused at start-up for two as the host
                // context's is: the routes never read options from the body, so this is where theirs come from.
                .choiceOptionsProvider(choiceOptions.getIfAvailable())
                .events(SpringEventPublisher.of(publisher, events))
                // datum.submission per call, under the HTTP request's observation; none without a registry.
                .observations(observations.getIfAvailable(DatumObservations::none))
                // The routes' body cap, held to a caller with no bytes too (a tree from a queue, a batch, a sync): one
                // cap for
                // every channel, measured on the tree as the fewest bytes its text can take, so a body a route took
                // fits.
                .maxDocumentBytes(limits.maxBodyBytes())
                .build();
    }

    /**
     * The HTTP admission and mapping over the service bean: 415, the body cap, the parse, the body around the
     * document, the client facts of the request, then the service, then the outcome as the wire's status, code and headers.
     * A pre-check's refusal is answered with the status the application's {@link PreCheckStatuses} bean names for its code,
     * else the standard mapping (403 for every code; {@code PreCheckStatuses.bySuffix()} as the bean opts into
     * 422 {@code .invalid} and 503 {@code .unavailable}).
     */
    @Bean
    @ConditionalOnMissingBean
    SubmissionReceiver datumSubmissionReceiver(
            SubmissionService service,
            ObjectProvider<DatumJsonMapper> json,
            ProgramLimits limits,
            ObjectProvider<PreCheckStatuses> preCheckStatuses) {
        return SubmissionReceiver.builder()
                .service(service)
                .json(json.getIfAvailable(() -> DatumJsonMapper.create(limits.maxBodyBytes())))
                .maxBodyBytes(limits.maxBodyBytes())
                .preCheckStatuses(preCheckStatuses.getIfAvailable(PreCheckStatuses::standard))
                .build();
    }

    // =========================================================================================== SPI defaults

    /** Stores nothing: logs, answers a UUID, and WARNs at startup. Replace it with a handler that stores. */
    @Bean
    @ConditionalOnMissingBean(SubmissionHandler.class)
    SubmissionHandler datumLoggingSubmissionHandler() {
        return new LoggingSubmissionHandler();
    }

    // =========================================================================================== start-up checks

    /**
     * The library's start-up checks of this capability, run once every bean exists by datum-spring-web's runner: the WARN when the handler in use stores
     * nothing, and the one when the sandbox slots do not fit the container's memory beside the heap.
     */
    @Bean
    DatumStartupCheck datumSubmissionHandlerStartupCheck(ObjectProvider<SubmissionHandler> handlers) {
        // Any logging handler in the context is reported, not only a unique one: two handlers would otherwise fall
        // silent.
        return () -> handlers.orderedStream()
                .filter(LoggingSubmissionHandler.class::isInstance)
                .findFirst()
                .map(logging -> LoggingSubmissionHandler.startupCheck(logging).check())
                .orElse(java.util.List.of());
    }

    // =========================================================================================== throttle, actuator,
    // metrics

    /**
     * The default throttle: {@code datum.web.throttle.limit} attempts per {@code window} per
     * {@code by} key, and {@code datum.web.throttle.address-limit} requests per window per client address before the body
     * is read, in memory. Off with {@code datum.web.throttle.enabled=false}; replaced by an application
     * {@link SubmissionThrottle} bean (a gateway's, a shared store's). The client address is the one Spring's
     * {@code ForwardedHeaderFilter} left on the request, so behind a proxy enable it (see the class javadoc).
     * Each instance counts alone; the WARN and the {@code throttle} detail on {@code info.datum} say so.
     */
    @Bean
    @ConditionalOnMissingBean(SubmissionThrottle.class)
    @ConditionalOnProperty(prefix = "datum.web.throttle", name = "enabled", matchIfMissing = true)
    SubmissionThrottle datumInMemorySubmissionThrottle(
            ObjectProvider<DatumProperties> web, ObjectProvider<WebSettings> webSettings, ObjectProvider<Clock> clock) {
        DatumProperties properties = web.getIfAvailable(DatumProperties::defaults);
        // The shared throttle settings come from the WebSettings bean (an application's own replaces the properties').
        WebSettings.Throttle settings =
                webSettings.getIfAvailable(properties::toSettings).throttle();
        // The per-kind limits, the bound on windows and the address limit are the development throttle's own
        // (binding-level, not in
        // WebSettings).
        DatumProperties.Web.Throttle own = properties.web().throttle();
        InMemorySubmissionThrottle throttle = InMemorySubmissionThrottle.fromSettings(
                settings, own.limits(), own.maxKeys(), own.addressLimit(), clock.getIfAvailable(Clock::systemUTC));
        return throttle;
    }

    /**
     * The meters, when Micrometer is present: the submissions and throttle counters from the receiver's events (the sandbox's
     * run meters are datum-sandbox-spring's). {@link DatumMeters} (datum-spring-web) reads the registry lazily and does nothing
     * without one.
     */
    @Configuration(proxyBeanMethods = false)
    @ConditionalOnClass(name = "io.micrometer.core.instrument.binder.MeterBinder")
    static class MetricsConfiguration {

        @Bean
        @ConditionalOnMissingBean
        @ConditionalOnBean(DatumMeters.class)
        SubmissionMetrics datumSubmissionMetrics(DatumMeters meters) {
            return new SubmissionMetrics(meters);
        }

        /** The receiver's application events into the library's counters. */
        @Bean
        @ConditionalOnBean(SubmissionMetrics.class)
        SubmissionMetricsListener datumSubmissionMetricsListener(SubmissionMetrics metrics) {
            return new SubmissionMetricsListener(metrics);
        }
    }

    // =========================================================================================== web endpoints

    /**
     * The submissions endpoints (POST submissions, submissions/validate, submissions/test, inspect) on MVC or
     * WebFlux, one switch each under {@code datum.web.api.endpoints.*}. The beans and both stack-specific
     * nested configurations live in {@code web.SubmissionsWebConfiguration}; the OpenAPI group is the separate
     * {@code web.DatumSubmissionsOpenApiAutoConfiguration}, which springdoc's ordering needs.
     */
    @Configuration(proxyBeanMethods = false)
    @org.springframework.boot.autoconfigure.condition.ConditionalOnWebApplication
    @org.springframework.context.annotation.Import(SubmissionsWebConfiguration.class)
    static class WebEndpointsConfiguration {}
}
