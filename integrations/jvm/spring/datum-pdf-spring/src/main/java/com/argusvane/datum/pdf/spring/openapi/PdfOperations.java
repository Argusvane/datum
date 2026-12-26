package com.argusvane.datum.pdf.spring.openapi;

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
 * The OpenAPI description of each datum-pdf endpoint, one annotation per operation. The Spring MVC controller method and
 * the WebFlux handler method of an endpoint carry the same one, so both stacks publish the same document; springdoc
 * reads it through the meta-annotation. Response headers are not written here: the library's endpoint catalog adds them.
 */
public final class PdfOperations {

    private static final String ERRORS = "#/components/schemas/ErrorsBody";

    private PdfOperations() {}

    /** The group the endpoints are listed under: on the controllers and on the WebFlux handlers. */
    @Target(ElementType.TYPE)
    @Retention(RetentionPolicy.RUNTIME)
    @Tag(name = "datum-pdf", description = "PDF: render, fill, sign and verify.")
    public @interface Group {}

    @Target(ElementType.METHOD)
    @Retention(RetentionPolicy.RUNTIME)
    @Operation(
            operationId = "renderPdf",
            summary = "The form's PDF of posted answers",
            description =
                    "Body {document, layoutId?, locale?, options?}: the answers are judged first (the receiver's dry run, nothing kept) and the PDF prints the sanitized values. Any other member is 400 bad_document. When the seal preset covers the layout, a throwaway test certificate seals it unless datum.pdf.seal.posted-answers is on. Headers: Content-Disposition (the file's name), X-Page-Count, X-Datum-Layout, X-Datum-Pdf-Theme (the PDF theme the route's binding suggests), X-Signed-By, X-Signature-Field, X-Timestamped, X-Datum-Seal-Note (what the seal lacks: timestamp.testSeal, timestamp.off, timestamp.notSetUp, timestamp.unavailable or timestamp.unusable for a signed PDF with no timestamp, seal.missing for an unsigned one whose layout asks for a signature).",
            requestBody =
                    @RequestBody(
                            required = true,
                            content = @Content(mediaType = "application/json", schema = @Schema(type = "object"))),
            responses = {
                @ApiResponse(
                        responseCode = "200",
                        description = "The PDF (application/pdf).",
                        content =
                                @Content(
                                        mediaType = "application/pdf",
                                        schema = @Schema(type = "string", format = "binary"))),
                @ApiResponse(
                        responseCode = "400",
                        description =
                                "Malformed request (bad_document; bad_request for a Content-Length that is no number).",
                        content = @Content(mediaType = "application/json", schema = @Schema(ref = ERRORS))),
                @ApiResponse(
                        responseCode = "403",
                        description =
                                "Refused by the application's security (access.denied when it installs DatumSecurityResponses).",
                        content = @Content(mediaType = "application/json", schema = @Schema(ref = ERRORS))),
                @ApiResponse(
                        responseCode = "404",
                        description = "No such form or layout (form.notFound, layout.notFound).",
                        content = @Content(mediaType = "application/json", schema = @Schema(ref = ERRORS))),
                @ApiResponse(
                        responseCode = "409",
                        description = "The answers are for another version of the form (form.outdated).",
                        content = @Content(mediaType = "application/json", schema = @Schema(ref = ERRORS))),
                @ApiResponse(
                        responseCode = "422",
                        description =
                                "The server does not accept the answers (errors), or the PDF program refuses the form or the answers (template, render_limit, unknown_component, conformance, attachment_budget).",
                        content = @Content(mediaType = "application/json", schema = @Schema(ref = ERRORS))),
                @ApiResponse(
                        responseCode = "429",
                        description = "Too many requests (flood).",
                        content = @Content(mediaType = "application/json", schema = @Schema(ref = ERRORS))),
                @ApiResponse(
                        responseCode = "503",
                        description =
                                "PDF cannot be made now (server.unavailable, server.busy with Retry-After; signing.not_set_up for a passkey-signed document this server cannot check; a run that gave no answer is wasm.execution_error, outcome_too_large or, for a form nested too deep, definition.tooDeep, none with Retry-After).",
                        content = @Content(mediaType = "application/json", schema = @Schema(ref = ERRORS))),
                @ApiResponse(
                        responseCode = "413",
                        description = "Body too large (bad_document).",
                        content = @Content(mediaType = "application/json", schema = @Schema(ref = ERRORS))),
                @ApiResponse(
                        responseCode = "415",
                        description = "Not JSON.",
                        content = @Content(mediaType = "application/json", schema = @Schema(ref = ERRORS)))
            })
    public @interface RenderPdf {}

