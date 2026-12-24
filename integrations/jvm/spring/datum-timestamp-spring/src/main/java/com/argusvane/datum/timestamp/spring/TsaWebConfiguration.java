package com.argusvane.datum.timestamp.spring;

import com.argusvane.datum.springweb.webflux.DatumMethodRules;
import com.argusvane.datum.springweb.webflux.DatumRouteRegistry;
import com.argusvane.datum.timestamp.web.TsaEndpoint;
import com.argusvane.datum.timestamp.web.TsaRoutes;
import com.argusvane.datum.timestamp.web.mvc.TsaMvcController;
import com.argusvane.datum.timestamp.web.webflux.TsaWebFluxHandlers;
import org.springdoc.core.annotations.RouterOperation;
import org.springdoc.core.annotations.RouterOperations;
import org.springframework.beans.factory.ObjectProvider;
import org.springframework.boot.autoconfigure.condition.ConditionalOnClass;
import org.springframework.boot.autoconfigure.condition.ConditionalOnWebApplication;
import org.springframework.boot.autoconfigure.condition.ConditionalOnWebApplication.Type;
import org.springframework.context.annotation.Bean;
import org.springframework.context.annotation.Configuration;
import org.springframework.web.reactive.function.server.RouterFunction;
import org.springframework.web.reactive.function.server.RouterFunctions;
import org.springframework.web.reactive.function.server.ServerResponse;
import reactor.core.scheduler.Scheduler;
import reactor.core.scheduler.Schedulers;

/**
 * The timestamp server's endpoints on whichever web stack the application runs, imported by
 * {@code DatumTimestampAutoConfiguration}: an MVC controller marked {@code @DatumController}, or a WebFlux router
 * function whose paths are registered with {@link DatumRouteRegistry} (so only these paths, never the application's
 * own routes, get Datum's error answers). Both call the one {@link TsaEndpoint}. The nested stack configurations
 * follow datum-submissions': an MVC application never loads a WebFlux class and the reverse.
 */
@Configuration(proxyBeanMethods = false)
final class TsaWebConfiguration {

    /** Spring MVC: the controller. */
    @Configuration(proxyBeanMethods = false)
    @ConditionalOnWebApplication(type = Type.SERVLET)
    @ConditionalOnClass(name = "org.springframework.web.servlet.DispatcherServlet")
    static class Mvc {

        @Bean
        TsaMvcController datumTsaController(TsaEndpoint endpoint) {
            return new TsaMvcController(endpoint);
        }
    }

    /** WebFlux: one router function. */
    @Configuration(proxyBeanMethods = false)
    @ConditionalOnWebApplication(type = Type.REACTIVE)
    @ConditionalOnClass(name = "org.springframework.web.reactive.config.WebFluxConfigurer")
    static class Reactive {

        // Springdoc reads annotation values literally, so the operations are annotated at the default path;
        // DatumTimestampOpenApiAutoConfiguration moves the document's path keys to the configured datum.tsa.path.
        private static final String PATH = "/tsa";

        /** A bean, because springdoc looks the handler class up in the context to read the operation's method. */
        @Bean
        TsaWebFluxHandlers datumTsaHandlers(TsaEndpoint endpoint, ObjectProvider<Scheduler> scheduler) {
            return new TsaWebFluxHandlers(endpoint, scheduler.getIfUnique(Schedulers::boundedElastic));
        }

        @Bean
        @RouterOperations({
            @RouterOperation(
                    path = PATH,
                    method = org.springframework.web.bind.annotation.RequestMethod.POST,
                    beanClass = TsaWebFluxHandlers.class,
                    beanMethod = "issue"),
            @RouterOperation(
                    path = PATH + "/certificate",
                    method = org.springframework.web.bind.annotation.RequestMethod.GET,
                    beanClass = TsaWebFluxHandlers.class,
                    beanMethod = "certificate"),
            @RouterOperation(
                    path = PATH + "/certificates",
                    method = org.springframework.web.bind.annotation.RequestMethod.GET,
                    beanClass = TsaWebFluxHandlers.class,
                    beanMethod = "certificates")
        })
        RouterFunction<ServerResponse> datumTsaRouterFunction(
                TsaRoutes routes, TsaWebFluxHandlers handlers, DatumRouteRegistry registry, DatumMethodRules methods) {
            registry.register(routes.routes().toArray(String[]::new));
            RouterFunctions.Builder router = RouterFunctions.route()
                    .POST(routes.path(), handlers::issue)
                    .GET(routes.certificatePath(), handlers::certificate)
                    .HEAD(routes.certificatePath(), handlers::certificate)
                    .GET(routes.certificatesPath(), handlers::certificates)
                    .HEAD(routes.certificatesPath(), handlers::certificates);
            // A wrong method answers 405 as MVC does, from the shared method rules (DatumMethodNotAllowedMapping in
            // datum-spring-web, asked only when no controller and no router claimed the request): not a path-wide
            // route here, which would take the path from an application's own controller or router on it and write
            // the 405 itself (forms and the builder work the same way).
            methods.allow(routes.path(), "POST");
            methods.allow(routes.certificatePath(), "GET", "HEAD");
            methods.allow(routes.certificatesPath(), "GET", "HEAD");
            return router.build();
        }
    }
}
