package com.argusvane.datum.submissions.service;

import com.argusvane.datum.core.DatumException;
import com.argusvane.datum.core.ProgramUnavailableException;
import com.argusvane.datum.forms.datasource.DataSourceOptions;
import com.argusvane.datum.forms.translation.StoredCatalog;
import com.argusvane.datum.forms.translation.TranslationCatalogStore;
import com.argusvane.datum.sandbox.protocol.RuleModule;
import com.argusvane.datum.sandbox.protocol.RunSettings;
import com.argusvane.datum.submissions.service.SubmissionReader.Read;
import com.argusvane.datum.submissions.spi.ChoiceOptionsProvider;
import com.argusvane.datum.submissions.spi.ContextBuilder;
import com.argusvane.datum.submissions.spi.HostContextProvider;
import com.argusvane.datum.submissions.spi.HostContextRequest;
import com.argusvane.datum.submissions.spi.HostOptionsCustomizer;
import com.argusvane.datum.submissions.spi.SandboxContextContributor;
import com.argusvane.datum.submissions.spi.SandboxRulesProvider;
import com.argusvane.datum.submissions.spi.SubmissionContext;
import com.argusvane.datum.submissions.spi.SubmissionMode;
import java.util.ArrayList;
import java.util.List;
import java.util.Map;
import org.jspecify.annotations.Nullable;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import tools.jackson.databind.JsonNode;
import tools.jackson.databind.node.JsonNodeFactory;
import tools.jackson.databind.node.ObjectNode;

/**
 * The sandbox run's context for one call, and its rule modules: the form's translations and kinds map, the host's
 * catalog, the answers and locale, the run settings after the {@link HostOptionsCustomizer}s, the server's copy of the
 * form with its journey and page, the data sources' option snapshot, the {@link SandboxRulesProvider}s' modules, the
 * {@link SandboxContextContributor}s, then what only the host may set (the host context, the choice options, the
 * delivered document) so no contributor can replace it. A hook that fails with an {@link Exception} ends the call
 * ({@link Stop}); one that throws a {@link DatumException} of its own reaches the caller as thrown.
 */
final class RunContextBuilder {

    /** The service's logger, which operators already filter on. */
    private static final Logger LOG = LoggerFactory.getLogger(SubmissionService.class);

    private static final JsonNodeFactory NODES = JsonNodeFactory.instance;

    /** A run's context and its rule modules. */
    record Built(ObjectNode context, List<RuleModule> rules) {}

    private final DataSourceOptions dataSources;
    // Null: the host keeps no translation catalog, so a run carries the definition's map alone.
    private final @Nullable TranslationCatalogStore catalogs;
    // Null: the kernel's own default (RunSettings carries it).
    private final @Nullable String unknownFields;
    private final @Nullable String logLevel;
    // Null or "refuse": the kernel's default, left out of the context; "reset" is sent.
    private final @Nullable String lockedAnswers;
    private final List<HostOptionsCustomizer> customizers;
    private final List<SandboxRulesProvider> rulesProviders;
    private final List<SandboxContextContributor> contributors;
    // Null: no provider, so no run carries a host context (the lenient reading).
    private final @Nullable HostContextProvider hostContext;
    // Null: no provider, so a run carries only the options a direct caller passes.
    private final @Nullable ChoiceOptionsProvider choiceOptionsProvider;

    RunContextBuilder(
            DataSourceOptions dataSources,
            @Nullable TranslationCatalogStore catalogs,
            @Nullable String unknownFields,
            @Nullable String logLevel,
            @Nullable String lockedAnswers,
            List<HostOptionsCustomizer> customizers,
            List<SandboxRulesProvider> rulesProviders,
            List<SandboxContextContributor> contributors,
            @Nullable HostContextProvider hostContext,
            @Nullable ChoiceOptionsProvider choiceOptionsProvider) {
        this.dataSources = dataSources;
        this.catalogs = catalogs;
        this.unknownFields = unknownFields;
        this.logLevel = logLevel;
        this.lockedAnswers = lockedAnswers;
        this.customizers = customizers;
        this.rulesProviders = rulesProviders;
        this.contributors = contributors;
        this.hostContext = hostContext;
        this.choiceOptionsProvider = choiceOptionsProvider;
    }

