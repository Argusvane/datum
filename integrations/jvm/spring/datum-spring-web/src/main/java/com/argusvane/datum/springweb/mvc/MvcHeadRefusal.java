package com.argusvane.datum.springweb.mvc;

import com.argusvane.datum.web.error.MethodNotAllowedException;
import jakarta.servlet.http.HttpServletRequest;
import jakarta.servlet.http.HttpServletResponse;
import java.util.List;
import java.util.function.Supplier;
import org.springframework.core.annotation.AnnotatedElementUtils;
import org.springframework.http.HttpMethod;
import org.springframework.web.method.HandlerMethod;
import org.springframework.web.servlet.HandlerInterceptor;
import org.springframework.web.servlet.config.annotation.InterceptorRegistry;
import org.springframework.web.servlet.config.annotation.WebMvcConfigurer;
import org.springframework.web.servlet.mvc.method.annotation.RequestMappingHandlerMapping;

/**
 * Answers {@code HEAD} on a {@link DatumController}'s route with 405, where Spring MVC would run its {@code GET}: a
 * Datum route answers the methods the wire names and no other, on every host. The asset routes, which do answer
 * {@code HEAD}, are no controller's, and the application's own controllers are left alone, one it maps to {@code HEAD}
 * on a Datum path included.
 */
public final class MvcHeadRefusal implements WebMvcConfigurer, HandlerInterceptor {

    private final Supplier<RequestMappingHandlerMapping> mappings;

    /** @param mappings the application's controller mappings, asked for the {@code Allow} header of a refusal */
    public MvcHeadRefusal(Supplier<RequestMappingHandlerMapping> mappings) {
        this.mappings = mappings;
    }

    @Override
    public void addInterceptors(InterceptorRegistry registry) {
        registry.addInterceptor(this);
    }

    @Override
    public boolean preHandle(HttpServletRequest request, HttpServletResponse response, Object handler) {
        if (HttpMethod.HEAD.matches(request.getMethod())
                && handler instanceof HandlerMethod method
                && AnnotatedElementUtils.hasAnnotation(method.getBeanType(), DatumController.class)) {
            throw MethodNotAllowedException.allowing(served(request));
        }
        return true;
    }

    /** The methods mapped on the request's path. */
    private List<String> served(HttpServletRequest request) {
        return mappings.get().getHandlerMethods().keySet().stream()
                .filter(mapping -> mapping.getPathPatternsCondition() != null
                        && mapping.getPathPatternsCondition().getMatchingCondition(request) != null)
                .flatMap(mapping -> mapping.getMethodsCondition().getMethods().stream())
                .map(Enum::name)
                .distinct()
                .sorted()
                .toList();
    }
}
