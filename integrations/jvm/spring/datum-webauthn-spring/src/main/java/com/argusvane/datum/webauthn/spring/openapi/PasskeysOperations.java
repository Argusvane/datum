package com.argusvane.datum.webauthn.spring.openapi;

import io.swagger.v3.oas.annotations.Operation;
import io.swagger.v3.oas.annotations.Parameter;
import io.swagger.v3.oas.annotations.enums.ParameterIn;
import io.swagger.v3.oas.annotations.media.Content;
import io.swagger.v3.oas.annotations.media.Schema;
import io.swagger.v3.oas.annotations.parameters.RequestBody;
import io.swagger.v3.oas.annotations.responses.ApiResponse;
import io.swagger.v3.oas.annotations.tags.Tag;
import java.lang.annotation.ElementType;
import java.lang.annotation.Retention;
import java.lang.annotation.RetentionPolicy;
import java.lang.annotation.Target;

/**
 * The OpenAPI description of each datum-webauthn endpoint, one annotation per operation. The Spring MVC controller method and
 * the WebFlux handler method of an endpoint carry the same one, so both stacks publish the same document; springdoc
 * reads it through the meta-annotation. Response headers are not written here: the library's endpoint catalog adds them.
 */
public final class PasskeysOperations {

    private static final String ERRORS = "#/components/schemas/ErrorsBody";

    private PasskeysOperations() {}

    /** The group the endpoints are listed under: on the controllers and on the WebFlux handlers. */
    @Target(ElementType.TYPE)
    @Retention(RetentionPolicy.RUNTIME)
    @Tag(name = "datum-webauthn", description = "Passkeys: registration, the caller's own passkeys and a self-test.")
    public @interface Group {}

    @Target(ElementType.METHOD)
    @Retention(RetentionPolicy.RUNTIME)
    @Operation(
            operationId = "passkeyChallenge",
            summary = "A passkey registration challenge",
            description =
                    "{context: submit|amend|test, form?, label?}. With a form key: a passkey made at that form (the form must sign); without: "
                            + "a passkey a signed-in person adds ahead of time. The answer is what the engine's registerCredential() reads: {challenge, token, "
                            + "expires, rp, user, userVerification, residentKey, excludeCredentials, pubKeyCredParams, attestation}.",
            requestBody =
                    @RequestBody(
                            required = true,
                            content = @Content(mediaType = "application/json", schema = @Schema(type = "object"))),
            responses = {
                @ApiResponse(
                        responseCode = "200",
                        description = "The options.",
                        content = @Content(mediaType = "application/json", schema = @Schema(type = "object"))),
                @ApiResponse(
                        responseCode = "403",
                        description =
                                "Refused (signing.sign_in, signing.context, signing.register_off; access.denied by the application's security with DatumSecurityResponses).",
                        content = @Content(mediaType = "application/json", schema = @Schema(ref = ERRORS))),
                @ApiResponse(
                        responseCode = "404",
                        description = "No such form, or it does not sign (signing.off).",
                        content = @Content(mediaType = "application/json", schema = @Schema(ref = ERRORS))),
                @ApiResponse(
                        responseCode = "429",
                        description = "Too many requests (flood).",
                        content = @Content(mediaType = "application/json", schema = @Schema(ref = ERRORS))),
                @ApiResponse(
                        responseCode = "503",
                        description = "Passkeys are not set up (signing.not_set_up).",
                        content = @Content(mediaType = "application/json", schema = @Schema(ref = ERRORS)))
            })
    public @interface PasskeyChallenge {}

    @Target(ElementType.METHOD)
    @Retention(RetentionPolicy.RUNTIME)
    @Operation(
            operationId = "passkeyRegister",
            summary = "Verify and store a passkey the browser created",
            description =
                    "{token, label?, context, form?, credential: {id, publicKey, algorithm, transports, userHandle, response}}: what the engine's "
                            + "registerCredential() returned. Answers 201 with {id, transports, algorithm, publicKey, label, createdAt}.",
            requestBody =
                    @RequestBody(
                            required = true,
                            content = @Content(mediaType = "application/json", schema = @Schema(type = "object"))),
            responses = {
                @ApiResponse(
                        responseCode = "201",
                        description = "The stored passkey.",
                        content = @Content(mediaType = "application/json", schema = @Schema(type = "object"))),
                @ApiResponse(
                        responseCode = "400",
                        description =
                                "The body could not be read, or the challenge expired or was used (passkey.bad_request, passkey.challenge).",
                        content = @Content(mediaType = "application/json", schema = @Schema(ref = ERRORS))),
                @ApiResponse(
                        responseCode = "403",
                        description =
                                "Refused (signing.*; access.denied by the application's security with DatumSecurityResponses).",
                        content = @Content(mediaType = "application/json", schema = @Schema(ref = ERRORS))),
                @ApiResponse(
                        responseCode = "404",
                        description = "No such form, or it does not sign.",
                        content = @Content(mediaType = "application/json", schema = @Schema(ref = ERRORS))),
                @ApiResponse(
                        responseCode = "409",
                        description = "Registered already (passkey.exists).",
                        content = @Content(mediaType = "application/json", schema = @Schema(ref = ERRORS))),
                @ApiResponse(
                        responseCode = "422",
                        description = "A WebAuthn check failed (passkey.invalid).",
                        content = @Content(mediaType = "application/json", schema = @Schema(ref = ERRORS))),
                @ApiResponse(
                        responseCode = "429",
                        description = "Too many requests (flood).",
                        content = @Content(mediaType = "application/json", schema = @Schema(ref = ERRORS))),
                @ApiResponse(
                        responseCode = "503",
                        description = "Passkeys are not set up (signing.not_set_up).",
                        content = @Content(mediaType = "application/json", schema = @Schema(ref = ERRORS)))
            })
    public @interface PasskeyRegister {}

