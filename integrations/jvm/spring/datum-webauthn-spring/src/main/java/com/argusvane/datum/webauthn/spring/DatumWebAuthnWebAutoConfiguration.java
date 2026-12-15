package com.argusvane.datum.webauthn.spring;

import com.argusvane.datum.core.DatumEventPublisher;
import com.argusvane.datum.springweb.support.DatumRouteBase;
import com.argusvane.datum.springweb.support.SpringEventPublisher;
import com.argusvane.datum.springweb.webflux.DatumRouteRegistry;
import com.argusvane.datum.web.json.DatumJsonMapper;
import com.argusvane.datum.web.openapi.DatumEndpointCatalog;
import com.argusvane.datum.webauthn.PasskeySettings;
import com.argusvane.datum.webauthn.PasskeySubjectResolver;
import com.argusvane.datum.webauthn.WebAuthnSettings;
import com.argusvane.datum.webauthn.WebAuthnVerifier;
import com.argusvane.datum.webauthn.registration.PasskeyChallenges;
import com.argusvane.datum.webauthn.registration.RegistrationCeremony;
import com.argusvane.datum.webauthn.signing.FormSigningSource;
import com.argusvane.datum.webauthn.store.PasskeyRepository;
import com.argusvane.datum.webauthn.store.PasskeyUseStore;
import com.argusvane.datum.webauthn.web.PasskeyTesters;
import com.argusvane.datum.webauthn.web.PasskeyThrottle;
import com.argusvane.datum.webauthn.web.PasskeysApi;
import com.argusvane.datum.webauthn.web.PasskeysRoutes;
import java.time.Clock;
import org.springframework.beans.factory.ObjectProvider;
import org.springframework.boot.autoconfigure.AutoConfiguration;
import org.springframework.boot.autoconfigure.condition.ConditionalOnMissingBean;
import org.springframework.boot.autoconfigure.condition.ConditionalOnProperty;
import org.springframework.boot.autoconfigure.condition.ConditionalOnWebApplication;
import org.springframework.context.ApplicationContext;
import org.springframework.context.ApplicationEventPublisher;
import org.springframework.context.annotation.Bean;
import org.springframework.context.annotation.Import;
import org.springframework.scheduling.TaskScheduler;

/**
 * The passkey endpoints on whichever web stack the application runs: an MVC {@code @RestController} marked
 * {@code @DatumController}, or a WebFlux router function whose paths are registered with
 * {@link DatumRouteRegistry} (so only these paths, never the application's own routes, get Datum's error
 * answers). Both call the one {@link PasskeysApi}. Present only with {@code datum.webauthn.enabled=true}; switched
 * off, the paths are the application's own (404).
 *
 * <p>The stack configurations ({@link PasskeysWebConfiguration}) follow {@code DatumFormsWebAutoConfiguration}: an MVC
 * application never loads a WebFlux class and the reverse.
 */
@AutoConfiguration(after = DatumWebAuthnAutoConfiguration.class)
@ConditionalOnProperty(prefix = "datum", name = "enabled", matchIfMissing = true)
@ConditionalOnProperty(prefix = "datum.webauthn", name = "enabled", havingValue = "true")
@ConditionalOnWebApplication
@Import(PasskeysWebConfiguration.class)
public final class DatumWebAuthnWebAutoConfiguration {

    @Bean(name = PasskeysRoutes.BEAN_NAME)
    PasskeysRoutes datumWebAuthnRoutes(PasskeySettings settings) {
        return new PasskeysRoutes(settings);
    }

    /**
     * The base the routes are mapped under, for datum-spring-web's security matchers: from the routes bean, so
     * an application's own {@link PasskeySettings} bean with another path moves {@code datum.passkeys()} with the routes rather
     * than leaving the application's rule on {@code datum.webauthn.path}.
     */
    @Bean
    DatumRouteBase datumWebAuthnRouteBase(PasskeysRoutes routes) {
        return new DatumRouteBase(DatumEndpointCatalog.Base.WEBAUTHN, routes.path());
    }

