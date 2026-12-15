package com.argusvane.datum.ui.spring;

import com.argusvane.datum.forms.DefinitionService;
import com.argusvane.datum.forms.FormDefinitionRepository;
import com.argusvane.datum.forms.spring.DatumFormsAutoConfiguration;
import com.argusvane.datum.forms.spring.DatumFormsWebAutoConfiguration;
import com.argusvane.datum.forms.translation.TranslationCatalogStore;
import com.argusvane.datum.forms.web.AuthorCopy;
import com.argusvane.datum.springweb.autoconfigure.DatumWebAutoConfiguration;
import com.argusvane.datum.springweb.support.DatumProperties;
import com.argusvane.datum.springweb.webflux.DatumRouteRegistry;
import com.argusvane.datum.ui.UiSettings;
import com.argusvane.datum.ui.builder.BuilderApi;
import com.argusvane.datum.ui.builder.BuilderRoutes;
import com.argusvane.datum.ui.builder.BuilderService;
import com.argusvane.datum.web.WebSettings;
import com.argusvane.datum.web.assets.DatumAssets;
import org.springframework.beans.factory.ObjectProvider;
import org.springframework.boot.autoconfigure.AutoConfiguration;
import org.springframework.boot.autoconfigure.condition.ConditionalOnBean;
import org.springframework.boot.autoconfigure.condition.ConditionalOnBooleanProperty;
import org.springframework.boot.autoconfigure.condition.ConditionalOnMissingBean;
import org.springframework.boot.autoconfigure.condition.ConditionalOnProperty;
import org.springframework.boot.autoconfigure.condition.ConditionalOnWebApplication;
import org.springframework.boot.context.properties.EnableConfigurationProperties;
import org.springframework.context.annotation.Bean;
import org.springframework.context.annotation.Import;

/**
 * The builder's write endpoints ({@code POST /forms}, {@code PUT /forms/{key}}, {@code PUT /forms/{key}/translations}),
 * and the author's copy on the forms module's definition route ({@code ?public=false}, through {@link AuthorCopy}),
 * on whichever web stack the application runs, only with {@code datum.builder.enabled=true}. Off, nothing is mapped: the paths answer as the application leaves them (404, or 405 beside the
 * forms module's reads).
 *
 * <p>Both stacks ({@link BuilderWebConfiguration}) call the one {@link BuilderApi}. The MVC controller is a {@code @DatumController}; the WebFlux
 * router registers its paths with {@link DatumRouteRegistry} and is ordered before the forms module's router,
 * whose fallback answers 405 for every method but GET on the translations path. The WebFlux answers to a wrong
 * method are {@link DatumBuilderMethodsAutoConfiguration}'s.
 *
 * <p>Who may write is the application's security (framework-first): datum-spring-web's
 * {@code DatumRequestMatchers.builderWrites()} (and {@code builderReads()} for the author's copy) name these routes in
 * the application's chain, and its start-up check WARNs when the builder is on and no security filter chain exists.
 * The library's {@code BuilderStartupChecks} (registered by {@link DatumUiAutoConfiguration}) says the builder is on.
 */
@AutoConfiguration(
        after = {
            DatumWebAutoConfiguration.class,
            DatumFormsAutoConfiguration.class,
            DatumFormsWebAutoConfiguration.class,
            DatumUiAutoConfiguration.class,
            DatumBuilderServiceAutoConfiguration.class
        })
@ConditionalOnProperty(prefix = "datum", name = "enabled", matchIfMissing = true)
@ConditionalOnBooleanProperty(name = "datum.builder.enabled")
@ConditionalOnWebApplication
@ConditionalOnBean({DefinitionService.class, DatumAssets.class})
@EnableConfigurationProperties(DatumBuilderProperties.class)
@Import(BuilderWebConfiguration.class)
public final class DatumBuilderAutoConfiguration {

    /**
     * The builder's paths, from the {@link WebSettings} bean as the forms routes and {@link DatumBuilderMethodsAutoConfiguration}'s
     * method rules take them: an application's own settings bean with another API path moves the writes, the MVC
     * mapping ({@code #{@datumBuilderRoutes.api()}}) and the WebFlux router with it, instead of leaving them on
     * {@code datum.web.api.path} while the {@code Allow}/405 rules moved. The properties' own settings without the bean.
     */
    @Bean(name = BuilderRoutes.BEAN_NAME)
    BuilderRoutes datumBuilderRoutes(ObjectProvider<WebSettings> settings, ObjectProvider<DatumProperties> properties) {
        return new BuilderRoutes(
                settings.getIfAvailable(() -> properties.getObject().toSettings()));
    }

    /**
     * The builder's read: with the builder on, the forms module's definition route serves the author's copy
     * ({@code public=false}, server-secret rules included) to whoever the application's chain admits through
     * {@code builderReads()}. Without this bean that request is a 404.
     */
    @Bean
    AuthorCopy datumAuthorCopy() {
        return AuthorCopy.SERVED;
    }

    /**
     * The HTTP side of the builder's writes (If-Match, ETag, the 413, the statuses) over the {@link BuilderService} bean
     * ({@link DatumBuilderServiceAutoConfiguration}), so the routes and an application's own callers share one
     * service and one set of per-form save locks. There is no hidden second copy: a
     * context that lists auto-configurations by hand lists {@code DatumBuilderServiceAutoConfiguration} too, or the start
     * stops at once on the missing bean instead of serving routes whose service nobody else can inject.
     */
    @Bean
    @ConditionalOnMissingBean
    BuilderApi datumBuilderApi(
            BuilderService writes,
            FormDefinitionRepository repository,
            TranslationCatalogStore translations,
            DatumAssets assets,
            UiSettings settings) {
        return new BuilderApi(writes, repository, translations, settings.maxDefinitionBytes(), assets.apiBase());
    }
}
