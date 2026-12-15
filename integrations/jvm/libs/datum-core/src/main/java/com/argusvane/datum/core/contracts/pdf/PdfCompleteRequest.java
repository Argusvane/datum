package com.argusvane.datum.core.contracts.pdf;

import com.fasterxml.jackson.annotation.JsonAnyGetter;
import com.fasterxml.jackson.annotation.JsonAnySetter;
import com.fasterxml.jackson.annotation.JsonInclude;
import java.util.LinkedHashMap;
import java.util.Map;
import tools.jackson.databind.JsonNode;

/**
 * complete op: second call, with the signature value.
 *
 * <p>Members the Java side does not name are kept in {@code extra} and written back, so a newer
 * program's additions round-trip (the TypeScript type is open).
 */
@JsonInclude(JsonInclude.Include.NON_NULL)
public record PdfCompleteRequest(
        String abi,
        PdfBytes pdf,
        PdfSignatureCompletion signing,
        @JsonAnySetter @JsonAnyGetter Map<String, JsonNode> extra)
        implements PdfRequest {

    public PdfCompleteRequest {
        extra = extra == null ? new LinkedHashMap<>() : new LinkedHashMap<>(extra);
    }
}
