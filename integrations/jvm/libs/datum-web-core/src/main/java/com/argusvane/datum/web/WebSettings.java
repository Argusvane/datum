package com.argusvane.datum.web;

import com.argusvane.datum.core.DatumConfigurationException;
import java.time.Duration;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.Objects;
import java.util.regex.Pattern;

/**
 * The root {@code datum.*} settings, {@code datum.enabled} and {@code datum.web.*}, as one framework-free value
 * with its defaults and normalisation. Spring's {@code DatumProperties} and a Quarkus config mapping would also map onto it, so a path is normalised
 * and an endpoint's default switch decided in one place.
 *
 * @param enabled  {@code datum.enabled}: with false no Datum capability applies
 * @param api      {@code datum.web.api.*}
 * @param assets   {@code datum.web.assets.*}
 * @param csrf     {@code datum.web.csrf.*}: the names the page glue reads (the token itself is the framework's)
 * @param throttle {@code datum.web.throttle.*}: read by the submissions module, which does the throttling
 * @param openapi  {@code datum.web.openapi.*}
 */
public record WebSettings(boolean enabled, Api api, Assets assets, Csrf csrf, Throttle throttle, OpenApi openapi) {

    public WebSettings {
        api = api == null ? Api.defaults() : api;
        assets = assets == null ? Assets.defaults() : assets;
        csrf = csrf == null ? Csrf.defaults() : csrf;
        throttle = throttle == null ? Throttle.defaults() : throttle;
        openapi = openapi == null ? OpenApi.defaults() : openapi;
    }

    /** What an application that set nothing runs with. */
    public static WebSettings defaults() {
        return new WebSettings(
                true, Api.defaults(), Assets.defaults(), Csrf.defaults(), Throttle.defaults(), OpenApi.defaults());
    }

