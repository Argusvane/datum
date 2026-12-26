package com.argusvane.datum.submissions.spring.openapi;

import io.swagger.v3.oas.annotations.Operation;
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
 * The OpenAPI description of each datum-submissions endpoint, one annotation per operation. The Spring MVC controller method and
 * the WebFlux handler method of an endpoint carry the same one, so both stacks publish the same document; springdoc
 * reads it through the meta-annotation. Response headers are not written here: the library's endpoint catalog adds them.
 */
public final class SubmissionsOperations {

    private static final String ERRORS = "#/components/schemas/ErrorsBody";

    private SubmissionsOperations() {}

    /** The group the endpoints are listed under: on the controllers and on the WebFlux handlers. */
    @Target(ElementType.TYPE)
    @Retention(RetentionPolicy.RUNTIME)
    @Tag(name = "datum-submissions", description = "Submissions: delivery, journey checks, dry runs and inspection.")
    public @interface Group {}

    @Target(ElementType.METHOD)
    @Retention(RetentionPolicy.RUNTIME)
    @Operation(
            operationId = "submitSubmission",
            summary = "Deliver a submission",
            description =
                    "{document}, and nothing beside it (a bare envelope or another member is 400 bad_document): the envelope is validated by the form's own rules in the sandbox, then handed to the application's SubmissionHandler as a new submission (the same document sent twice is two). 409 form.outdated: the page was built from an older version. 503 signing.not_set_up: the document is signed and no passkey verification is set up here. A run that failed (wasm.execution_error, outcome_too_large, definition.tooDeep) is 503, never 422: it is no judgement of the answers.",
            requestBody =
                    @RequestBody(
                            required = true,
                            content = @Content(mediaType = "application/json", schema = @Schema(type = "object"))),
            responses = {
                @ApiResponse(
                        responseCode = "200",
                        description = "The receipt {id, reference, status, digest, receipt?, warnings?}.",
                        content = @Content(mediaType = "application/json", schema = @Schema(type = "object"))),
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
                        description = "The page was built from an older version of the form (form.outdated).",
                        content = @Content(mediaType = "application/json", schema = @Schema(ref = ERRORS)))
            })
    public @interface SubmitSubmission {}

    @Target(ElementType.METHOD)
    @Retention(RetentionPolicy.RUNTIME)
    @Operation(
            operationId = "validateSubmission",
            summary = "Check a journey page or the whole journey",
            description =
                    "{document, scope: page|journey, pageId?}: scope is required, pageId goes with page only, and a bare envelope or another member is refused (400 otherwise). Answers 200 {accepted, errors, notes?} either way: errors hold only what blocks, notes the warnings and info. A run that failed is no verdict: it answers 503 with the run's code (wasm.execution_error, outcome_too_large, definition.tooDeep), as a submission does. Stores nothing.",
            requestBody =
                    @RequestBody(
                            required = true,
                            content = @Content(mediaType = "application/json", schema = @Schema(type = "object"))),
            responses = {
                @ApiResponse(
                        responseCode = "200",
                        description = "The verdict {accepted, errors, notes?}.",
                        content = @Content(mediaType = "application/json", schema = @Schema(type = "object"))),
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
                        description = "The page was built from an older version of the form (form.outdated).",
                        content = @Content(mediaType = "application/json", schema = @Schema(ref = ERRORS)))
            })
    public @interface ValidateSubmission {}

    @Target(ElementType.METHOD)
    @Retention(RetentionPolicy.RUNTIME)
    @Operation(
            operationId = "testSubmission",
            summary = "Dry run of a submission (for people who build)",
            description =
                    "{document}, as a delivery (a bare envelope or a member beside the document is 400 bad_document). Runs every step but calls no handler, publishes no event and records no use; 200 carries the report whether the outcome is accepted or rejected. Off by default.",
            requestBody =
                    @RequestBody(
                            required = true,
                            content = @Content(mediaType = "application/json", schema = @Schema(type = "object"))),
            responses = {
                @ApiResponse(
                        responseCode = "200",
                        description =
                                "The report. Besides the verdict, the errors and the kept values it names four lists, each always present and empty when none apply: clientDerived (the value paths of answers worked out in the browser and kept as sent), clockDependent (the ids of components and pages whose rules read the clock), serverRules (the ids of components whose server or server-secret rules the run applied) and visibilitySkipped (the ids of fields whose own visibleWhen the server could not replay, treated as hidden for requiredness).",
                        content = @Content(mediaType = "application/json", schema = @Schema(type = "object"))),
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
                        description = "The document names an older version of the form (form.outdated).",
                        content = @Content(mediaType = "application/json", schema = @Schema(ref = ERRORS)))
            })
    public @interface TestSubmission {}

    @Target(ElementType.METHOD)
    @Retention(RetentionPolicy.RUNTIME)
    @Operation(
            operationId = "inspectDefinition",
            summary = "The kernel's inspection of a definition (for operators)",
            description =
                    "{op, definition: object} asks about the definition given, {op, form: key} about a registered form's current one; op is public, check, inspect or test, and any other member is 400 bad_document. A request the program refuses is its answer, {ok: false, error}, in the 200. Needs permission to build. Off by default.",
            requestBody =
                    @RequestBody(
                            required = true,
                            content = @Content(mediaType = "application/json", schema = @Schema(type = "object"))),
            responses = {
                @ApiResponse(
                        responseCode = "200",
                        description = "The kernel's answer {ok, op, ...}.",
                        content = @Content(mediaType = "application/json", schema = @Schema(type = "object"))),
                @ApiResponse(
                        responseCode = "403",
                        description =
                                "Refused by the application's security (access.denied when it installs DatumSecurityResponses).",
                        content = @Content(mediaType = "application/json", schema = @Schema(ref = ERRORS))),
                @ApiResponse(
                        responseCode = "404",
                        description = "No such form (form.notFound).",
                        content = @Content(mediaType = "application/json", schema = @Schema(ref = ERRORS)))
            })
    public @interface InspectDefinition {}
}
