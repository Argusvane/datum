package com.argusvane.datum.ui.spring;

import com.argusvane.datum.springweb.webflux.DatumRouteRegistry;
import com.argusvane.datum.ui.builder.BuilderApi;
import com.argusvane.datum.ui.builder.BuilderRoutes;
import com.argusvane.datum.ui.builder.mvc.BuilderMvcController;
import com.argusvane.datum.ui.builder.webflux.BuilderWebFluxHandlers;
import org.springdoc.core.annotations.RouterOperation;
import org.springdoc.core.annotations.RouterOperations;
import org.springframework.beans.factory.ObjectProvider;
import org.springframework.boot.autoconfigure.condition.ConditionalOnClass;
import org.springframework.boot.autoconfigure.condition.ConditionalOnWebApplication;
import org.springframework.boot.autoconfigure.condition.ConditionalOnWebApplication.Type;
import org.springframework.context.annotation.Bean;
import org.springframework.context.annotation.Configuration;
import org.springframework.core.Ordered;
import org.springframework.core.annotation.Order;
import org.springframework.web.bind.annotation.RequestMethod;
import org.springframework.web.reactive.function.server.RouterFunction;
import org.springframework.web.reactive.function.server.RouterFunctions;
import org.springframework.web.reactive.function.server.ServerResponse;
import reactor.core.scheduler.Scheduler;
import reactor.core.scheduler.Schedulers;

/**
 * The builder's write endpoints on whichever web stack the application runs, imported by
 * {@code DatumBuilderAutoConfiguration}: an MVC controller marked {@code @DatumController}, or a WebFlux router
 * function whose paths are registered with {@link DatumRouteRegistry}, ordered before the forms module's router. Both
 * call the one {@link BuilderApi}. The nested stack configurations follow datum-submissions': an MVC application never
 * loads a WebFlux class and the reverse.
 */
@Configuration(proxyBeanMethods = false)
final class BuilderWebConfiguration {

    /** Spring MVC: the controller. */
    @Configuration(proxyBeanMethods = false)
    @ConditionalOnWebApplication(type = Type.SERVLET)
    @ConditionalOnClass(name = "org.springframework.web.servlet.DispatcherServlet")
    static class Mvc {

        @Bean
        BuilderMvcController datumBuilderController(BuilderApi api) {
            return new BuilderMvcController(api);
        }
    }

    /** WebFlux: one router function, ahead of the forms module's. */
    @Configuration(proxyBeanMethods = false)
    @ConditionalOnWebApplication(type = Type.REACTIVE)
    @ConditionalOnClass(name = "org.springframework.web.reactive.config.WebFluxConfigurer")
    static class Reactive {

        // Springdoc reads annotation values literally, so the operations are annotated at the default base path;
        // DatumBuilderOpenApiAutoConfiguration moves the document's keys to the configured datum.web.api.path.
        private static final String API = "/api";

        /** A bean, because springdoc looks the handler class up in the context to read the operation's method. */
        @Bean
        BuilderWebFluxHandlers datumBuilderHandlers(BuilderApi api, ObjectProvider<Scheduler> scheduler) {
            return new BuilderWebFluxHandlers(api, scheduler.getIfUnique(Schedulers::boundedElastic));
        }

        @Bean
        @Order(Ordered.HIGHEST_PRECEDENCE + 100)
        @RouterOperations({
            @RouterOperation(
                    path = API + "/forms",
                    method = RequestMethod.POST,
                    beanClass = BuilderWebFluxHandlers.class,
                    beanMethod = "create"),
            @RouterOperation(
                    path = API + "/forms/{key}",
                    method = RequestMethod.PUT,
                    beanClass = BuilderWebFluxHandlers.class,
                    beanMethod = "update"),
            @RouterOperation(
                    path = API + "/forms/{key}/translations",
                    method = RequestMethod.PUT,
                    beanClass = BuilderWebFluxHandlers.class,
                    beanMethod = "translations")
        })
        RouterFunction<ServerResponse> datumBuilderRouterFunction(
                BuilderRoutes routes, BuilderWebFluxHandlers handlers, DatumRouteRegistry registry) {
            registry.register(routes.routes().toArray(String[]::new));
            // Only the writes themselves come first; a wrong method is answered by
            // DatumBuilderMethodsAutoConfiguration's
            // fallback, which runs after the application's own routes (a path-wide 405 here would take an
            // application's DELETE on /forms/{key} away).
            RouterFunctions.Builder router = RouterFunctions.route()
                    .POST(routes.createPath(), handlers::create)
                    .PUT(routes.formPath(), handlers::update)
                    .PUT(routes.translationsPath(), handlers::translations);
            return router.build();
        }
    }
}