    /**
     * {@code datum.web.api.*}.
     *
     * @param path           where the JSON endpoints live: one leading slash, no trailing slash ({@code /api})
     * @param maxBodyBytes   the largest request body a JSON endpoint reads, counted on the raw stream before parsing
     * @param problemDetails answer errors as RFC 9457 problem details with the same codes
     * @param endpoints      per-endpoint switches ({@code submissions}, {@code validate}, {@code definition}, ...); a name that is not set is off
     * @param busyRetryAfter the {@code Retry-After} a {@code server.busy} 503 carries (whole seconds, 1 s to 1 h; null: 5 s)
     * @param correlationHeader the request header that names a request in the log entry of a 500 (null: {@code X-Request-ID})
     */
    public record Api(
            String path,
            long maxBodyBytes,
            boolean problemDetails,
            Map<String, Boolean> endpoints,
            Duration busyRetryAfter,
            String correlationHeader) {

        /** {@code /api}. */
        public static final String DEFAULT_PATH = "/api";

        /**
         * The property prefix of the per-endpoint switches ({@code datum.web.api.endpoints.submissions}). A binding's
         * {@code @ConditionalOnBooleanProperty} names a switch as this prefix plus the endpoint name, so the property
         * path is written once, here, and no binding class carries a dotted string.
         */
        public static final String SWITCH_PREFIX = "datum.web.api.endpoints.";

        /** One mebibyte. */
        public static final long DEFAULT_MAX_BODY_BYTES = 1_048_576L;

        /** The {@code Retry-After} of a busy answer: five seconds, as the slot wait is a couple of seconds. */
        public static final Duration DEFAULT_BUSY_RETRY_AFTER = Duration.ofSeconds(5);

        /** The header a proxy or a gateway commonly names a request in. */
        public static final String DEFAULT_CORRELATION_HEADER = "X-Request-ID";

        /** A header name (RFC 9110 token). */
        private static final Pattern HEADER_NAME = Pattern.compile("[!#$%&'*+.^_`|~0-9A-Za-z-]+");

        /** The longest {@code Retry-After} a busy answer may carry. */
        public static final Duration MAX_BUSY_RETRY_AFTER = Duration.ofHours(1);

        /** @throws IllegalArgumentException for a body cap below one byte (the start fails, naming the property) */
        public Api {
            if (maxBodyBytes < 1) {
                throw new DatumConfigurationException(
                        "datum.web.api.max-body-size",
                        "datum.web.api.max-body-size is " + maxBodyBytes + "B; it must be at least 1B.");
            }
            path = normalise(path, DEFAULT_PATH);
            endpoints = endpoints == null
                    ? Map.of()
                    : java.util.Collections.unmodifiableMap(new LinkedHashMap<>(endpoints));
            busyRetryAfter = busyRetryAfter == null ? DEFAULT_BUSY_RETRY_AFTER : busyRetryAfter;
            if (busyRetryAfter.toNanosPart() != 0
                    || busyRetryAfter.compareTo(Duration.ofSeconds(1)) < 0
                    || busyRetryAfter.compareTo(MAX_BUSY_RETRY_AFTER) > 0) {
                // A header of whole seconds: a fraction or a value outside 1 s to 1 h is a typo, not something to round
                // quietly.
                throw new DatumConfigurationException(
                        "datum.web.api.busy-retry-after",
                        "datum.web.api.busy-retry-after is " + busyRetryAfter
                                + "; it must be whole seconds from 1 s to 1 h.");
            }
            correlationHeader = correlationHeader == null ? DEFAULT_CORRELATION_HEADER : correlationHeader;
            if (!HEADER_NAME.matcher(correlationHeader).matches()) {
                throw new DatumConfigurationException(
                        "datum.web.api.correlation-header",
                        "datum.web.api.correlation-header is \"" + correlationHeader
                                + "\"; it must be an HTTP header name.");
            }
        }

        public static Api defaults() {
            return new Api(
                    DEFAULT_PATH,
                    DEFAULT_MAX_BODY_BYTES,
                    false,
                    Map.of(),
                    DEFAULT_BUSY_RETRY_AFTER,
                    DEFAULT_CORRELATION_HEADER);
        }

        /**
         * Whether an endpoint is on: only when the application switched it on. Every endpoint is off by default
         * (framework-first: a starter on the classpath registers no route until it is told to).
         */
        public boolean endpointEnabled(String name) {
            return Boolean.TRUE.equals(endpoints.get(name));
        }

        /** A builder that starts from these settings: what is not set on it is kept. */
        public Builder toBuilder() {
            return new Builder();
        }

        /** Makes a changed copy: a setter per component, named as it is. {@link #build()} checks the copy as any new value. */
        public final class Builder {

            private String path = Api.this.path;
            private long maxBodyBytes = Api.this.maxBodyBytes;
            private boolean problemDetails = Api.this.problemDetails;
            private Map<String, Boolean> endpoints = Api.this.endpoints;
            private Duration busyRetryAfter = Api.this.busyRetryAfter;
            private String correlationHeader = Api.this.correlationHeader;

            private Builder() {}

            public Builder path(String value) {
                this.path = value;
                return this;
            }

            public Builder maxBodyBytes(long value) {
                this.maxBodyBytes = value;
                return this;
            }

            public Builder problemDetails(boolean value) {
                this.problemDetails = value;
                return this;
            }

            public Builder endpoints(Map<String, Boolean> value) {
                this.endpoints = value;
                return this;
            }

            public Builder busyRetryAfter(Duration value) {
                this.busyRetryAfter = value;
                return this;
            }

            public Builder correlationHeader(String value) {
                this.correlationHeader = value;
                return this;
            }

            public Api build() {
                return new Api(path, maxBodyBytes, problemDetails, endpoints, busyRetryAfter, correlationHeader);
            }
        }
    }

    /**
     * {@code datum.web.assets.*}.
     *
     * @param enabled      serve the bundles from the classpath under the versioned path (off by default: the asset routes are endpoints)
     * @param path         where the assets are served, one leading slash, no trailing slash ({@code /datum/assets})
     * @param cachePeriod  the max-age of the immutable asset answers
     * @param omitFeatures feature tokens whose files answer 404, added to what the build left out
     */
    public record Assets(boolean enabled, String path, Duration cachePeriod, List<String> omitFeatures) {

