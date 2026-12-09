package com.argusvane.datum.submissions.spi;

import java.util.List;
import java.util.Map;
import java.util.Optional;

/**
 * Supplies the options the application drew for its choices (select, radio, checkboxes) for one sandbox run, as the
 * run context's {@code choiceOptions}: by component id, each a list of {@code {value, label?}}. A choice it names is
 * held to exactly those values, over whatever the definition says about its options. It is what a host that serves only
 * the routes uses: they never read options from the request body, because the browser would then choose which answers
 * count. The application works them out from what it knows of the request, as a {@link HostContextProvider} does (the
 * signed-in principal, a header its own gateway set, the form). One per application (the Spring binding takes a single
 * bean); with none, a run carries no options but those a direct caller passes.
 *
 * <p>Asked only when the call gave no {@code choiceOptions} of its own: a direct caller's argument to
 * {@code SubmissionService.submit}, {@code validate} or {@code test} wins, and the provider is then not asked. Asked once
 * per run of a delivery ({@code POST /submissions}), a journey's page or whole-journey check
 * ({@code /submissions/validate}) and a dry run ({@code /submissions/test}), after the host context; never for the dry
 * run behind a PDF ({@link SubmissionMode#PDF}), which takes no options, nor for a delivery answered before any run (a
 * retry the idempotency store knows) or refused before it.
 *
 * <p>Empty is "no options": a choice the definition gives no options and no source then takes any answer of its shape.
 * A map, even an empty one, is sent. The value is JSON data held to the host context's bounds, every entry a list; a
 * provider that throws, answers null, or answers a value outside those bounds is the host's own fault: the request is
 * refused with 503 {@code server.unavailable}, no run happens, and the cause is logged at ERROR (never the values), as
 * for a {@link HostContextProvider} (a {@code DatumException} it throws answers as itself).
 */
@FunctionalInterface
public interface ChoiceOptionsProvider {

    /**
     * The options drawn for one run's choices.
     *
     * @param request the form and the request facts the run is for, as a {@link HostContextProvider} is told them
     * @return the options by component id, or empty for none
     */
    Optional<? extends Map<String, ? extends List<?>>> choiceOptions(HostContextRequest request);

    /** No options for any run. */
    ChoiceOptionsProvider NONE = request -> Optional.empty();
}
