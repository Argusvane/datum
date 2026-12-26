package com.argusvane.datum.forms.web.mvc;

import com.argusvane.datum.forms.web.FormsApi;
import com.argusvane.datum.forms.web.FormsReply;
import jakarta.servlet.http.HttpServletResponse;
import org.springframework.http.HttpEntity;
import org.springframework.http.HttpHeaders;
import org.springframework.http.MediaType;

/** The servlet side of the shared handlers: the neutral reply out. */
final class FormsMvcSupport {

    private FormsMvcSupport() {}

    /**
     * The reply as Spring MVC writes it: the status on {@code response}, the rest as a plain {@link HttpEntity}. Of a
     * {@code ResponseEntity} Spring judges the {@code ETag} against the request's {@code If-None-Match} itself, by a
     * looser reading than {@code EntityTags}, and would answer 304 where {@link FormsApi} found no tag.
     */
    static HttpEntity<byte[]> write(FormsReply reply, HttpServletResponse response) {
        response.setStatus(reply.status());
        HttpHeaders headers = new HttpHeaders();
        reply.headers().forEach(headers::add);
        if (reply.body() != null) {
            headers.setContentType(MediaType.parseMediaType(FormsApi.contentType()));
        }
        return new HttpEntity<>(reply.body(), headers);
    }
}