        public static final String DEFAULT_PATH = "/datum/assets";

        public static final Duration DEFAULT_CACHE_PERIOD = Duration.ofDays(365);

        /** @throws IllegalArgumentException for a negative cache period (the start fails, naming the property) */
        public Assets {
            path = normalise(path, DEFAULT_PATH);
            cachePeriod = cachePeriod == null ? DEFAULT_CACHE_PERIOD : cachePeriod;
            if (cachePeriod.isNegative()) {
                throw new DatumConfigurationException(
                        "datum.web.assets.cache-period",
                        "datum.web.assets.cache-period is " + cachePeriod + "; it must not be negative.");
            }
            omitFeatures = omitFeatures == null ? List.of() : List.copyOf(omitFeatures);
        }

        public static Assets defaults() {
            return new Assets(false, DEFAULT_PATH, DEFAULT_CACHE_PERIOD, List.of());
        }

        /** A builder that starts from these settings: what is not set on it is kept. */
        public Builder toBuilder() {
            return new Builder();
        }

        /** Makes a changed copy: a setter per component, named as it is. {@link #build()} checks the copy as any new value. */
        public final class Builder {

            private boolean enabled = Assets.this.enabled;
            private String path = Assets.this.path;
            private Duration cachePeriod = Assets.this.cachePeriod;
            private List<String> omitFeatures = Assets.this.omitFeatures;

            private Builder() {}

            public Builder enabled(boolean value) {
                this.enabled = value;
                return this;
            }

            public Builder path(String value) {
                this.path = value;
                return this;
            }

            public Builder cachePeriod(Duration value) {
                this.cachePeriod = value;
                return this;
            }

            public Builder omitFeatures(List<String> value) {
                this.omitFeatures = value;
                return this;
            }

            public Assets build() {
                return new Assets(enabled, path, cachePeriod, omitFeatures);
            }
        }
    }

    /** {@code datum.web.csrf.*}: the header, cookie and meta names the page glue reads. */
    public record Csrf(String headerName, String cookieName, String metaName) {

        public static final String DEFAULT_HEADER = "X-XSRF-TOKEN";
        public static final String DEFAULT_COOKIE = "XSRF-TOKEN";
        public static final String DEFAULT_META = "_csrf";

        public static Csrf defaults() {
            return new Csrf(DEFAULT_HEADER, DEFAULT_COOKIE, DEFAULT_META);
        }

        /** A builder that starts from these settings: what is not set on it is kept. */
        public Builder toBuilder() {
            return new Builder();
        }

        /** Makes a changed copy: a setter per component, named as it is. {@link #build()} checks the copy as any new value. */
        public final class Builder {

            private String headerName = Csrf.this.headerName;
            private String cookieName = Csrf.this.cookieName;
            private String metaName = Csrf.this.metaName;

            private Builder() {}

            public Builder headerName(String value) {
                this.headerName = value;
                return this;
            }

            public Builder cookieName(String value) {
                this.cookieName = value;
                return this;
            }

            public Builder metaName(String value) {
                this.metaName = value;
                return this;
            }

            public Csrf build() {
                return new Csrf(headerName, cookieName, metaName);
            }
        }
    }

    /**
     * {@code datum.web.throttle.*}, as configured: the submissions module checks it when it builds the throttle (a
     * limit below 1, a window that is not positive and an unknown {@code by} word each stop the start there).
     */
    public record Throttle(boolean enabled, int limit, Duration window, List<String> by) {

        public static final int DEFAULT_LIMIT = 60;
        public static final Duration DEFAULT_WINDOW = Duration.ofMinutes(1);
        public static final List<String> DEFAULT_BY = List.of("ip", "form");

        public Throttle {
            by = by == null ? List.of() : List.copyOf(by);
        }