    @Target(ElementType.METHOD)
    @Retention(RetentionPolicy.RUNTIME)
    @Operation(
            operationId = "listPasskeys",
            summary = "The caller's passkeys",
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
                        content = @Content(mediaType = "application/json", schema = @Schema(type = "object"))),
                @ApiResponse(
                        responseCode = "403",
                        description =
                                "Refused by the application's security (access.denied when it installs DatumSecurityResponses).",
                        content = @Content(mediaType = "application/json", schema = @Schema(ref = ERRORS))),
                @ApiResponse(
                        responseCode = "404",
                        description = "No such form, or it does not sign.",
                        content = @Content(mediaType = "application/json", schema = @Schema(ref = ERRORS)))
            })
    public @interface ListPasskeys {}

    @Target(ElementType.METHOD)
    @Retention(RetentionPolicy.RUNTIME)
    @Operation(
            operationId = "removePasskey",
            summary = "Revoke and remove a passkey",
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
                        content = @Content(mediaType = "application/json", schema = @Schema(type = "object"))),
                @ApiResponse(
                        responseCode = "404",
                        description = "No such passkey (passkey.notFound), or not the caller's.",
                        content = @Content(mediaType = "application/json", schema = @Schema(ref = ERRORS)))
            })
    public @interface RemovePasskey {}

    @Target(ElementType.METHOD)
    @Retention(RetentionPolicy.RUNTIME)
    @Operation(
            operationId = "passkeyCheckChallenge",
            summary = "A challenge to test one of the caller's passkeys",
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
                        content = @Content(mediaType = "application/json", schema = @Schema(type = "object"))),
                @ApiResponse(
                        responseCode = "404",
                        description = "No such passkey of the caller's.",
                        content = @Content(mediaType = "application/json", schema = @Schema(ref = ERRORS))),
                @ApiResponse(
                        responseCode = "409",
                        description = "The passkey was revoked (passkey.revoked).",
                        content = @Content(mediaType = "application/json", schema = @Schema(ref = ERRORS))),
                @ApiResponse(
                        responseCode = "429",
                        description = "Too many requests (flood).",
                        content = @Content(mediaType = "application/json", schema = @Schema(ref = ERRORS))),
                @ApiResponse(
                        responseCode = "503",
                        description = "Passkeys are not set up (signing.not_set_up).",
                        content = @Content(mediaType = "application/json", schema = @Schema(ref = ERRORS)))
            })
    public @interface PasskeyCheckChallenge {}

    @Target(ElementType.METHOD)
    @Retention(RetentionPolicy.RUNTIME)
    @Operation(
            operationId = "passkeyCheck",
            summary = "Check the assertion a passkey test made",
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
                            content = @Content(mediaType = "application/json", schema = @Schema(type = "object"))),
            responses = {
                @ApiResponse(
                        responseCode = "200",
                        description = "It verifies.",
                        content = @Content(mediaType = "application/json", schema = @Schema(type = "object"))),
                @ApiResponse(
                        responseCode = "400",
                        description = "The body could not be read, or the challenge expired or was used.",
                        content = @Content(mediaType = "application/json", schema = @Schema(ref = ERRORS))),
                @ApiResponse(
                        responseCode = "404",
                        description = "No such passkey of the caller's.",
                        content = @Content(mediaType = "application/json", schema = @Schema(ref = ERRORS))),
                @ApiResponse(
                        responseCode = "409",
                        description = "The passkey was revoked.",
                        content = @Content(mediaType = "application/json", schema = @Schema(ref = ERRORS))),
                @ApiResponse(
                        responseCode = "422",
                        description = "It does not verify, or the counter did not go up.",
                        content = @Content(mediaType = "application/json", schema = @Schema(ref = ERRORS))),
                @ApiResponse(
                        responseCode = "503",
                        description = "Passkeys are not set up (signing.not_set_up).",
                        content = @Content(mediaType = "application/json", schema = @Schema(ref = ERRORS)))
            })
    public @interface PasskeyCheck {}
}
