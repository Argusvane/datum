package com.argusvane.datum.forms.web.mvc;

import com.argusvane.datum.forms.spring.openapi.FormsOperations;
import com.argusvane.datum.forms.web.FormsApi;
import com.argusvane.datum.springweb.mvc.DatumController;
import jakarta.servlet.http.HttpServletRequest;
import jakarta.servlet.http.HttpServletResponse;
import java.util.LinkedHashMap;
import java.util.Locale;
import java.util.Map;
import org.springframework.http.HttpEntity;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.PathVariable;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RestController;

/** {@code GET {api}/data-sources/{id}?locale=&form=&...} on Spring MVC; registered when {@code datum.web.api.endpoints.data-sources} is on. */
@RestController
@DatumController
@FormsOperations.Group
@RequestMapping("#{@datumFormsRoutes.api()}")
public class DataSourcesMvcController {

    private final FormsApi api;

    public DataSourcesMvcController(FormsApi api) {
        this.api = api;
    }

    @GetMapping(value = "/data-sources/{id}")
    @FormsOperations.GetDataSourceItems
    public HttpEntity<byte[]> items(
            @PathVariable String id, Locale locale, HttpServletRequest request, HttpServletResponse response) {
        // Every query parameter goes on (FormsApi reads its own two); of a repeated one, the last value.
        Map<String, String> parameters = new LinkedHashMap<>();
        request.getParameterMap().forEach((name, values) -> parameters.put(name, values[values.length - 1]));
        return FormsMvcSupport.write(api.dataSource(id, parameters, locale, request.getUserPrincipal()), response);
    }
}
