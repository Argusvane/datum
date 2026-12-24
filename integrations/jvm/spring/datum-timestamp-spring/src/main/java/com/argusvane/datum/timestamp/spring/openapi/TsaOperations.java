package com.argusvane.datum.timestamp.spring.openapi;

import io.swagger.v3.oas.annotations.Operation;
import io.swagger.v3.oas.annotations.Parameter;
import io.swagger.v3.oas.annotations.enums.ParameterIn;
import io.swagger.v3.oas.annotations.headers.Header;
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
 * The OpenAPI description of each datum-tsa endpoint, one annotation per operation. The Spring MVC controller method and
 * the WebFlux handler method of an endpoint carry the same one, so both stacks publish the same document; springdoc
 * reads it through the meta-annotation. The library's endpoint catalog adds the response headers, except the 401's
 * {@code WWW-Authenticate}, which the catalog has no row for and which is written here.
 */
public final class TsaOperations {

    private static final String ERRORS = "#/components/schemas/ErrorsBody";

    private TsaOperations() {}

    /** The group the endpoints are listed under: on the controllers and on the WebFlux handlers. */
    @Target(ElementType.TYPE)
    @Retention(RetentionPolicy.RUNTIME)
    @Tag(name = "datum-tsa", description = "An RFC 3161 timestamp server and its published certificates.")
    public @interface Group {}

    @Target(ElementType.METHOD)
    @Retention(RetentionPolicy.RUNTIME)
    @Operation(
            operationId = "issueTimestamp",
            summary = "Issue an RFC 3161 timestamp token",
            description =
                    "Takes a TimeStampReq (DER) and answers a TimeStampResp (DER): 200 with a token, 400 when the request is refused and 503 "
                            + "when the server cannot issue one; both carry a PKIFailureInfo and a statusString. A client key is sent as a bearer token or as "
                            + "the password of HTTP Basic authentication.",
            requestBody =
                    @RequestBody(
                            required = true,
                            description = "A TimeStampReq, DER.",
                            content =
                                    @Content(
                                            mediaType = "application/timestamp-query",
                                            schema = @Schema(type = "string", format = "binary"))),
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
                        description = "A TimeStampResp with status rejection (the request is at fault).",
                        content =
                                @Content(
                                        mediaType = "application/timestamp-reply",
                                        schema = @Schema(type = "string", format = "binary"))),
                @ApiResponse(
                        responseCode = "401",
                        description = "A client key is needed (text/plain); WWW-Authenticate names Bearer and Basic.",
                        headers = @Header(name = "WWW-Authenticate"),
                        content = @Content(mediaType = "text/plain", schema = @Schema(type = "string"))),
                @ApiResponse(
                        responseCode = "403",
                        description = "The request carries a browser session cookie (text/plain).",
                        content = @Content(mediaType = "text/plain", schema = @Schema(type = "string"))),
                @ApiResponse(
                        responseCode = "413",
                        description = "The request is larger than datum.tsa.max-request-size (text/plain).",
                        content = @Content(mediaType = "text/plain", schema = @Schema(type = "string"))),
                @ApiResponse(
                        responseCode = "415",
                        description = "The Content-Type is not application/timestamp-query (text/plain).",
                        content = @Content(mediaType = "text/plain", schema = @Schema(type = "string"))),
                @ApiResponse(
                        responseCode = "429",
                        description = "Too many requests, or too many wrong keys from this address (text/plain).",
                        content = @Content(mediaType = "text/plain", schema = @Schema(type = "string"))),
                @ApiResponse(
                        responseCode = "503",
                        description = "A TimeStampResp: the server cannot issue a token now.",
                        content =
                                @Content(
                                        mediaType = "application/timestamp-reply",
                                        schema = @Schema(type = "string", format = "binary")))
            })
    public @interface IssueTimestamp {}

    @Target(ElementType.METHOD)
    @Retention(RetentionPolicy.RUNTIME)
    @Operation(
            operationId = "getTimestampCertificate",
            summary = "The certificate tokens are signed with now",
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
                        content = @Content(mediaType = "text/plain", schema = @Schema(type = "string")))
            })
    public @interface GetTimestampCertificate {}

    @Target(ElementType.METHOD)
    @Retention(RetentionPolicy.RUNTIME)
    @Operation(
            operationId = "getTimestampCertificates",
            summary = "Every certificate the server has signed with",
            description =
                    "The one in use first, then the retired ones, each chain as PEM after comment lines naming it. Public.",
            responses = {
                @ApiResponse(
                        responseCode = "200",
                        description = "The certificates.",
                        content = @Content(mediaType = "application/x-pem-file", schema = @Schema(type = "string"))),
                @ApiResponse(
                        responseCode = "503",
                        description = "The server has no certificate (text/plain).",
                        content = @Content(mediaType = "text/plain", schema = @Schema(type = "string")))
            })
    public @interface GetTimestampCertificates {}
}
