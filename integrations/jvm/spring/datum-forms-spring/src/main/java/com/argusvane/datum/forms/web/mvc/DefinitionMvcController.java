package com.argusvane.datum.forms.web.mvc;

import com.argusvane.datum.forms.spring.openapi.FormsOperations;
import com.argusvane.datum.forms.web.FormsApi;
import com.argusvane.datum.springweb.mvc.DatumController;
import com.argusvane.datum.web.Preconditions;
import jakarta.servlet.http.HttpServletRequest;
import jakarta.servlet.http.HttpServletResponse;
import java.security.Principal;
import java.util.Collections;
import java.util.Locale;
import org.springframework.http.HttpEntity;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.PathVariable;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RequestParam;
import org.springframework.web.bind.annotation.RestController;

/**
 * {@code GET {api}/forms/{key}/definition} and {@code .../translations} on Spring MVC. Registered by
 * {@code DatumFormsWebAutoConfiguration} only when {@code datum.web.api.endpoints.definition} is on, so an
 * application that turns it off may map those paths itself. Exceptions go through the Datum advice because of
 * {@link DatumController}.
 */
@RestController
@DatumController
@FormsOperations.Group
@RequestMapping("#{@datumFormsRoutes.api()}")
public class DefinitionMvcController {

    private final FormsApi api;

    public DefinitionMvcController(FormsApi api) {
        this.api = api;
    }

    @GetMapping(value = "/forms/{key}/definition")
    @FormsOperations.GetFormDefinition
    public HttpEntity<byte[]> definition(
            @PathVariable String key,
            @RequestParam(name = "public", required = false) String publicParam,
            HttpServletRequest request,
            HttpServletResponse response,
            Principal principal,
            Locale locale) {
        // The principal and the locale (Spring's LocaleResolver) reach the application's DefinitionCustomizers.
        // sha256 is read here, not declared: the API document lists what the route takes, and it takes none.
        String sha256 = request.getParameter("sha256");
        return FormsMvcSupport.write(
                api.definition(key, publicParam, sha256, conditions(request), principal, locale), response);
    }

    @GetMapping(value = "/forms/{key}/translations")
    @FormsOperations.GetFormTranslations
    public HttpEntity<byte[]> translations(
            @PathVariable String key, HttpServletRequest request, HttpServletResponse response) {
        return FormsMvcSupport.write(api.translations(key, conditions(request)), response);
    }

    private static Preconditions conditions(HttpServletRequest request) {
        return Preconditions.of(name -> Collections.list(request.getHeaders(name)));
    }
}
