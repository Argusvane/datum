package com.argusvane.datum.forms.spring.openapi;

import io.swagger.v3.oas.annotations.Operation;
import io.swagger.v3.oas.annotations.Parameter;
import io.swagger.v3.oas.annotations.enums.ParameterIn;
import io.swagger.v3.oas.annotations.media.Content;
import io.swagger.v3.oas.annotations.media.Schema;
import io.swagger.v3.oas.annotations.responses.ApiResponse;
import io.swagger.v3.oas.annotations.tags.Tag;
import java.lang.annotation.ElementType;
import java.lang.annotation.Retention;
import java.lang.annotation.RetentionPolicy;
import java.lang.annotation.Target;

/**
 * The OpenAPI description of each datum-forms endpoint, one annotation per operation. The Spring MVC controller method and
 * the WebFlux handler method of an endpoint carry the same one, so both stacks publish the same document; springdoc
 * reads it through the meta-annotation. Response headers are not written here: the library's endpoint catalog adds them.
 */
public final class FormsOperations {

    private static final String ERRORS = "#/components/schemas/ErrorsBody";

    private FormsOperations() {}

    /** The group the endpoints are listed under: on the controllers and on the WebFlux handlers. */
    @Target(ElementType.TYPE)
    @Retention(RetentionPolicy.RUNTIME)
    @Tag(name = "datum-forms", description = "Form definitions, translations and data sources.")
    public @interface Group {}

    @Target(ElementType.METHOD)
    @Retention(RetentionPolicy.RUNTIME)
    @Operation(
            operationId = "getFormDefinition",
            summary = "A form's definition",
            description =
                    "The public copy by default (server-secret rules removed); public=false is served only while the builder is on (datum.builder.enabled), else 404, and needs permission to build; sha256 serves that version.",
            parameters = {
                @Parameter(
                        name = "key",
                        in = ParameterIn.PATH,
                        required = true,
                        description = "The form key.",
                        schema = @Schema(type = "string")),
                @Parameter(
                        name = "public",
                        in = ParameterIn.QUERY,
                        description = "true (default) for the public copy, false for the full definition.",
                        schema = @Schema(type = "boolean", defaultValue = "true")),
                @Parameter(
                        name = "sha256",
                        in = ParameterIn.QUERY,
                        description = "A version of the form by hash.",
                        schema = @Schema(type = "string")),
                @Parameter(
                        name = "If-Match",
                        in = ParameterIn.HEADER,
                        description = "The ETag of the copy the client insists on; another current one answers 409.",
                        schema = @Schema(type = "string")),
                @Parameter(
                        name = "If-None-Match",
                        in = ParameterIn.HEADER,
                        description = "The ETag of the copy the client holds.",
                        schema = @Schema(type = "string"))
            },
            responses = {
                @ApiResponse(
                        responseCode = "200",
                        description = "The definition.",
                        content = @Content(mediaType = "application/json", schema = @Schema(type = "object"))),
                @ApiResponse(responseCode = "304", description = "The client's copy is current.", content = @Content),
                @ApiResponse(
                        responseCode = "400",
                        description = "public is not true or false (bad_request).",
                        content = @Content(mediaType = "application/json", schema = @Schema(ref = ERRORS))),
                @ApiResponse(
                        responseCode = "403",
                        description =
                                "Refused by the application's security (access.denied when it installs DatumSecurityResponses).",
                        content = @Content(mediaType = "application/json", schema = @Schema(ref = ERRORS))),
                @ApiResponse(
                        responseCode = "404",
                        description =
                                "No such form or version (form.notFound); public=false with the builder off (no body).",
                        content = @Content(mediaType = "application/json", schema = @Schema(ref = ERRORS))),
                @ApiResponse(
                        responseCode = "409",
                        description = "If-Match names another copy than the current one (form.outdated).",
                        content = @Content(mediaType = "application/json", schema = @Schema(ref = ERRORS)))
            })
    public @interface GetFormDefinition {}

    @Target(ElementType.METHOD)
    @Retention(RetentionPolicy.RUNTIME)
    @Operation(
            operationId = "getFormTranslations",
            summary = "A form's host translation catalog",
            parameters = {
                @Parameter(
                        name = "key",
                        in = ParameterIn.PATH,
                        required = true,
                        description = "The form key.",
                        schema = @Schema(type = "string")),
                @Parameter(
                        name = "If-Match",
                        in = ParameterIn.HEADER,
                        description = "The ETag of the copy the client insists on; another current one answers 409.",
                        schema = @Schema(type = "string")),
                @Parameter(
                        name = "If-None-Match",
                        in = ParameterIn.HEADER,
                        description = "The ETag of the catalog the client holds.",
                        schema = @Schema(type = "string"))
            },
            responses = {
                @ApiResponse(
                        responseCode = "200",
                        description = "{catalog: {locale: {kind: {owner: tree}}}}.",
                        content = @Content(mediaType = "application/json", schema = @Schema(type = "object"))),
                @ApiResponse(
                        responseCode = "304",
                        description = "The client's catalog is current.",
                        content = @Content),
                @ApiResponse(
                        responseCode = "403",
                        description =
                                "Refused by the application's security (access.denied when it installs DatumSecurityResponses).",
                        content = @Content(mediaType = "application/json", schema = @Schema(ref = ERRORS))),
                @ApiResponse(
                        responseCode = "404",
                        description = "No such form (form.notFound).",
                        content = @Content(mediaType = "application/json", schema = @Schema(ref = ERRORS))),
                @ApiResponse(
                        responseCode = "409",
                        description = "If-Match names another copy than the current one (form.outdated).",
                        content = @Content(mediaType = "application/json", schema = @Schema(ref = ERRORS)))
            })
    public @interface GetFormTranslations {}

    @Target(ElementType.METHOD)
    @Retention(RetentionPolicy.RUNTIME)
    @Operation(
            operationId = "getDataSourceItems",
            summary = "A data source's options",
            parameters = {
                @Parameter(
                        name = "id",
                        in = ParameterIn.PATH,
                        required = true,
                        description = "The data source id.",
                        schema = @Schema(type = "string")),
                @Parameter(
                        name = "locale",
                        in = ParameterIn.QUERY,
                        description = "A locale code such as fr-CA; without a usable one, the negotiated language.",
                        schema = @Schema(type = "string")),
                @Parameter(
                        name = "form",
                        in = ParameterIn.QUERY,
                        description =
                                "The form being filled: the data source provider gets it, and the application's security may read it (the per-form recipe).",
                        schema = @Schema(type = "string"))
            },
            responses = {
                @ApiResponse(
                        responseCode = "200",
                        description = "{items: [{value, label, description?}]}.",
                        content = @Content(mediaType = "application/json", schema = @Schema(type = "object"))),
                @ApiResponse(
                        responseCode = "403",
                        description =
                                "Refused by the application's security (access.denied when it installs DatumSecurityResponses).",
                        content = @Content(mediaType = "application/json", schema = @Schema(ref = ERRORS))),
                @ApiResponse(
                        responseCode = "404",
                        description = "No provider, or an unknown source (data_source.notFound).",
                        content = @Content(mediaType = "application/json", schema = @Schema(ref = ERRORS)))
            })
    public @interface GetDataSourceItems {}
}
