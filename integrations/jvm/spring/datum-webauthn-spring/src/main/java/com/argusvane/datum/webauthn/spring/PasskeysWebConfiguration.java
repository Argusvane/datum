package com.argusvane.datum.webauthn.spring;

import com.argusvane.datum.springweb.webflux.DatumMethodRules;
import com.argusvane.datum.springweb.webflux.DatumRouteRegistry;
import com.argusvane.datum.webauthn.web.PasskeysApi;
import com.argusvane.datum.webauthn.web.PasskeysRoutes;
import com.argusvane.datum.webauthn.web.mvc.PasskeysMvcController;
import com.argusvane.datum.webauthn.web.webflux.PasskeysWebFluxHandlers;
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
        private static final String ERRORS = "#/components/schemas/ErrorsBody";
        private static final String JSON = "application/json";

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
                    beanMethod = "challenge",
                    operation =
                            @Operation(
                                    operationId = "passkeyChallenge",
                                    summary = "A passkey registration challenge",
                                    tags = "datum-webauthn",
                                    description =
                                            "{context: submit|amend|test, form?, label?}. With a form key: a passkey made at that form (the form must sign); without: "
                                                    + "a passkey a signed-in person adds ahead of time. The answer is what the engine's registerCredential() reads.",
                                    requestBody =
                                            @RequestBody(
                                                    required = true,
                                                    content =
                                                            @Content(
                                                                    mediaType = JSON,
                                                                    schema = @Schema(type = "object"))),
                                    responses = {
                                        @ApiResponse(
                                                responseCode = "200",
                                                description = "The options.",
                                                content =
                                                        @Content(mediaType = JSON, schema = @Schema(type = "object"))),
                                        @ApiResponse(
                                                responseCode = "403",
                                                description =
                                                        "Refused (signing.sign_in, signing.context, signing.register_off; access.denied by the application's security with DatumSecurityResponses).",
                                                content = @Content(mediaType = JSON, schema = @Schema(ref = ERRORS))),
                                        @ApiResponse(
                                                responseCode = "404",
                                                description = "No such form, or it does not sign (signing.off).",
                                                content = @Content(mediaType = JSON, schema = @Schema(ref = ERRORS))),
                                        @ApiResponse(
                                                responseCode = "429",
                                                description = "Too many requests (flood).",
                                                content = @Content(mediaType = JSON, schema = @Schema(ref = ERRORS))),
                                        @ApiResponse(
                                                responseCode = "503",
                                                description = "Passkeys are not set up (signing.not_set_up).",
                                                content = @Content(mediaType = JSON, schema = @Schema(ref = ERRORS)))
                                    })),
            @RouterOperation(
                    path = PATH + "/register",
                    method = RequestMethod.POST,
                    beanClass = PasskeysWebFluxHandlers.class,
                    beanMethod = "register",
                    operation =
                            @Operation(
                                    operationId = "passkeyRegister",
                                    summary = "Verify and store a passkey the browser created",
                                    tags = "datum-webauthn",
                                    description =
                                            "{token, label?, context, form?, credential: {id, publicKey, algorithm, transports, userHandle, response}}: what the engine's "
                                                    + "registerCredential() returned. Answers 201 with {id, transports, algorithm, publicKey, label, createdAt}.",
                                    requestBody =
                                            @RequestBody(
                                                    required = true,
                                                    content =
                                                            @Content(
                                                                    mediaType = JSON,
                                                                    schema = @Schema(type = "object"))),
                                    responses = {
                                        @ApiResponse(
                                                responseCode = "201",
                                                description = "The stored passkey.",
                                                content =
                                                        @Content(mediaType = JSON, schema = @Schema(type = "object"))),
                                        @ApiResponse(
                                                responseCode = "400",
                                                description =
                                                        "The body could not be read, or the challenge expired or was used (passkey.bad_request, passkey.challenge).",
                                                content = @Content(mediaType = JSON, schema = @Schema(ref = ERRORS))),
                                        @ApiResponse(
                                                responseCode = "403",
                                                description =
                                                        "Refused (signing.*; access.denied by the application's security with DatumSecurityResponses).",
                                                content = @Content(mediaType = JSON, schema = @Schema(ref = ERRORS))),
                                        @ApiResponse(
                                                responseCode = "404",
                                                description = "No such form, or it does not sign.",
                                                content = @Content(mediaType = JSON, schema = @Schema(ref = ERRORS))),
                                        @ApiResponse(
                                                responseCode = "409",
                                                description = "Registered already (passkey.exists).",
                                                content = @Content(mediaType = JSON, schema = @Schema(ref = ERRORS))),
                                        @ApiResponse(
                                                responseCode = "422",
                                                description = "A WebAuthn check failed (passkey.invalid).",
                                                content = @Content(mediaType = JSON, schema = @Schema(ref = ERRORS))),
                                        @ApiResponse(
                                                responseCode = "429",
                                                description = "Too many requests (flood).",
                                                content = @Content(mediaType = JSON, schema = @Schema(ref = ERRORS))),
                                        @ApiResponse(
                                                responseCode = "503",
                                                description = "Passkeys are not set up (signing.not_set_up).",
                                                content = @Content(mediaType = JSON, schema = @Schema(ref = ERRORS)))
                                    })),
            @RouterOperation(
                    path = PATH + "/passkeys",
                    method = RequestMethod.GET,
                    beanClass = PasskeysWebFluxHandlers.class,
                    beanMethod = "mine",
                    operation =
                            @Operation(
                                    operationId = "listPasskeys",
                                    summary = "The caller's passkeys",
                                    tags = "datum-webauthn",
                                    description =
                                            "With form: the passkeys the page offers the browser, and a signing block of what the page needs. Without: the caller's list. "
                                                    + "An anonymous caller has none.",
                                    parameters =
                                            @Parameter(
                                                    name = "form",
                                                    in = ParameterIn.QUERY,
                                                    description = "A form key.",
                                                    schema = @Schema(type = "string")),
                                    responses = {
                                        @ApiResponse(
                                                responseCode = "200",
                                                description = "{passkeys: [...], signing?}.",
                                                content =
                                                        @Content(mediaType = JSON, schema = @Schema(type = "object"))),
                                        @ApiResponse(
                                                responseCode = "403",
                                                description =
                                                        "Refused by the application's security (access.denied when it installs DatumSecurityResponses).",
                                                content = @Content(mediaType = JSON, schema = @Schema(ref = ERRORS))),
                                        @ApiResponse(
                                                responseCode = "404",
                                                description = "No such form, or it does not sign.",
                                                content = @Content(mediaType = JSON, schema = @Schema(ref = ERRORS)))
                                    })),
            @RouterOperation(
                    path = PATH + "/passkeys/{id}",
                    method = RequestMethod.DELETE,
                    beanClass = PasskeysWebFluxHandlers.class,
                    beanMethod = "remove",
                    operation =
                            @Operation(
                                    operationId = "removePasskey",
                                    summary = "Revoke and remove a passkey",
                                    tags = "datum-webauthn",
                                    description =
                                            "The owner removes a passkey by its credential id. It is revoked, then deleted unless a stored "
                                                    + "submission names it (then it is kept, its label cleared).",
                                    parameters =
                                            @Parameter(
                                                    name = "id",
                                                    in = ParameterIn.PATH,
                                                    required = true,
                                                    description = "The credential id.",
                                                    schema = @Schema(type = "string")),
                                    responses = {
                                        @ApiResponse(
                                                responseCode = "200",
                                                description = "{id, status: deleted|removed}.",
                                                content =
                                                        @Content(mediaType = JSON, schema = @Schema(type = "object"))),
                                        @ApiResponse(
                                                responseCode = "404",
                                                description =
                                                        "No such passkey (passkey.notFound), or not the caller's.",
                                                content = @Content(mediaType = JSON, schema = @Schema(ref = ERRORS)))
                                    })),
            @RouterOperation(
                    path = PATH + "/passkeys/{id}/check-challenge",
                    method = RequestMethod.POST,
                    beanClass = PasskeysWebFluxHandlers.class,
                    beanMethod = "checkChallenge",
                    operation =
                            @Operation(
                                    operationId = "passkeyCheckChallenge",
                                    summary = "A challenge to test one of the caller's passkeys",
                                    tags = "datum-webauthn",
                                    description =
                                            "Answers {challenge, token, expires, rpId, allowCredentials, userVerification} for a get() ceremony. Nothing is signed.",
                                    parameters =
                                            @Parameter(
                                                    name = "id",
                                                    in = ParameterIn.PATH,
                                                    required = true,
                                                    description = "The credential id.",
                                                    schema = @Schema(type = "string")),
                                    responses = {
                                        @ApiResponse(
                                                responseCode = "200",
                                                description = "The options.",
                                                content =
                                                        @Content(mediaType = JSON, schema = @Schema(type = "object"))),
                                        @ApiResponse(
                                                responseCode = "404",
                                                description = "No such passkey of the caller's.",
                                                content = @Content(mediaType = JSON, schema = @Schema(ref = ERRORS))),
                                        @ApiResponse(
                                                responseCode = "409",
                                                description = "The passkey was revoked (passkey.revoked).",
                                                content = @Content(mediaType = JSON, schema = @Schema(ref = ERRORS))),
                                        @ApiResponse(
                                                responseCode = "429",
                                                description = "Too many requests (flood).",
                                                content = @Content(mediaType = JSON, schema = @Schema(ref = ERRORS))),
                                        @ApiResponse(
                                                responseCode = "503",
                                                description = "Passkeys are not set up (signing.not_set_up).",
                                                content = @Content(mediaType = JSON, schema = @Schema(ref = ERRORS)))
                                    })),
            @RouterOperation(
                    path = PATH + "/passkeys/{id}/check",
                    method = RequestMethod.POST,
                    beanClass = PasskeysWebFluxHandlers.class,
                    beanMethod = "check",
                    operation =
                            @Operation(
                                    operationId = "passkeyCheck",
                                    summary = "Check the assertion a passkey test made",
                                    tags = "datum-webauthn",
                                    description =
                                            "{token, assertion}. 200 {ok, lastUsed}; 422 passkey.check when it does not verify, passkey.counter when the counter did not go up.",
                                    parameters =
                                            @Parameter(
                                                    name = "id",
                                                    in = ParameterIn.PATH,
                                                    required = true,
                                                    description = "The credential id.",
                                                    schema = @Schema(type = "string")),
                                    requestBody =
                                            @RequestBody(
                                                    required = true,
                                                    content =
                                                            @Content(
                                                                    mediaType = JSON,
                                                                    schema = @Schema(type = "object"))),
                                    responses = {
                                        @ApiResponse(
                                                responseCode = "200",
                                                description = "It verifies.",
                                                content =
                                                        @Content(mediaType = JSON, schema = @Schema(type = "object"))),
                                        @ApiResponse(
                                                responseCode = "400",
                                                description =
                                                        "The body could not be read, or the challenge expired or was used.",
                                                content = @Content(mediaType = JSON, schema = @Schema(ref = ERRORS))),
                                        @ApiResponse(
                                                responseCode = "404",
                                                description = "No such passkey of the caller's.",
                                                content = @Content(mediaType = JSON, schema = @Schema(ref = ERRORS))),
                                        @ApiResponse(
                                                responseCode = "409",
                                                description = "The passkey was revoked.",
                                                content = @Content(mediaType = JSON, schema = @Schema(ref = ERRORS))),
                                        @ApiResponse(
                                                responseCode = "422",
                                                description = "It does not verify, or the counter did not go up.",
                                                content = @Content(mediaType = JSON, schema = @Schema(ref = ERRORS))),
                                        @ApiResponse(
                                                responseCode = "503",
                                                description = "Passkeys are not set up (signing.not_set_up).",
                                                content = @Content(mediaType = JSON, schema = @Schema(ref = ERRORS)))
                                    }))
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
