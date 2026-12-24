package com.argusvane.datum.ui.builder.mvc;

import com.argusvane.datum.forms.web.FormsApi;
import com.argusvane.datum.forms.web.FormsReply;
import com.argusvane.datum.springweb.mvc.DatumController;
import com.argusvane.datum.springweb.mvc.MvcBodies;
import com.argusvane.datum.ui.builder.Admission;
import com.argusvane.datum.ui.builder.BuilderApi;
import com.argusvane.datum.ui.builder.LocaleChanges;
import com.argusvane.datum.ui.spring.openapi.BuilderOperations;
import jakarta.servlet.http.HttpServletRequest;
import java.util.Collections;
import org.springframework.http.MediaType;
import org.springframework.http.ResponseEntity;
import org.springframework.web.bind.annotation.PathVariable;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.PutMapping;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RestController;

/**
 * The builder's write endpoints on Spring MVC. It only moves bytes: {@link BuilderApi} admits the request (404),
 * the body is read with the definition cap on the raw stream ({@link MvcBodies}: 415, 413), and {@link BuilderApi}
 * decides the rest. Who may write is the application's security in front of these routes (framework-first: {@code DatumRequestMatchers.builderWrites()}). Registered only with
 * {@code datum.builder.enabled=true}; exceptions go through the Datum advice because of {@link DatumController}. No
 * {@code consumes}: a wrong Content-Type must not be answered before the existence check.
 */
@RestController
@DatumController
@BuilderOperations.Group
@RequestMapping("#{@datumBuilderRoutes.api()}")
public class BuilderMvcController {

    private final BuilderApi api;

    public BuilderMvcController(BuilderApi api) {
        this.api = api;
    }

    @PostMapping("/forms")
    @BuilderOperations.CreateForm
    public ResponseEntity<byte[]> create(HttpServletRequest request) {
        Admission admission = api.admitCreate();
        byte[] body = MvcBodies.readJsonBytes(request, api.maxDefinitionBytes());
        return entity(api.create(admission, body, header(request, LocaleChanges.HEADER), request.getUserPrincipal()));
    }

    @PutMapping("/forms/{key}")
    @BuilderOperations.SaveForm
    public ResponseEntity<byte[]> update(@PathVariable String key, HttpServletRequest request) {
        Admission admission = api.admitUpdate(key);
        byte[] body = MvcBodies.readJsonBytes(request, api.maxDefinitionBytes());
        return entity(api.update(
                admission,
                body,
                header(request, "If-Match"),
                header(request, LocaleChanges.HEADER),
                request.getUserPrincipal()));
    }

    @PutMapping("/forms/{key}/translations")
    @BuilderOperations.SaveFormTranslations
    public ResponseEntity<byte[]> translations(@PathVariable String key, HttpServletRequest request) {
        Admission admission = api.admitTranslations(key);
        byte[] body = MvcBodies.readJsonBytes(request, api.maxDefinitionBytes());
        return entity(api.translations(admission, body, header(request, "If-Match"), request.getUserPrincipal()));
    }

    /**
     * A header from all its lines ({@link BuilderApi#header}): read here rather than through {@code @RequestHeader}
     * so the joining is the one the WebFlux handlers use, not the conversion service's. The operations declare
     * the headers for the OpenAPI document themselves.
     */
    private static String header(HttpServletRequest request, String name) {
        return BuilderApi.header(Collections.list(request.getHeaders(name)));
    }

    private static ResponseEntity<byte[]> entity(FormsReply reply) {
        ResponseEntity.BodyBuilder builder = ResponseEntity.status(reply.status());
        reply.headers().forEach(builder::header);
        return builder.contentType(MediaType.parseMediaType(FormsApi.contentType()))
                .body(reply.body());
    }
}
