package com.argusvane.datum.core.contracts.submission;

import com.fasterxml.jackson.annotation.JsonAnyGetter;
import com.fasterxml.jackson.annotation.JsonAnySetter;
import com.fasterxml.jackson.annotation.JsonInclude;
import java.util.LinkedHashMap;
import java.util.Map;
import tools.jackson.databind.JsonNode;

/**
 * How a submission is signed (SubmissionSigningFormat): scope, placement, digest, canonicalization.
 *
 * <p>Members the Java side does not name are kept in {@code extra} and written back, so a newer
 * program's additions round-trip (the TypeScript type is open).
 */
@JsonInclude(JsonInclude.Include.NON_NULL)
public record SigningFormat(
        String scope,
        String placement,
        String digest,
        String canonicalization,
        @JsonAnySetter @JsonAnyGetter Map<String, JsonNode> extra) {

    public SigningFormat {
        extra = extra == null ? new LinkedHashMap<>() : new LinkedHashMap<>(extra);
    }
}
