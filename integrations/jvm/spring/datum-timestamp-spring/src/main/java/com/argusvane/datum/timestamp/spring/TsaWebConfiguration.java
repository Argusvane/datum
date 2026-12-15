package com.argusvane.datum.timestamp.spring;

import com.argusvane.datum.springweb.webflux.DatumMethodRules;
import com.argusvane.datum.springweb.webflux.DatumRouteRegistry;
import com.argusvane.datum.timestamp.web.TsaEndpoint;
import com.argusvane.datum.timestamp.web.TsaRoutes;
import com.argusvane.datum.timestamp.web.mvc.TsaMvcController;
import com.argusvane.datum.timestamp.web.webflux.TsaWebFluxHandlers;
import io.swagger.v3.oas.annotations.Operation;
import io.swagger.v3.oas.annotations.Parameter;
import io.swagger.v3.oas.annotations.enums.ParameterIn;
import io.swagger.v3.oas.annotations.media.Content;
import io.swagger.v3.oas.annotations.media.Schema;
import io.swagger.v3.oas.annotations.parameters.RequestBody;
import io.swagger.v3.oas.annotations.responses.ApiResponse;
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
        private static final String TEXT = "text/plain";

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
                    beanMethod = "issue",
                    operation =
                            @Operation(
                                    operationId = "issueTimestamp",
                                    summary = "Issue an RFC 3161 timestamp token",
                                    tags = "datum-tsa",
                                    description =
                                            "Takes a TimeStampReq (DER) and answers a TimeStampResp (DER): 200 with a token, 400 when the request is refused "
                                                    + "and 503 when the server cannot issue one; both carry a PKIFailureInfo and a statusString. A client key is sent as a "
                                                    + "bearer token or as the password of HTTP Basic authentication.",
                                    requestBody =
                                            @RequestBody(
                                                    required = true,
                                                    description = "A TimeStampReq, DER.",
                                                    content =
                                                            @Content(
                                                                    mediaType = "application/timestamp-query",
                                                                    schema =
                                                                            @Schema(
                                                                                    type = "string",
                                                                                    format = "binary"))),
                                    responses = {
                                        @ApiResponse(
                                                responseCode = "200",
                                                description = "A TimeStampResp with a granted token.",
                                                content =
                                                        @Content(
                                                                mediaType = "application/timestamp-reply",
                                                                schema = @Schema(type = "string", format = "binary"))),
                                        @ApiResponse(
                                                responseCode = "400",
                                                description =
                                                        "A TimeStampResp with status rejection (the request is at fault).",
                                                content =
                                                        @Content(
                                                                mediaType = "application/timestamp-reply",
                                                                schema = @Schema(type = "string", format = "binary"))),
                                        @ApiResponse(
                                                responseCode = "401",
                                                description =
                                                        "A client key is needed (text/plain); WWW-Authenticate names Bearer and Basic.",
                                                content =
                                                        @Content(mediaType = TEXT, schema = @Schema(type = "string"))),
                                        @ApiResponse(
                                                responseCode = "403",
                                                description =
                                                        "The request carries a browser session cookie (text/plain).",
                                                content =
                                                        @Content(mediaType = TEXT, schema = @Schema(type = "string"))),
                                        @ApiResponse(
                                                responseCode = "413",
                                                description =
                                                        "The request is larger than datum.tsa.max-request-size (text/plain).",
                                                content =
                                                        @Content(mediaType = TEXT, schema = @Schema(type = "string"))),
                                        @ApiResponse(
                                                responseCode = "415",
                                                description =
                                                        "The Content-Type is not application/timestamp-query (text/plain).",
                                                content =
                                                        @Content(mediaType = TEXT, schema = @Schema(type = "string"))),
                                        @ApiResponse(
                                                responseCode = "429",
                                                description =
                                                        "Too many requests, or too many wrong keys from this address (text/plain).",
                                                content =
                                                        @Content(mediaType = TEXT, schema = @Schema(type = "string"))),
                                        @ApiResponse(
                                                responseCode = "503",
                                                description = "A TimeStampResp: the server cannot issue a token now.",
                                                content =
                                                        @Content(
                                                                mediaType = "application/timestamp-reply",
                                                                schema = @Schema(type = "string", format = "binary")))
                                    })),
            @RouterOperation(
                    path = PATH + "/certificate",
                    method = org.springframework.web.bind.annotation.RequestMethod.GET,
                    beanClass = TsaWebFluxHandlers.class,
                    beanMethod = "certificate",
                    operation =
                            @Operation(
                                    operationId = "getTimestampCertificate",
                                    summary = "The certificate tokens are signed with now",
                                    tags = "datum-tsa",
                                    description =
                                            "The chain as PEM, the server's own certificate first; format=der answers that certificate alone. Public: a verifier needs it.",
                                    parameters =
                                            @Parameter(
                                                    name = "format",
                                                    in = ParameterIn.QUERY,
                                                    description = "der for the server's certificate alone.",
                                                    schema = @Schema(type = "string", allowableValues = "der")),
                                    responses = {
                                        @ApiResponse(
                                                responseCode = "200",
                                                description = "The certificate.",
                                                content = {
                                                    @Content(
                                                            mediaType = "application/pem-certificate-chain",
                                                            schema = @Schema(type = "string")),
                                                    @Content(
                                                            mediaType = "application/pkix-cert",
                                                            schema = @Schema(type = "string", format = "binary"))
                                                }),
                                        @ApiResponse(
                                                responseCode = "503",
                                                description = "The server has no certificate it can use (text/plain).",
                                                content = @Content(mediaType = TEXT, schema = @Schema(type = "string")))
                                    })),
            @RouterOperation(
                    path = PATH + "/certificates",
                    method = org.springframework.web.bind.annotation.RequestMethod.GET,
                    beanClass = TsaWebFluxHandlers.class,
                    beanMethod = "certificates",
                    operation =
                            @Operation(
                                    operationId = "getTimestampCertificates",
                                    summary = "Every certificate the server has signed with",
                                    tags = "datum-tsa",
                                    description =
                                            "The one in use first, then the retired ones, each chain as PEM after comment lines naming it. Public.",
                                    responses = {
                                        @ApiResponse(
                                                responseCode = "200",
                                                description = "The certificates.",
                                                content =
                                                        @Content(
                                                                mediaType = "application/x-pem-file",
                                                                schema = @Schema(type = "string"))),
                                        @ApiResponse(
                                                responseCode = "503",
                                                description = "The server has no certificate (text/plain).",
                                                content = @Content(mediaType = TEXT, schema = @Schema(type = "string")))
                                    }))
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
