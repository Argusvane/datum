package com.argusvane.datum.timestamp.web.mvc;

import com.argusvane.datum.springweb.mvc.DatumController;
import com.argusvane.datum.timestamp.spring.openapi.TsaOperations;
import com.argusvane.datum.timestamp.store.TsaClient;
import com.argusvane.datum.timestamp.web.TsaEndpoint;
import com.argusvane.datum.timestamp.web.TsaHttpReply;
import com.argusvane.datum.timestamp.web.TsaRequest;
import jakarta.servlet.http.Cookie;
import jakarta.servlet.http.HttpServletRequest;
import java.io.IOException;
import java.io.UncheckedIOException;
import java.util.ArrayList;
import java.util.List;
import org.springframework.http.MediaType;
import org.springframework.http.ResponseEntity;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.RequestParam;
import org.springframework.web.bind.annotation.RestController;

/**
 * The timestamp server on Spring MVC: {@code POST {datum.tsa.path}} and the two certificate reads. The request
 * is read raw (a TimeStampReq is DER, not JSON) and every decision is {@link TsaEndpoint}'s, so this class only
 * moves bytes. The paths come from {@code TsaRoutes} through SpEL, so {@code datum.tsa.path} applies to both
 * stacks alike. Registered only when {@code datum.tsa.enabled=true}: switched off it has no mapping, and the
 * path is 404.
 */
@RestController
@DatumController
@TsaOperations.Group
public class TsaMvcController {

    private final TsaEndpoint endpoint;

    public TsaMvcController(TsaEndpoint endpoint) {
        this.endpoint = endpoint;
    }

    @PostMapping("#{@datumTsaRoutes.path()}")
    @TsaOperations.IssueTimestamp
    public ResponseEntity<byte[]> issue(HttpServletRequest request) {
        List<String> cookies = new ArrayList<>();
        if (request.getCookies() != null) {
            for (Cookie cookie : request.getCookies()) {
                cookies.add(cookie.getName());
            }
        }
        TsaEndpoint.Admission admission = endpoint.admit(new TsaRequest(
                request.getContentType(),
                request.getHeader("Authorization"),
                cookies,
                request.getRemoteAddr(),
                request.getContentLengthLong()));
        if (!admission.admitted()) {
            return entity(admission.refusal());
        }
        byte[] body;
        try {
            body = request.getInputStream().readNBytes((int) Math.min(Integer.MAX_VALUE - 8, endpoint.maxBody() + 1));
        } catch (IOException e) {
            throw new UncheckedIOException(e);
        }
        TsaClient client = admission.client();
        return entity(endpoint.issue(body, client));
    }

    @GetMapping("#{@datumTsaRoutes.certificatePath()}")
    @TsaOperations.GetTimestampCertificate
    public ResponseEntity<byte[]> certificate(@RequestParam(name = "format", required = false) String format) {
        return entity(endpoint.certificate(format));
    }

    @GetMapping("#{@datumTsaRoutes.certificatesPath()}")
    @TsaOperations.GetTimestampCertificates
    public ResponseEntity<byte[]> certificates() {
        return entity(endpoint.certificates());
    }

    private static ResponseEntity<byte[]> entity(TsaHttpReply reply) {
        ResponseEntity.BodyBuilder builder = ResponseEntity.status(reply.status());
        reply.headers().forEach(builder::header);
        return builder.contentType(MediaType.parseMediaType(reply.contentType()))
                .body(reply.body());
    }
}