    /**
     * The run's context from the server's copy of the form, the option snapshot, the rule modules, the contributors, then
     * the delivered document (after them, so the canonical text and digest are of the document as received).
     *
     * @param journey the journey the answers were given through, or null
     * @param pageId the page a check judges, or null
     * @param document the delivered document, or null for a check (which has none)
     */
    Built build(
            Read read,
            ObjectNode definition,
            @Nullable ObjectNode journey,
            @Nullable String pageId,
            @Nullable ObjectNode document,
            SubmissionContext submission,
            SubmissionMode mode,
            @Nullable Map<String, ?> choiceOptions) {
        ObjectNode context = NODES.objectNode();
        JsonNode id = definition.get("id");
        context.put("formId", id == null || id.isNull() || id.isContainer() ? "" : id.asString());
        // The definition's translations ride in the run context: the kernel reads the context, not the
        // definition, so a pattern message or a validation message answers in the filler's language.
        JsonNode translations = definition.get("translations");
        if (translations != null && translations.isObject() && !translations.isEmpty()) {
            context.set("translations", translations.deepCopy());
        }
        // The engine type each plugin or design-system type is read as: without the map the kernel checks an answer to
        // such a field as nothing.
        JsonNode kinds = definition.get("kinds");
        if (kinds != null && kinds.isObject() && !kinds.isEmpty()) {
            context.set("kinds", kinds.deepCopy());
        }
        // The host's catalog rides beside the map, and the kernel reads it before the map
        // under the same locale tag, as the browser does, so a server-worded message matches one a catalog overrides.
        // Left out
        // when the host keeps none or the form's is empty.
        // A store that throws is no verdict, as a customizer or the repository that throws is none (a missing catalog
        // is not an
        // error: a null stored catalog or a null catalog is "no catalog", and the run goes on with the map alone).
        ObjectNode catalog = null;
        if (catalogs != null) {
            try {
                StoredCatalog stored = catalogs.read(read.formKey());
                catalog = stored == null ? null : stored.catalog();
            } catch (DatumException e) {
                throw e;
            } catch (Exception e) {
                LOG.error("The translation catalog store for {} threw: {}", read.formKey(), e.getMessage(), e);
                throw Stop.validatorUnavailable("The translation catalog store threw.", e);
            }
        }
        if (catalog != null && !catalog.isEmpty()) {
            context.set("catalog", catalog.deepCopy());
        }
        // A copy: a contributor that edits the context's values must not edit the delivered document.
        context.set("values", read.values().deepCopy());
        context.put("locale", read.locale());
        RunSettings settings = new RunSettings(unknownFields, logLevel);
        for (HostOptionsCustomizer customizer : customizers) {
            try {
                customizer.customize(read.formKey(), definition.deepCopy(), settings, submission);
            } catch (DatumException e) {
                throw e;
            } catch (Exception e) {
                LOG.error("A host options customizer for {} threw: {}", read.formKey(), e.getMessage(), e);
                throw Stop.validatorUnavailable("A host options customizer threw.", e);
            }
        }
        context.put("unknownFields", settings.unknownFieldsOrDefault());
        context.put("logLevel", settings.logLevelOrDefault());
        if ("reset".equals(lockedAnswers)) {
            context.put("lockedAnswers", "reset");
        }

        // The options of the data sources the definition names, which the kernel holds choice answers to, as the person
        // submitting may see them. A source set to not validate answers is marked answersFree on its choices rather
        // than left out of the snapshot; an answersFree the author wrote is removed. A source that cannot answer
        // refuses the request with server.unavailable, whichever of the provider's methods failed and whatever it
        // threw: the suite allows no other code on a submission's 503, and a provider's own 403 or 404 would tell a
        // filler about the source rather than the form.
        DataSourceOptions.ForValidation sources;
        try {
            sources = dataSources.forValidation(definition, submission.principal(), read.values(), read.locale());
        } catch (ProgramUnavailableException e) {
            throw Stop.unavailable(e);
        } catch (Exception e) {
            throw Stop.unavailable(new ProgramUnavailableException(
                    "A data source of the form could not be asked about the answers, so the submission "
                            + "was not checked: " + e.getMessage(),
                    e));
        }
        ObjectNode marked = sources.definition();
        JsonNode root = marked.get("root");
        context.set("form", root == null ? NODES.nullNode() : root.deepCopy());
        if (journey != null) {
            // The journey the answers were given through, from the marked definition: its pages may name free-answer
            // sources too.
            context.set(
                    "journey",
                    Journeys.journey(marked, journey.path("id").stringValue()).deepCopy());
            if (pageId != null) {
                // The page a check judges: the kernel answers with the components in scope for it.
                context.put("page", pageId);
            }
        }
        if (!sources.snapshot().isEmpty()) {
            context.set("optionSnapshot", sources.snapshot());
        }

        List<RuleModule> rules = new ArrayList<>();
        for (SandboxRulesProvider provider : rulesProviders) {
            List<RuleModule> provided;
            try {
                provided = provider.rules(read.formKey(), definition.deepCopy(), submission);
            } catch (DatumException e) {
                throw e;
            } catch (Exception e) {
                throw Stop.unavailable(new ProgramUnavailableException(
                        "A rule module of the form could not be read, so the submission was not checked.", e));
            }
            if (provided != null) {
                rules.addAll(provided);
            }
        }

        ContextBuilder builder = new ContextBuilder(read.formKey(), mode, definition.deepCopy(), context, rules);
        for (SandboxContextContributor contributor : contributors) {
            try {
                contributor.contribute(builder, submission);
            } catch (DatumException e) {
                throw e;
            } catch (Exception e) {
                LOG.error("A sandbox context contributor for {} threw: {}", read.formKey(), e.getMessage(), e);
                throw Stop.validatorUnavailable("A sandbox context contributor threw.", e);
            }
        }

        // The host context is the provider's alone: worked out by the server from the request,
        // set after every contributor so none can replace it, and never read from the document or the body, which a
        // client
        // writes. With no provider, or one that supplies none, the key is left out and the kernel judges a rule reading
        // host. leniently. A provider that fails is the host's fault, so the call is refused rather than
        // judged more leniently than the application meant.
        ObjectNode host;
        try {
            host = HostContexts.ask(
                    hostContext,
                    new HostContextRequest(read.formKey(), SubmissionService.versionOf(definition), mode, submission));
        } catch (HostContexts.Failed e) {
            LOG.error("{}", e.getMessage(), e.getCause());
            // The host's own fault: 503 server.unavailable, like a rule module or a data source that could not answer.
            throw Stop.unavailable(new ProgramUnavailableException("The host context provider failed.", e));
        }
        if (host != null) {
            context.set("hostContext", host);
        } else {
            context.remove("hostContext");
        }
        // The options the caller drew for its choices, by component id: the caller's own argument, else the
        // ChoiceOptionsProvider's answer for the request (for every mode, the dry run behind a PDF included, so a PDF
        // is never made for answers the dry run would refuse). Set after every contributor as the host context is and
        // never read from the document or the body. Options the run cannot take, or a provider that fails, are the
        // host's fault, refused as a host context the run cannot take is.
        ObjectNode drawn;
        try {
            drawn = HostContexts.choiceOptions(
                    choiceOptions,
                    choiceOptionsProvider,
                    new HostContextRequest(read.formKey(), SubmissionService.versionOf(definition), mode, submission));
        } catch (HostContexts.Failed e) {
            LOG.error("{}", e.getMessage(), e.getCause());
            throw Stop.unavailable(new ProgramUnavailableException("The choice options for the call failed.", e));
        }
        if (drawn != null) {
            context.set("choiceOptions", drawn);
        } else {
            context.remove("choiceOptions");
        }
        if (document != null) {
            context.set("document", document.deepCopy());
        } else {
            context.remove("document");
        }
        if (read.logLevel() != null) {
            // A dry run's own level, over the form's.
            context.put("logLevel", read.logLevel());
        }
        if (mode == SubmissionMode.VALIDATE) {
            context.put("reportFold", true);
        }
        return new Built(context, List.copyOf(rules));
    }
}
