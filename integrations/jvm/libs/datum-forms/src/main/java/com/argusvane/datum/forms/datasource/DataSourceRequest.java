package com.argusvane.datum.forms.datasource;

import java.security.Principal;
import java.util.Collections;
import java.util.LinkedHashMap;
import java.util.Map;
import org.jspecify.annotations.Nullable;

/**
 * What a {@link DataSourceProvider} is asked for: the source, the form it is read for, the locale, the query and who
 * asks. Datum interprets neither the form nor the query: a provider decides what to do with them.
 *
 * @param sourceId  the source's id
 * @param formKey   the form the options are for: what the page named ({@code ?form=}), or the form whose answers are checked
 *                  or printed; null when the route was not given one. On the route it is the caller's word
 * @param locale    the locale of the labels (fr-CA), or "" for the application's default
 * @param query     the route's other query parameters, read-only; empty when answers are checked or printed
 * @param principal the person the options are for, or null when anonymous. A provider whose list differs by person must
 *                  read it: the same list then answers the page and refuses an answer from someone else's
 */
public record DataSourceRequest(
        String sourceId,
        @Nullable String formKey,
        String locale,
        Map<String, String> query,
        @Nullable Principal principal) {

    public DataSourceRequest {
        locale = locale == null ? "" : locale;
        query = query == null ? Map.of() : Collections.unmodifiableMap(new LinkedHashMap<>(query));
    }

    /** A request with no query, as a check of answers or a print makes it. */
    public DataSourceRequest(String sourceId, @Nullable String formKey, String locale, @Nullable Principal principal) {
        this(sourceId, formKey, locale, Map.of(), principal);
    }
}
