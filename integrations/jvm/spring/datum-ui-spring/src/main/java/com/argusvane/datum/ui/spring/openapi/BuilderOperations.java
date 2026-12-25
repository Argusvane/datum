package com.argusvane.datum.ui.spring.openapi;

import com.argusvane.datum.ui.builder.LocaleChanges;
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
 * The OpenAPI description of each datum-ui endpoint, one annotation per operation. The Spring MVC controller method and
 * the WebFlux handler method of an endpoint carry the same one, so both stacks publish the same document; springdoc
 * reads it through the meta-annotation. Response headers are not written here: the library's endpoint catalog adds them.
 */
public final class BuilderOperations {

    private static final String ERRORS = "#/components/schemas/ErrorsBody";

    private BuilderOperations() {}

    /** The group the endpoints are listed under: on the controllers and on the WebFlux handlers. */
    @Target(ElementType.TYPE)
    @Retention(RetentionPolicy.RUNTIME)
    @Tag(
            name = "datum-ui",
            description = "The builder's writes: create and save form definitions and their translations.")
    public @interface Group {}

    @Target(ElementType.METHOD)
    @Retention(RetentionPolicy.RUNTIME)
    @Operation(
            operationId = "createForm",
            summary = "Create a form from a definition",
            description =
                    "The form key is the definition's id. The definition is checked by the sandbox kernel before it is stored.",
            requestBody =
                    @RequestBody(
                            required = true,
                            description = "The form definition.",
                            content = @Content(mediaType = "application/json", schema = @Schema(type = "object"))),
            parameters =
                    @Parameter(
                            name = LocaleChanges.HEADER,
                            in = ParameterIn.HEADER,
                            description =
                                    "The builder's language changes, JSON {removed: [codes], renamed: [{from, to}]}.",
                            schema = @Schema(type = "string")),
            responses = {
                @ApiResponse(
                        responseCode = "201",
                        description =
                                "Created: {key, version, sha256, savedAt, catalog, warnings, kernelWarnings, removedLocales}.",
                        content = @Content(mediaType = "application/json", schema = @Schema(type = "object"))),
                @ApiResponse(
                        responseCode = "403",
                        description =
                                "Refused by the application's security: building is for some people only (access.denied when it installs DatumSecurityResponses).",
                        content = @Content(mediaType = "application/json", schema = @Schema(ref = ERRORS))),
                @ApiResponse(
                        responseCode = "409",
                        description = "A form has this id already (form.exists).",
                        content = @Content(mediaType = "application/json", schema = @Schema(ref = ERRORS))),
                @ApiResponse(
                        responseCode = "422",
                        description =
                                "Refused by the shape check or the kernel: errors[].code and kernel[].code name each finding (for example pattern.risky), errors[].message says it for the author and kernel[].where is its place.",
                        content = @Content(mediaType = "application/json", schema = @Schema(ref = ERRORS))),
                @ApiResponse(
                        responseCode = "501",
                        description = "The form repository is read-only (forms.readOnly).",
                        content = @Content(mediaType = "application/json", schema = @Schema(ref = ERRORS)))
            })
    public @interface CreateForm {}

    @Target(ElementType.METHOD)
    @Retention(RetentionPolicy.RUNTIME)
    @Operation(
            operationId = "saveForm",
            summary = "Save a form's definition",
            description =
                    "Order of refusals: the application's security (401/403), 404, 415, 413, 409 (If-Match is not the current hash), 400 (not JSON), 501 (read-only), 422 (shape, id), 400 (the language changes), 422 (kernel verdict), 503 (the sandbox could not check it). Nothing is stored on any refusal.",
            requestBody =
                    @RequestBody(
                            required = true,
                            description = "The form definition; its id must be the key.",
                            content = @Content(mediaType = "application/json", schema = @Schema(type = "object"))),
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
                        description =
                                "The ETag of the definition this save builds on (GET .../definition?public=false).",
                        schema = @Schema(type = "string")),
                @Parameter(
                        name = LocaleChanges.HEADER,
                        in = ParameterIn.HEADER,
                        description = "The builder's language changes, JSON {removed: [codes], renamed: [{from, to}]}.",
                        schema = @Schema(type = "string"))
            },
            responses = {
                @ApiResponse(
                        responseCode = "200",
                        description =
                                "Saved: {key, version, sha256, savedAt, catalog, warnings, kernelWarnings, removedLocales}.",
                        content = @Content(mediaType = "application/json", schema = @Schema(type = "object"))),
                @ApiResponse(
                        responseCode = "403",
                        description =
                                "Refused by the application's security: building is for some people only (access.denied when it installs DatumSecurityResponses).",
                        content = @Content(mediaType = "application/json", schema = @Schema(ref = ERRORS))),
                @ApiResponse(
                        responseCode = "404",
                        description = "No such form (form.notFound).",
                        content = @Content(mediaType = "application/json", schema = @Schema(ref = ERRORS))),
                @ApiResponse(
                        responseCode = "409",
                        description =
                                "The form changed since it was loaded (form.outdated); the ETag names the current one.",
                        content = @Content(mediaType = "application/json", schema = @Schema(ref = ERRORS))),
                @ApiResponse(
                        responseCode = "422",
                        description =
                                "Refused by the shape check or the kernel: errors[].code and kernel[].code name each finding (for example pattern.risky), with no top-level code; a too-deep or too-costly definition carries the top-level code definition.tooDeep or definition.tooCostly.",
                        content = @Content(mediaType = "application/json", schema = @Schema(ref = ERRORS))),
                @ApiResponse(
                        responseCode = "501",
                        description = "The form repository is read-only (forms.readOnly).",
                        content = @Content(mediaType = "application/json", schema = @Schema(ref = ERRORS)))
            })
    public @interface SaveForm {}

    @Target(ElementType.METHOD)
    @Retention(RetentionPolicy.RUNTIME)
    @Operation(
            operationId = "saveFormTranslations",
            summary = "Save a form's host translation catalog",
            requestBody =
                    @RequestBody(
                            required = true,
                            description = "{catalog: {locale: {kind: {owner: tree}}}}, or the catalog itself.",
                            content = @Content(mediaType = "application/json", schema = @Schema(type = "object"))),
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
                        description = "The ETag of the catalog this save builds on (GET .../translations).",
                        schema = @Schema(type = "string"))
            },
            responses = {
                @ApiResponse(
                        responseCode = "200",
                        description = "Saved: {catalog, savedAt}.",
                        content = @Content(mediaType = "application/json", schema = @Schema(type = "object"))),
                @ApiResponse(
                        responseCode = "403",
                        description =
                                "Refused by the application's security: building is for some people only (access.denied when it installs DatumSecurityResponses).",
                        content = @Content(mediaType = "application/json", schema = @Schema(ref = ERRORS))),
                @ApiResponse(
                        responseCode = "404",
                        description = "No such form (form.notFound).",
                        content = @Content(mediaType = "application/json", schema = @Schema(ref = ERRORS))),
                @ApiResponse(
                        responseCode = "409",
                        description = "The catalog changed since it was loaded (form.outdated).",
                        content = @Content(mediaType = "application/json", schema = @Schema(ref = ERRORS))),
                @ApiResponse(
                        responseCode = "422",
                        description = "Not a catalog (catalog.invalid).",
                        content = @Content(mediaType = "application/json", schema = @Schema(ref = ERRORS)))
            })
    public @interface SaveFormTranslations {}
}
