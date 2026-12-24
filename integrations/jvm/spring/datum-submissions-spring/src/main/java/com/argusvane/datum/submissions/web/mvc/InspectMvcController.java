package com.argusvane.datum.submissions.web.mvc;

import com.argusvane.datum.springweb.mvc.DatumController;
import com.argusvane.datum.springweb.mvc.MvcBodies;
import com.argusvane.datum.submissions.spring.openapi.SubmissionsOperations;
import com.argusvane.datum.submissions.web.SubmissionsApi;
import jakarta.servlet.http.HttpServletRequest;
import org.springframework.http.ResponseEntity;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RestController;

/**
 * {@code POST {api}/inspect} on Spring MVC. Registered by the submissions auto-configuration only when
 * {@code datum.web.api.endpoints.inspect} is on, so an application that turns it off may map that path itself.
 * The body is read raw (415, then the cap counted on the stream) and handed to the shared
 * {@link SubmissionsApi}; exceptions go through the Datum advice because of {@link DatumController}.
 */
@RestController
@DatumController
@SubmissionsOperations.Group
@RequestMapping("#{@datumSubmissionsRoutes.api()}")
public class InspectMvcController {

    private final SubmissionsApi api;

    public InspectMvcController(SubmissionsApi api) {
        this.api = api;
    }

    @PostMapping("inspect")
    @SubmissionsOperations.InspectDefinition
    public ResponseEntity<byte[]> inspect(HttpServletRequest request) {
        byte[] body = MvcBodies.readJsonBytes(request, api.maxBodyBytes());
        return SubmissionsMvcSupport.entity(api.inspect(body, SubmissionsMvcSupport.view(request)));
    }
}
