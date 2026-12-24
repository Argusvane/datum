package com.argusvane.datum.pdf.web.mvc;

import com.argusvane.datum.pdf.api.PdfApi;
import com.argusvane.datum.pdf.spring.openapi.PdfOperations;
import com.argusvane.datum.springweb.mvc.DatumController;
import com.argusvane.datum.submissions.spi.SubmissionRequest;
import jakarta.servlet.http.HttpServletRequest;
import org.springframework.http.ResponseEntity;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RestController;

/**
 * {@code POST {api}/pdf/verify} on Spring MVC. Registered by the PDF auto-configuration only when
 * {@code datum.web.api.endpoints.verify} is on, so an application that turns it off may map that path itself.
 * The body is read raw (415 for a non-PDF type, the address limit, then the cap counted on the stream) and handed to the shared {@link PdfApi}; exceptions go through the Datum
 * advice because of {@link DatumController}.
 */
@RestController
@DatumController
@PdfOperations.Group
@RequestMapping("#{@datumPdfRoutes.api()}")
public class VerifyMvcController {

    private final PdfApi api;

    public VerifyMvcController(PdfApi api) {
        this.api = api;
    }

    @PostMapping("pdf/verify")
    @PdfOperations.VerifyPdf
    public ResponseEntity<byte[]> verify(HttpServletRequest request) {
        SubmissionRequest view = PdfMvcSupport.view(request);
        // 415, then the address limit, before a byte of the file is read.
        api.admitPdf(view);
        byte[] body;
        try {
            body = com.argusvane.datum.web.json.JsonBodies.read(
                    request.getInputStream(), request.getContentLengthLong(), api.maxPdfBytes());
        } catch (java.io.IOException e) {
            throw new java.io.UncheckedIOException("The request body could not be read.", e);
        } catch (com.argusvane.datum.core.RequestTooLargeException e) {
            throw api.fileTooLarge();
        }
        return PdfMvcSupport.entity(api.verify(body, view));
    }
}