    @Target(ElementType.METHOD)
    @Retention(RetentionPolicy.RUNTIME)
    @Operation(
            operationId = "fillPdf",
            summary = "Posted answers written into a template layout's PDF",
            description =
                    "Body {document, layoutId, locale?, options?}: the layout must be a template layout. Any other member is 400 bad_document. A template layout that cannot be used is 422 template, never a print of another layout. Sealed as POST /pdf seals, with the same headers.",
            requestBody =
                    @RequestBody(
                            required = true,
                            content = @Content(mediaType = "application/json", schema = @Schema(type = "object"))),
            responses = {
                @ApiResponse(
                        responseCode = "200",
                        description = "The filled PDF (application/pdf).",
                        content =
                                @Content(
                                        mediaType = "application/pdf",
                                        schema = @Schema(type = "string", format = "binary"))),
                @ApiResponse(
                        responseCode = "400",
                        description =
                                "Malformed request (bad_document, layout.notTemplate; bad_request for a Content-Length that is no number).",
                        content = @Content(mediaType = "application/json", schema = @Schema(ref = ERRORS))),
                @ApiResponse(
                        responseCode = "403",
                        description =
                                "Refused by the application's security (access.denied when it installs DatumSecurityResponses).",
                        content = @Content(mediaType = "application/json", schema = @Schema(ref = ERRORS))),
                @ApiResponse(
                        responseCode = "404",
                        description = "No such form or layout (form.notFound, layout.notFound).",
                        content = @Content(mediaType = "application/json", schema = @Schema(ref = ERRORS))),
                @ApiResponse(
                        responseCode = "409",
                        description = "The answers are for another version of the form (form.outdated).",
                        content = @Content(mediaType = "application/json", schema = @Schema(ref = ERRORS))),
                @ApiResponse(
                        responseCode = "422",
                        description =
                                "The server does not accept the answers (errors), or the PDF program refuses the form or the answers (template, render_limit, unknown_component, conformance, attachment_budget).",
                        content = @Content(mediaType = "application/json", schema = @Schema(ref = ERRORS))),
                @ApiResponse(
                        responseCode = "429",
                        description = "Too many requests (flood).",
                        content = @Content(mediaType = "application/json", schema = @Schema(ref = ERRORS))),
                @ApiResponse(
                        responseCode = "503",
                        description =
                                "PDF cannot be made now (server.unavailable, server.busy with Retry-After; signing.not_set_up for a passkey-signed document this server cannot check; a run that gave no answer is wasm.execution_error, outcome_too_large or, for a form nested too deep, definition.tooDeep, none with Retry-After).",
                        content = @Content(mediaType = "application/json", schema = @Schema(ref = ERRORS))),
                @ApiResponse(
                        responseCode = "413",
                        description = "Body too large (bad_document).",
                        content = @Content(mediaType = "application/json", schema = @Schema(ref = ERRORS))),
                @ApiResponse(
                        responseCode = "415",
                        description = "Not JSON.",
                        content = @Content(mediaType = "application/json", schema = @Schema(ref = ERRORS)))
            })
    public @interface FillPdf {}

