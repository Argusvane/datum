package com.argusvane.datum.submissions.web.mvc;

import com.argusvane.datum.springweb.mvc.DatumController;
import com.argusvane.datum.springweb.mvc.MvcBodies;
import com.argusvane.datum.submissions.spi.SubmissionMode;
import com.argusvane.datum.submissions.spi.SubmissionRequest;
import com.argusvane.datum.submissions.spring.openapi.SubmissionsOperations;
import com.argusvane.datum.submissions.web.SubmissionsApi;
import jakarta.servlet.http.HttpServletRequest;
import org.springframework.http.ResponseEntity;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RestController;

/**
 * {@code POST {api}/submissions/test} on Spring MVC. Registered by the submissions auto-configuration only when
 * {@code datum.web.api.endpoints.test} is on, so an application that turns it off may map that path itself.
 * The body is read raw (415, the address limit, then the cap counted on the stream) and handed to the shared
 * {@link SubmissionsApi}; exceptions go through the Datum advice because of {@link DatumController}.
 */
@RestController
@DatumController
@SubmissionsOperations.Group
@RequestMapping("#{@datumSubmissionsRoutes.api()}")
public class TestMvcController {

    private final SubmissionsApi api;

    public TestMvcController(SubmissionsApi api) {
        this.api = api;
    }

    @PostMapping("submissions/test")
    @SubmissionsOperations.TestSubmission
    public ResponseEntity<byte[]> test(HttpServletRequest request) {
        SubmissionRequest view = SubmissionsMvcSupport.view(request);
        // 415, then the address limit, before a byte of the body is read: a body that never parses is counted too.
        api.admit(SubmissionMode.TEST, view);
        byte[] body = MvcBodies.readJsonBytes(request, api.maxBodyBytes());
        return SubmissionsMvcSupport.entity(api.test(body, view));
    }
}
