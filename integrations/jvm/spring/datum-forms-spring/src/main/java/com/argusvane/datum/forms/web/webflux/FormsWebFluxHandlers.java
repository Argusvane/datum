package com.argusvane.datum.forms.web.webflux;

import com.argusvane.datum.forms.spring.openapi.FormsOperations;
import com.argusvane.datum.forms.web.FormsApi;
import com.argusvane.datum.forms.web.FormsReply;
import com.argusvane.datum.springweb.webflux.WebFluxRequestViews;
import com.argusvane.datum.web.Preconditions;
import java.security.Principal;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Locale;
import java.util.Map;
import java.util.function.Function;
import org.springframework.http.HttpHeaders;
import org.springframework.http.HttpStatusCode;
import org.springframework.http.MediaType;
import org.springframework.http.ResponseCookie;
import org.springframework.http.server.reactive.ServerHttpResponse;
import org.springframework.util.LinkedMultiValueMap;
import org.springframework.util.MultiValueMap;
import org.springframework.web.reactive.function.server.ServerRequest;
import org.springframework.web.reactive.function.server.ServerResponse;
import org.springframework.web.server.ServerWebExchange;
import reactor.core.publisher.Mono;
import reactor.core.scheduler.Scheduler;
import reactor.core.scheduler.Schedulers;

/**
 * The WebFlux handlers of the forms read endpoints: the same {@link FormsApi} calls the MVC controllers make,
 * run on the elastic scheduler because they block (a public copy runs the kernel, a data source may take its
 * timeout). Failures travel as Datum exceptions in the Mono; {@code DatumWebFluxExceptionHandler} answers them
 * for the paths the route registry holds.
 */
@FormsOperations.Group
public final class FormsWebFluxHandlers {

    private final FormsApi api;
    private final Scheduler scheduler;

    /** On Reactor's elastic scheduler, the default for blocking work. */
    public FormsWebFluxHandlers(FormsApi api) {
        this(api, Schedulers.boundedElastic());
    }

    /**
     * @param scheduler where the blocking calls run: the application's {@code Scheduler} bean when it defines one, else the elastic scheduler
     */
    public FormsWebFluxHandlers(FormsApi api, Scheduler scheduler) {
        this.api = api;
        this.scheduler = scheduler;
    }

    @FormsOperations.GetFormDefinition
    public Mono<ServerResponse> definition(ServerRequest request) {
        // The principal and the locale reach the application's DefinitionCustomizers.
        Locale locale = locale(request);
        return call(
                request,
                principal -> api.definition(
                        request.pathVariable("key"),
                        param(request, "public"),
                        param(request, "sha256"),
                        Preconditions.of(request.headers()::header),
                        principal,
                        locale));
    }

    @FormsOperations.GetFormTranslations
    public Mono<ServerResponse> translations(ServerRequest request) {
        return call(
                request,
                principal ->
                        api.translations(request.pathVariable("key"), Preconditions.of(request.headers()::header)));
    }

    @FormsOperations.GetDataSourceItems
    public Mono<ServerResponse> dataSource(ServerRequest request) {
        Locale locale = locale(request);
        // Every query parameter goes on (FormsApi reads its own two); of a repeated one, the last value.
        Map<String, String> parameters = new LinkedHashMap<>();
        request.queryParams().forEach((name, values) -> parameters.put(name, values.get(values.size() - 1)));
        return call(request, principal -> api.dataSource(request.pathVariable("id"), parameters, locale, principal));
    }

    /**
     * The request's locale (WebFlux's {@code LocaleContextResolver}). With no {@code Accept-Language} WebFlux's default
     * resolver answers null where MVC's falls back to the servlet request's locale, the JVM default on a servlet
     * container; the same fallback here, so a customizer or a data source that branches on the locale serves one copy
     * for the same request on both stacks.
     */
    private static Locale locale(ServerRequest request) {
        Locale resolved = request.exchange().getLocaleContext().getLocale();
        return resolved != null ? resolved : Locale.getDefault();
    }

    private Mono<ServerResponse> call(ServerRequest request, Function<Principal, FormsReply> work) {
        return WebFluxRequestViews.principal(request)
                .flatMap(principal -> Mono.fromCallable(() -> work.apply(principal.orElse(null)))
                        .subscribeOn(scheduler))
                .flatMap(FormsWebFluxHandlers::response);
    }

    /**
     * A query parameter as MVC's {@code @RequestParam String} reads it: repeated values are joined with a comma,
     * so {@code ?public=false&public=true} is one bad value on both stacks, not a silent first-wins here.
     */
    private static String param(ServerRequest request, String name) {
        List<String> values = request.queryParams().get(name);
        return values == null || values.isEmpty() ? null : String.join(",", values);
    }

    private static Mono<ServerResponse> response(FormsReply reply) {
        HttpHeaders headers = new HttpHeaders();
        reply.headers().forEach(headers::add);
        if (reply.body() != null) {
            headers.setContentType(MediaType.parseMediaType(FormsApi.contentType()));
            headers.setContentLength(reply.body().length);
        }
        return Mono.just(new JudgedResponse(HttpStatusCode.valueOf(reply.status()), headers, reply.body()));
    }

    /**
     * A reply written as it stands. The responses {@link ServerResponse}'s builders make judge their {@code ETag} against
     * the request's {@code If-None-Match} themselves, by a looser reading than {@code EntityTags}, and would answer 304
     * where {@link FormsApi} found no tag.
     */
    private record JudgedResponse(HttpStatusCode statusCode, HttpHeaders headers, byte[] body)
            implements ServerResponse {

        @Override
        public MultiValueMap<String, ResponseCookie> cookies() {
            return new LinkedMultiValueMap<>();
        }

        @Override
        public Mono<Void> writeTo(ServerWebExchange exchange, Context context) {
            ServerHttpResponse response = exchange.getResponse();
            response.setStatusCode(statusCode);
            response.getHeaders().putAll(headers);
            return body == null
                    ? response.setComplete()
                    : response.writeWith(
                            Mono.fromSupplier(() -> response.bufferFactory().wrap(body)));
        }
    }
}
