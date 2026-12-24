package com.argusvane.datum.pdf.web.mvc;

import com.argusvane.datum.pdf.api.PdfApi;
import com.argusvane.datum.pdf.spring.openapi.PdfOperations;
import com.argusvane.datum.springweb.mvc.DatumController;
import jakarta.servlet.http.HttpServletRequest;
import org.springframework.http.ResponseEntity;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RestController;

/**
 * {@code GET {api}/server/certificate} on Spring MVC: the server's PDF signing chain as PEM, leaf first, so a verifier
 * can trust what the server sealed. Public by design (a certificate is not a secret); registered only when
 * {@code datum.web.api.endpoints.certificate} is on.
 */
@RestController
@DatumController
@PdfOperations.Group
@RequestMapping("#{@datumPdfRoutes.api()}")
public class CertificateMvcController {

    private final PdfApi api;

    public CertificateMvcController(PdfApi api) {
        this.api = api;
    }

    @GetMapping("server/certificate")
    @PdfOperations.ServerCertificate
    public ResponseEntity<byte[]> certificate(HttpServletRequest request) {
        return PdfMvcSupport.entity(api.certificate(PdfMvcSupport.view(request)));
    }
}