    @Target(ElementType.METHOD)
    @Retention(RetentionPolicy.RUNTIME)
    @Operation(
            operationId = "signPdf",
            summary = "The form's PDF of posted answers, always sealed",
            description =
                    "As POST /pdf, but always sealed with the server's key, with the same headers. 503 server.unavailable when the server has none.",
            requestBody =
                    @RequestBody(
                            required = true,
                            content = @Content(mediaType = "application/json", schema = @Schema(type = "object"))),
            responses = {
                @ApiResponse(
                        responseCode = "200",
                        description = "The sealed PDF (application/pdf).",
                        content =
                                @Content(
                                        mediaType = "application/pdf",
                                        schema = @Schema(type = "string", format = "binary"))),
                @ApiResponse(
                        responseCode = "400",
                        description =
                                "Malformed request (bad_document; bad_request for a Content-Length that is no number).",
                        content = @Content(mediaType = "application/json", schema = @Schema(ref = ERRORS))),
                @ApiResponse(
                        responseCode = "403",
                        description =
                                "Refused by the application's security (access.denied when it installs DatumSecurityResponses).",
                        content = @Content(mediaType = "application/json", schema = @Schema(ref = ERRORS))),
                @ApiResponse(
                        responseCode = "404",
                        description = "No such form or layout (form.notFound, layout.notFound).",
                        content = @Content(mediaType = "application/json", schema = @Schema(ref = ERRORS))),
                @ApiResponse(
                        responseCode = "409",
                        description = "The answers are for another version of the form (form.outdated).",
                        content = @Content(mediaType = "application/json", schema = @Schema(ref = ERRORS))),
                @ApiResponse(
                        responseCode = "422",
                        description =
                                "The server does not accept the answers (errors), or the PDF program refuses the form or the answers (template, render_limit, unknown_component, conformance, attachment_budget).",
                        content = @Content(mediaType = "application/json", schema = @Schema(ref = ERRORS))),
                @ApiResponse(
                        responseCode = "429",
                        description = "Too many requests (flood).",
                        content = @Content(mediaType = "application/json", schema = @Schema(ref = ERRORS))),
                @ApiResponse(
                        responseCode = "503",
                        description =
                                "No signing key, or PDF cannot be made now (server.unavailable, server.busy with Retry-After; signing.not_set_up for a passkey-signed document this server cannot check; a run that gave no answer is wasm.execution_error, outcome_too_large or, for a form nested too deep, definition.tooDeep, none with Retry-After).",
                        content = @Content(mediaType = "application/json", schema = @Schema(ref = ERRORS))),
                @ApiResponse(
                        responseCode = "413",
                        description = "Body too large (bad_document).",
                        content = @Content(mediaType = "application/json", schema = @Schema(ref = ERRORS))),
                @ApiResponse(
                        responseCode = "415",
                        description = "Not JSON.",
                        content = @Content(mediaType = "application/json", schema = @Schema(ref = ERRORS)))
            })
    public @interface SignPdf {}

    @Target(ElementType.METHOD)
    @Retention(RetentionPolicy.RUNTIME)
    @Operation(
            operationId = "verifyPdf",
            summary = "Check the signatures of a posted PDF",
            description =
                    "Body: the PDF itself (application/pdf), up to datum.runtime.verify-max-bytes. Answers the verification report. Who may verify is the application's security (DatumRequestMatchers.pdfVerify()), or switch the route off.",
            requestBody =
                    @RequestBody(
                            required = true,
                            content =
                                    @Content(
                                            mediaType = "application/pdf",
                                            schema = @Schema(type = "string", format = "binary"))),
            responses = {
                @ApiResponse(
                        responseCode = "200",
                        description = "The report {sha256, bytes, signatures, ..., trustPolicy}.",
                        content =
                                @Content(
                                        mediaType = "application/json",
                                        schema = @Schema(ref = "#/components/schemas/PdfVerifyReport"))),
                @ApiResponse(
                        responseCode = "400",
                        description = "Not a PDF (pdf.notAPdf, pdf.unreadable).",
                        content = @Content(mediaType = "application/json", schema = @Schema(ref = ERRORS))),
                @ApiResponse(
                        responseCode = "413",
                        description = "Larger than the cap (bad_document).",
                        content = @Content(mediaType = "application/json", schema = @Schema(ref = ERRORS))),
                @ApiResponse(
                        responseCode = "415",
                        description = "Not application/pdf.",
                        content = @Content(mediaType = "application/json", schema = @Schema(ref = ERRORS))),
                @ApiResponse(
                        responseCode = "429",
                        description = "Too many requests (flood).",
                        content = @Content(mediaType = "application/json", schema = @Schema(ref = ERRORS))),
                @ApiResponse(
                        responseCode = "503",
                        description =
                                "PDF cannot be checked now (server.unavailable, server.busy with Retry-After; a run that gave no answer is wasm.execution_error or outcome_too_large, with none).",
                        content = @Content(mediaType = "application/json", schema = @Schema(ref = ERRORS)))
            })
    public @interface VerifyPdf {}

    @Target(ElementType.METHOD)
    @Retention(RetentionPolicy.RUNTIME)
    @Operation(
            operationId = "serverCertificate",
            summary = "The server's PDF signing certificate chain",
            description =
                    "PEM, leaf first, as server-certificate.pem (Content-Disposition). 404 certificate.notFound when the server has no signing key.",
            responses = {
                @ApiResponse(
                        responseCode = "200",
                        description = "The chain (application/x-pem-file).",
                        content = @Content(mediaType = "application/x-pem-file", schema = @Schema(type = "string"))),
                @ApiResponse(
                        responseCode = "404",
                        description = "The server has no signing key (certificate.notFound).",
                        content = @Content(mediaType = "application/json", schema = @Schema(ref = ERRORS)))
            })
    public @interface ServerCertificate {}
}
