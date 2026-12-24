package com.argusvane.datum.webauthn.spring;

import com.argusvane.datum.springweb.webflux.DatumMethodRules;
import com.argusvane.datum.springweb.webflux.DatumRouteRegistry;
import com.argusvane.datum.webauthn.web.PasskeysApi;
import com.argusvane.datum.webauthn.web.PasskeysRoutes;
import com.argusvane.datum.webauthn.web.mvc.PasskeysMvcController;
import com.argusvane.datum.webauthn.web.webflux.PasskeysWebFluxHandlers;
import org.springdoc.core.annotations.RouterOperation;
import org.springdoc.core.annotations.RouterOperations;
import org.springframework.beans.factory.ObjectProvider;
import org.springframework.boot.autoconfigure.condition.ConditionalOnClass;
import org.springframework.boot.autoconfigure.condition.ConditionalOnWebApplication;
import org.springframework.boot.autoconfigure.condition.ConditionalOnWebApplication.Type;
import org.springframework.context.annotation.Bean;
import org.springframework.context.annotation.Configuration;
import org.springframework.web.bind.annotation.RequestMethod;
import org.springframework.web.reactive.function.server.RouterFunction;
import org.springframework.web.reactive.function.server.RouterFunctions;
import org.springframework.web.reactive.function.server.ServerResponse;
import reactor.core.scheduler.Scheduler;
import reactor.core.scheduler.Schedulers;

/**
 * The passkey endpoints on whichever web stack the application runs, imported by
 * {@code DatumWebAuthnWebAutoConfiguration}: an MVC {@code @RestController} marked {@code @DatumController}, or a
 * WebFlux router function whose paths are registered with {@link DatumRouteRegistry} (so only these paths, never the
 * application's own routes, get Datum's error answers). Both call the one {@link PasskeysApi}. The nested stack
 * configurations follow datum-submissions': an MVC application never loads a WebFlux class and the reverse.
 */
@Configuration(proxyBeanMethods = false)
final class PasskeysWebConfiguration {

    /** Spring MVC: the controller. */
    @Configuration(proxyBeanMethods = false)
    @ConditionalOnWebApplication(type = Type.SERVLET)
    @ConditionalOnClass(name = "org.springframework.web.servlet.DispatcherServlet")
    static class Mvc {

        @Bean
        PasskeysMvcController datumPasskeysController(PasskeysApi api) {
            return new PasskeysMvcController(api);
        }
    }

    /** WebFlux: one router function. */
    @Configuration(proxyBeanMethods = false)
    @ConditionalOnWebApplication(type = Type.REACTIVE)
    @ConditionalOnClass(name = "org.springframework.web.reactive.config.WebFluxConfigurer")
    static class Reactive {

        // Springdoc reads annotation values literally (it does not resolve placeholders in a router operation's
        // path), so the operations are annotated at the default path; DatumWebAuthnOpenApiAutoConfiguration moves
        // the document's path keys to the configured datum.webauthn.path.
        private static final String PATH = "/api/webauthn";

        /** A bean, because springdoc looks the handler class up in the context to read the operation's method. */
        @Bean
        PasskeysWebFluxHandlers datumPasskeysHandlers(PasskeysApi api, ObjectProvider<Scheduler> scheduler) {
            return new PasskeysWebFluxHandlers(api, scheduler.getIfUnique(Schedulers::boundedElastic));
        }

        @Bean
        @RouterOperations({
            @RouterOperation(
                    path = PATH + "/challenge",
                    method = RequestMethod.POST,
                    beanClass = PasskeysWebFluxHandlers.class,
                    beanMethod = "challenge"),
            @RouterOperation(
                    path = PATH + "/register",
                    method = RequestMethod.POST,
                    beanClass = PasskeysWebFluxHandlers.class,
                    beanMethod = "register"),
            @RouterOperation(
                    path = PATH + "/passkeys",
                    method = RequestMethod.GET,
                    beanClass = PasskeysWebFluxHandlers.class,
                    beanMethod = "mine"),
            @RouterOperation(
                    path = PATH + "/passkeys/{id}",
                    method = RequestMethod.DELETE,
                    beanClass = PasskeysWebFluxHandlers.class,
                    beanMethod = "remove"),
            @RouterOperation(
                    path = PATH + "/passkeys/{id}/check-challenge",
                    method = RequestMethod.POST,
                    beanClass = PasskeysWebFluxHandlers.class,
                    beanMethod = "checkChallenge"),
            @RouterOperation(
                    path = PATH + "/passkeys/{id}/check",
                    method = RequestMethod.POST,
                    beanClass = PasskeysWebFluxHandlers.class,
                    beanMethod = "check")
        })
        RouterFunction<ServerResponse> datumPasskeysRouterFunction(
                PasskeysRoutes routes,
                PasskeysWebFluxHandlers handlers,
                DatumRouteRegistry registry,
                DatumMethodRules methods) {
            registry.register(routes.routes().toArray(String[]::new));
            RouterFunctions.Builder router = RouterFunctions.route()
                    .POST(routes.challengePath(), handlers::challenge)
                    .POST(routes.registerPath(), handlers::register)
                    // HEAD as GET, as MVC serves it and the Allow header has always named it.
                    .GET(routes.listPath(), handlers::mine)
                    .HEAD(routes.listPath(), handlers::mine)
                    .DELETE(routes.onePath(), handlers::remove)
                    .POST(routes.checkChallengePath(), handlers::checkChallenge)
                    .POST(routes.checkPath(), handlers::check);
            // A wrong method answers 405 as MVC does, from the shared method rules (DatumMethodNotAllowedMapping in
            // datum-spring-web, asked only when no controller and no router claimed the request): not a path-wide
            // route here, which would take the path from an application's own controller or router on it and write
            // the 405 itself (forms and the builder work the same way).
            methods.allow(routes.challengePath(), "POST");
            methods.allow(routes.registerPath(), "POST");
            methods.allow(routes.listPath(), "GET", "HEAD");
            methods.allow(routes.onePath(), "DELETE");
            methods.allow(routes.checkChallengePath(), "POST");
            methods.allow(routes.checkPath(), "POST");
            return router.build();
        }
    }
}
