package com.argusvane.datum.pdf.web.mvc;

import com.argusvane.datum.pdf.api.PdfApi;
import com.argusvane.datum.pdf.spring.openapi.PdfOperations;
import com.argusvane.datum.springweb.mvc.DatumController;
import com.argusvane.datum.springweb.mvc.MvcBodies;
import com.argusvane.datum.submissions.spi.SubmissionRequest;
import jakarta.servlet.http.HttpServletRequest;
import org.springframework.http.ResponseEntity;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RestController;

/**
 * {@code POST {api}/pdf/sign} on Spring MVC. Registered by the PDF auto-configuration only when
 * {@code datum.web.api.endpoints.sign} is on, so an application that turns it off may map that path itself.
 * The body is read raw (415, the address limit, then the cap counted on the stream) and handed to the shared {@link PdfApi}; exceptions go through the Datum
 * advice because of {@link DatumController}.
 */
@RestController
@DatumController
@PdfOperations.Group
@RequestMapping("#{@datumPdfRoutes.api()}")
public class SignMvcController {

    private final PdfApi api;

    public SignMvcController(PdfApi api) {
        this.api = api;
    }

    @PostMapping("pdf/sign")
    @PdfOperations.SignPdf
    public ResponseEntity<byte[]> sign(HttpServletRequest request) {
        SubmissionRequest view = PdfMvcSupport.view(request);
        // 415, then the address limit, before a byte of the body is read: a body that never parses is counted too.
        api.admitJson(view);
        byte[] body = MvcBodies.readJsonBytes(request, api.maxBodyBytes());
        return PdfMvcSupport.entity(api.sign(body, view));
    }
}
