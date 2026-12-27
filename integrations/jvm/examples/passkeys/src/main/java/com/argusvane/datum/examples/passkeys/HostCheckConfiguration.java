package com.argusvane.datum.examples.passkeys;

import com.argusvane.datum.springweb.mvc.DatumRequestMatchers;
import com.argusvane.datum.springweb.mvc.DatumSecurityRecipes;
import com.argusvane.datum.springweb.mvc.DatumSecurityResponses;
import com.argusvane.datum.webauthn.PasskeyRecord;
import com.argusvane.datum.webauthn.store.PasskeyRepository;
import java.security.Principal;
import java.time.Instant;
import org.springframework.context.annotation.Bean;
import org.springframework.context.annotation.Configuration;
import org.springframework.context.annotation.Profile;
import org.springframework.core.annotation.Order;
import org.springframework.http.HttpStatus;
import org.springframework.http.ResponseEntity;
import org.springframework.security.config.Customizer;
import org.springframework.security.config.annotation.web.builders.HttpSecurity;
import org.springframework.security.web.SecurityFilterChain;
import org.springframework.security.web.csrf.CsrfFilter;
import org.springframework.security.web.servlet.util.matcher.PathPatternRequestMatcher;
import org.springframework.security.web.util.matcher.OrRequestMatcher;
import org.springframework.web.bind.annotation.PathVariable;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.RestController;

/**
 * TEST WIRING for an external {@code datum-host-check} run (packages/conformance-suite, host conformance). It is active
 * only under the Spring profile {@code host-check}, with {@code application-host-check.yml}, and must never be enabled
 * where real submissions are taken.
 *
 * <p>Two routes are open to anyone who is signed in, and to nobody else: the dry run, which {@link SecurityConfiguration}
 * refuses everyone, and {@code POST /host-check/revoke/{id}}, which revokes the caller's own passkey and keeps it. Datum has
 * no such route: revoking a passkey its owner keeps is the application's own, over {@link PasskeyRepository}.
 */
@Configuration(proxyBeanMethods = false)
@Profile("host-check")
class HostCheckConfiguration {

    /** Asked before the example's own chain, which has no order. */
    @Bean
    @Order(1)
    SecurityFilterChain hostCheckRoutes(HttpSecurity http, DatumRequestMatchers datum, DatumSecurityResponses responses)
            throws Exception {
        DatumSecurityRecipes recipes = responses.recipes();
        return http.securityMatcher(new OrRequestMatcher(
                        datum.dryRun(), PathPatternRequestMatcher.withDefaults().matcher("/host-check/**")))
                .authorizeHttpRequests(requests -> requests.anyRequest().authenticated())
                .csrf(recipes.csrfForGlue())
                .addFilterAfter(recipes.csrfCookieFilter(), CsrfFilter.class)
                .httpBasic(Customizer.withDefaults())
                .exceptionHandling(recipes.exceptionHandling(datum.all(), "Basic realm=\"Petition\""))
                .build();
    }

    /** The {@code --revoke-path} of the kit's PKY-23. */
    @RestController
    @Profile("host-check")
    static class RevokeRoute {

        private final PasskeyRepository passkeys;

        RevokeRoute(PasskeyRepository passkeys) {
            this.passkeys = passkeys;
        }

        @PostMapping("/host-check/revoke/{id}")
        ResponseEntity<Void> revoke(@PathVariable String id, Principal person) {
            boolean revoked = passkeys.find(id)
                    .filter(passkey -> passkey.owner().equals(person.getName()))
                    .map(PasskeyRecord::id)
                    .map(own -> passkeys.revoke(own, person.getName(), Instant.now()))
                    .orElse(false);
            return ResponseEntity.status(revoked ? HttpStatus.NO_CONTENT : HttpStatus.NOT_FOUND)
                    .build();
        }
    }
}