    /**
     * The endpoints. {@code registerAtSubmit} and {@code labelPath} come from the {@link PasskeySettings} bean, so
     * an application's own settings bean (a tenant store, say) that turns registration at submit off is obeyed; reading the
     * properties instead let visitors keep registering. Who may use the Test context stays a binding property
     * ({@code datum.webauthn.test-roles}, read with Spring Security's role prefix).
     */
    @Bean
    @ConditionalOnMissingBean
    PasskeysApi datumPasskeysApi(
            WebAuthnSettings settings,
            PasskeySettings passkeySettings,
            RegistrationCeremony ceremony,
            PasskeyChallenges challenges,
            PasskeyRepository passkeys,
            PasskeyUseStore uses,
            WebAuthnVerifier verifier,
            FormSigningSource forms,
            PasskeySubjectResolver subjects,
            PasskeyThrottle throttle,
            DatumJsonMapper json,
            ObjectProvider<DatumEventPublisher> publisher,
            ApplicationEventPublisher events,
            ObjectProvider<Clock> clock,
            PasskeyTesters testers) {
        PasskeysApi.Options options =
                new PasskeysApi.Options(passkeySettings.registerAtSubmit(), passkeySettings.labelPath(), testers);
        return new PasskeysApi(
                settings,
                options,
                ceremony,
                challenges,
                passkeys,
                uses,
                verifier,
                forms,
                subjects,
                throttle,
                json,
                SpringEventPublisher.of(publisher, events),
                clock.getIfAvailable(Clock::systemUTC));
    }

    /**
     * Who may use a form's Test context, a bean so an application with another rule declares one of its own instead of the
     * 13-argument {@link PasskeysApi}. The default is the exact match on
     * {@code datum.webauthn.test-roles} under the application's role prefix: no role hierarchy is followed, because this
     * check gates who may make test passkeys and a hierarchy would admit more principals than the roles named. Never published when the application defines its own.
     */
    @Bean
    @ConditionalOnMissingBean
    PasskeyTesters datumPasskeyTesters(DatumWebAuthnProperties properties, ApplicationContext context) {
        java.util.function.Predicate<java.security.Principal> rule = testers(properties, rolePrefix(context));
        return rule::test;
    }

    /**
     * The purge of anonymous passkeys on a timer (framework-first: Spring's {@link TaskScheduler}). Spring Boot creates
     * a scheduler only when {@code @EnableScheduling} is present (or the application defines one), so without one, or
     * with two and none primary, this bean does nothing and the purge that runs when an anonymous visitor registers
     * stays the fallback.
     */
    @Bean
    PasskeyPurgeSchedule datumPasskeyPurgeSchedule(PasskeysApi api, ObjectProvider<TaskScheduler> scheduler) {
        return new PasskeyPurgeSchedule(api::purgeAnonymous, scheduler.getIfUnique());
    }

    /**
     * Who may use a form's Test context: the roles of {@code datum.webauthn.test-roles} on the Spring
     * Security authentication, nobody when none is named. Without Spring Security there is no role to read, so a
     * named role is a configuration that cannot work: the start says so and nobody may.
     */
    static java.util.function.Predicate<java.security.Principal> testers(DatumWebAuthnProperties properties) {
        return testers(properties, "ROLE_");
    }

    /**
     * The role prefix the application chose with a {@code GrantedAuthorityDefaults} bean, else Spring Security's
     * {@code ROLE_}. The class lives in spring-security-config, so it is only touched when present.
     */
    static String rolePrefix(ApplicationContext context) {
        if (!org.springframework.util.ClassUtils.isPresent(
                "org.springframework.security.config.core.GrantedAuthorityDefaults",
                DatumWebAuthnWebAutoConfiguration.class.getClassLoader())) {
            return "ROLE_";
        }
        return AuthorityDefaults.prefix(context);
    }

    /** Loaded only when spring-security-config is on the class path. */
    private static final class AuthorityDefaults {

        static String prefix(ApplicationContext context) {
            org.springframework.security.config.core.GrantedAuthorityDefaults defaults = context.getBeanProvider(
                            org.springframework.security.config.core.GrantedAuthorityDefaults.class)
                    .getIfUnique();
            return defaults == null ? "ROLE_" : defaults.getRolePrefix();
        }
    }

    static java.util.function.Predicate<java.security.Principal> testers(
            DatumWebAuthnProperties properties, String rolePrefix) {
        if (properties.getTestRoles().stream().allMatch(role -> role == null || role.isBlank())) {
            return PasskeysApi.Options.NOBODY;
        }
        if (!org.springframework.util.ClassUtils.isPresent(
                "org.springframework.security.core.Authentication",
                DatumWebAuthnWebAutoConfiguration.class.getClassLoader())) {
            org.slf4j.LoggerFactory.getLogger("datum.webauthn")
                    .warn("datum.webauthn.test-roles names roles, but Spring Security is not on the "
                            + "classpath to read them: nobody may make a passkey in the Test context.");
            return PasskeysApi.Options.NOBODY;
        }
        return new SecurityRoleTesters(properties.getTestRoles(), rolePrefix);
    }
}