        public static Throttle defaults() {
            return new Throttle(true, DEFAULT_LIMIT, DEFAULT_WINDOW, DEFAULT_BY);
        }

        /** A builder that starts from these settings: what is not set on it is kept. */
        public Builder toBuilder() {
            return new Builder();
        }

        /** Makes a changed copy: a setter per component, named as it is. {@link #build()} checks the copy as any new value. */
        public final class Builder {

            private boolean enabled = Throttle.this.enabled;
            private int limit = Throttle.this.limit;
            private Duration window = Throttle.this.window;
            private List<String> by = Throttle.this.by;

            private Builder() {}

            public Builder enabled(boolean value) {
                this.enabled = value;
                return this;
            }

            public Builder limit(int value) {
                this.limit = value;
                return this;
            }

            public Builder window(Duration value) {
                this.window = value;
                return this;
            }

            public Builder by(List<String> value) {
                this.by = value;
                return this;
            }

            public Throttle build() {
                return new Throttle(enabled, limit, window, by);
            }
        }
    }

    /** {@code datum.web.openapi.*}: whether Datum's OpenAPI groups exist, and the prefix of their names. */
    public record OpenApi(boolean enabled, String groupPrefix) {

        public static final String DEFAULT_GROUP_PREFIX = "datum-";

        public OpenApi {
            groupPrefix = Objects.requireNonNullElse(groupPrefix, DEFAULT_GROUP_PREFIX);
        }

        public static OpenApi defaults() {
            return new OpenApi(true, DEFAULT_GROUP_PREFIX);
        }

        /** A builder that starts from these settings: what is not set on it is kept. */
        public Builder toBuilder() {
            return new Builder();
        }

        /** Makes a changed copy: a setter per component, named as it is. {@link #build()} checks the copy as any new value. */
        public final class Builder {

            private boolean enabled = OpenApi.this.enabled;
            private String groupPrefix = OpenApi.this.groupPrefix;

            private Builder() {}

            public Builder enabled(boolean value) {
                this.enabled = value;
                return this;
            }

            public Builder groupPrefix(String value) {
                this.groupPrefix = value;
                return this;
            }

            public OpenApi build() {
                return new OpenApi(enabled, groupPrefix);
            }
        }
    }

    /** One leading slash, no trailing slash; blank falls back. */
    public static String normalise(String path, String fallback) {
        if (path == null || path.isBlank()) {
            return fallback;
        }
        String trimmed = path.strip();
        while (trimmed.length() > 1 && trimmed.endsWith("/")) {
            trimmed = trimmed.substring(0, trimmed.length() - 1);
        }
        return trimmed.startsWith("/") ? trimmed : "/" + trimmed;
    }

    /** A builder that starts from these settings: what is not set on it is kept. */
    public Builder toBuilder() {
        return new Builder();
    }

    /** Makes a changed copy: a setter per component, named as it is. {@link #build()} checks the copy as any new value. */
    public final class Builder {

        private boolean enabled = WebSettings.this.enabled;
        private Api api = WebSettings.this.api;
        private Assets assets = WebSettings.this.assets;
        private Csrf csrf = WebSettings.this.csrf;
        private Throttle throttle = WebSettings.this.throttle;
        private OpenApi openapi = WebSettings.this.openapi;

        private Builder() {}

        public Builder enabled(boolean value) {
            this.enabled = value;
            return this;
        }

        public Builder api(Api value) {
            this.api = value;
            return this;
        }

        public Builder assets(Assets value) {
            this.assets = value;
            return this;
        }

        public Builder csrf(Csrf value) {
            this.csrf = value;
            return this;
        }

        public Builder throttle(Throttle value) {
            this.throttle = value;
            return this;
        }

        public Builder openapi(OpenApi value) {
            this.openapi = value;
            return this;
        }

        public WebSettings build() {
            return new WebSettings(enabled, api, assets, csrf, throttle, openapi);
        }
    }
}
