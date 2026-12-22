package com.argusvane.datum.submissions.service;

import com.argusvane.datum.core.CountedAddress;
import com.argusvane.datum.core.DatumEventPublisher;
import com.argusvane.datum.core.DatumException;
import com.argusvane.datum.core.DefinitionTooDeepException;
import com.argusvane.datum.core.ProgramUnavailableException;
import com.argusvane.datum.core.canonical.CanonicalJson;
import com.argusvane.datum.core.observation.DatumObservation;
import com.argusvane.datum.core.observation.DatumObservationNames;
import com.argusvane.datum.core.observation.DatumObservations;
import com.argusvane.datum.forms.CurrentDefinition;
import com.argusvane.datum.forms.DefinitionService;
import com.argusvane.datum.forms.FormNotFoundException;
import com.argusvane.datum.forms.datasource.DataSourceOptions;
import com.argusvane.datum.forms.translation.TranslationCatalogStore;
import com.argusvane.datum.sandbox.protocol.DefinitionDepth;
import com.argusvane.datum.sandbox.protocol.JsonSize;
import com.argusvane.datum.sandbox.protocol.ProgramLimits;
import com.argusvane.datum.sandbox.protocol.RuleModule;
import com.argusvane.datum.sandbox.protocol.RunSettings;
import com.argusvane.datum.sandbox.protocol.Sandbox;
import com.argusvane.datum.sandbox.protocol.SandboxException;
import com.argusvane.datum.sandbox.protocol.SandboxResult;
import com.argusvane.datum.sandbox.protocol.StrictJson;
import com.argusvane.datum.submissions.events.JourneyCheckedEvent;
import com.argusvane.datum.submissions.events.SubmissionRejectedEvent;
import com.argusvane.datum.submissions.events.SubmissionThrottledEvent;
import com.argusvane.datum.submissions.events.SubmissionValidatedEvent;
import com.argusvane.datum.submissions.service.OutcomeDescriber.Described;
import com.argusvane.datum.submissions.service.OutcomeDescriber.Judgement;
import com.argusvane.datum.submissions.service.RunContextBuilder.Built;
import com.argusvane.datum.submissions.service.SubmissionOutcome.Accepted;
import com.argusvane.datum.submissions.service.SubmissionOutcome.Checked;
import com.argusvane.datum.submissions.service.SubmissionOutcome.DryRun;
import com.argusvane.datum.submissions.service.SubmissionOutcome.Malformed;
import com.argusvane.datum.submissions.service.SubmissionOutcome.NotFound;
import com.argusvane.datum.submissions.service.SubmissionOutcome.Outdated;
import com.argusvane.datum.submissions.service.SubmissionOutcome.Refused;
import com.argusvane.datum.submissions.service.SubmissionOutcome.Rejected;
import com.argusvane.datum.submissions.service.SubmissionOutcome.Throttled;
import com.argusvane.datum.submissions.service.SubmissionOutcome.TooLarge;
import com.argusvane.datum.submissions.service.SubmissionOutcome.Unavailable;
import com.argusvane.datum.submissions.service.SubmissionReader.Read;
import com.argusvane.datum.submissions.spi.AcceptedSubmission;
import com.argusvane.datum.submissions.spi.CandidateSubmission;
import com.argusvane.datum.submissions.spi.ChoiceOptionsProvider;
import com.argusvane.datum.submissions.spi.HostContextProvider;
import com.argusvane.datum.submissions.spi.HostOptionsCustomizer;
import com.argusvane.datum.submissions.spi.IncomingSubmission;
import com.argusvane.datum.submissions.spi.PreCheckDecision;
import com.argusvane.datum.submissions.spi.SandboxContextContributor;
import com.argusvane.datum.submissions.spi.SandboxRulesProvider;
import com.argusvane.datum.submissions.spi.SignatureVerdict;
import com.argusvane.datum.submissions.spi.SubmissionContext;
import com.argusvane.datum.submissions.spi.SubmissionError;
import com.argusvane.datum.submissions.spi.SubmissionHandler;
import com.argusvane.datum.submissions.spi.SubmissionMode;
import com.argusvane.datum.submissions.spi.SubmissionPreCheck;
import com.argusvane.datum.submissions.spi.SubmissionReceipt;
import com.argusvane.datum.submissions.spi.SubmissionSignatureCheck;
import com.argusvane.datum.submissions.spi.SubmissionThrottle;
import com.argusvane.datum.submissions.spi.SubmissionValidator;
import com.argusvane.datum.submissions.spi.ThrottleDecision;
import com.argusvane.datum.submissions.spi.ThrottleKey;
import com.argusvane.datum.submissions.spi.ValidationScope;
import java.nio.charset.StandardCharsets;
import java.security.MessageDigest;
import java.util.ArrayDeque;
import java.util.ArrayList;
import java.util.Deque;
import java.util.List;
import java.util.Locale;
import java.util.Map;
import java.util.Objects;
import java.util.function.Supplier;
import org.jspecify.annotations.Nullable;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import tools.jackson.databind.JsonNode;
import tools.jackson.databind.node.JsonNodeFactory;
import tools.jackson.databind.node.ObjectNode;

/**
 * The submission pipeline with no transport in it: a delivery, a journey's check or a
 * dry run of one document, judged for any caller (the HTTP routes through {@code SubmissionReceiver}, a queue consumer, a
 * JDBC batch, a syncing device, a re-validation of stored records on the form's current version) and answered as a
 * {@link SubmissionOutcome}. Nothing here
 * names a status code, a header or a media type; the receiver maps the outcome to the wire (the endpoint
 * catalog).
 *
 * <p>The steps, in order, each refusal before anything costlier, the same for every caller:
 * <ol>
 *   <li>the size cap ({@link Builder#maxDocumentBytes}, the binding's {@code datum.web.api.max-body-size}): a document
 *       whose JSON text takes more ({@link JsonSize}, the fewest bytes any text of the tree can take) is {@link TooLarge}
 *       before anything else walks it. A route has refused the bytes past the same cap before, so a body it read never
 *       meets this; a caller with no bytes (a tree built or read elsewhere) is held to the cap here;</li>
 *   <li>the document's rules: what strict JSON refuses (an unpaired UTF-16 surrogate in a string or a key), the nesting
 *       ({@value #DOCUMENT_DEPTH}), a number outside the range of a double, an object, no check members on a delivery, a
 *       signed wrapper of exactly format, payload and signatures, the form it names (a key no form can have is not found,
 *       never echoed; a {@link FormRef} that names another form is malformed), the values object, a check's journey id,
 *       the locale ({@link Malformed}, {@link NotFound});</li>
 *   <li>the per-form throttle, kind by mode, under the context's throttle key ({@link Throttled}; the attempt is recorded
 *       once allowed; a context with no key, and the check behind a PDF, is not counted here). The address limit is not a
 *       step here: a route asks {@link #admitAddress} before it reads the body, so it has counted the request before any
 *       of these steps;</li>
 *   <li>the pre-check hooks, which see the {@link SubmissionContext} ({@link Refused});</li>
 *   <li>the definition, through datum-forms' {@link DefinitionService} (which snapshots each version the first time it is
 *       seen, so an accepted record's {@code definitionSha256} always resolves later): the form must exist
 *       ({@link NotFound}) and the document's {@code versionContext.form.version} must be the current definition's
 *       {@code version} ({@link Outdated});</li>
 *   <li>the journey the answers were given through ({@code journey.unknown} / {@code journey.required}: a delivery's
 *       {@link Rejected} at stage {@code journey}; a check answers them in its {@link Checked} verdict);</li>
 *   <li>the option snapshot of the form's data sources (a source that cannot answer is {@code server.unavailable},
 *       whatever it threw);</li>
 *   <li>the sandbox over the server's own definition, with the rule modules, the host options customizers, the
 *       contributors, the {@link HostContextProvider}'s {@code hostContext} (asked once, after the contributors, never read
 *       from the document; a provider that fails is {@code server.unavailable}), the {@code choiceOptions} (the
 *       caller's own, else the {@link ChoiceOptionsProvider}'s, held and refused alike) and the delivered document; a run that
 *       gives no verdict is {@link Unavailable} with its own code; an
 *       outcome without the canonical document, digest and index, or whose digest is not the host's, is
 *       {@code validator_unavailable}; a blocking error is a refusal at stage {@code sandbox};</li>
 *   <li>the signature check, when a {@link SubmissionSignatureCheck} exists (stage {@code signature});</li>
 *   <li>the validators, in order (stage {@code server}; a validator that throws is {@code validator_unavailable};
 *       warnings never block);</li>
 *   <li>for a delivery: the signature's {@code recordUse}, the {@link SubmissionHandler} (a handler that fails after the
 *       use was recorded has it released, {@code releaseUse}), the signature's {@code stored}
 *       with the receipt, then {@link SubmissionValidatedEvent} ({@link Accepted}).</li>
 * </ol>
 * A delivery refused at the journey, sandbox, signature or server stage publishes {@link SubmissionRejectedEvent}; a
 * throttled delivery or check {@link SubmissionThrottledEvent}; a check {@link JourneyCheckedEvent} with its verdict.
 * Every event carries the context's channel. A dry run publishes nothing (not even when throttled), calls no handler and
 * records no signature use; its run log is not relayed. A hook (contributor, customizer, rule provider, signature check,
 * validator) that fails with an {@link Exception} is {@link Unavailable}; one that throws a {@link DatumException} of its
 * own where the hook may refuse (customizer, contributor, rule provider, signature check), and every {@link Error}, reach
 * the caller as thrown, and nothing is handled. Through the host's default publisher ({@link DatumEventPublisher#guarded}) a listener that throws is logged and never changes the outcome; an application's own publisher is used as given, and
 * one that throws reaches the caller after the effect.
 *
 * <p>Who may submit is never asked here: on the routes it is the application's security in front of them,
 * for another caller the code that calls the service. A rule that depends on the form is a {@link SubmissionPreCheck}.
 *
 * <p>Every delivery is a new submission: nothing is remembered between calls, so the same document delivered twice (a
 * double click, a proxy's retry, a broker's redelivery) is judged twice and reaches the handler twice. A handler that
 * must store a document once keeps a unique key of its own.
 *
 * <p>This class holds the calls and their order (the observed {@code run}, then {@code judged}: read, throttle,
 * pre-check, the definition, then a delivery or a dry run, or a journey's check); the steps that stand alone are
 * package-private collaborators: {@code SubmissionReader} (the document's rules), {@code RunContextBuilder} (the
 * sandbox run's context and rule modules), {@code ServerStage} (the validators) and {@code OutcomeDescriber} (what
 * the run's outcome says, and the dry run's report). Any of them ends a call early by throwing {@code Stop}, caught
 * once in {@code judged}.
 */
public final class SubmissionService {

    private static final Logger LOG = LoggerFactory.getLogger(SubmissionService.class);

    /** The deepest document accepted (security suite REC-04): the sandbox's {@link DefinitionDepth#MAX_DOCUMENT_DEPTH}. */
    public static final int DOCUMENT_DEPTH = DefinitionDepth.MAX_DOCUMENT_DEPTH;

    /** The code of a verdict that could not be reached for a reason that is not the answers'. */
    public static final String VALIDATOR_UNAVAILABLE = "validator_unavailable";

    private static final JsonNodeFactory NODES = JsonNodeFactory.instance;

    private final Supplier<? extends Sandbox> sandbox;
    private final DefinitionService definitions;
    private final SubmissionHandler handler;
    private final SubmissionThrottle throttle;
    private final List<SubmissionPreCheck> preChecks;
    private final SubmissionSignatureCheck signatureCheck;
    private final DatumEventPublisher events;
    private final DatumObservations observations;
    private final long maxDocumentBytes;
    /** The document's rules, the first steps of every call. */
    private final SubmissionReader reader;
    /** The sandbox run's context and rule modules. */
    private final RunContextBuilder contexts;
    /** The application's validators over the judged values. */
    private final ServerStage serverStage;

    private SubmissionService(Builder b) {
        this.sandbox = Objects.requireNonNull(b.sandbox, "sandbox");
        this.definitions = Objects.requireNonNull(b.definitions, "definitions");
        DataSourceOptions dataSources = Objects.requireNonNull(b.dataSources, "dataSources");
        // The two words are checked here, at build, not first on a run: a service wired with a word the program does
        // not read would otherwise answer every submission with an error (RunSettings refuses it either way).
        RunSettings configured = new RunSettings(b.unknownFields, b.logLevel);
        if (b.lockedAnswers != null && !RunSettings.LOCKED_ANSWERS.contains(b.lockedAnswers)) {
            throw new IllegalArgumentException(
                    "lockedAnswers is '" + b.lockedAnswers + "'; expected one of " + RunSettings.LOCKED_ANSWERS);
        }
        this.handler = Objects.requireNonNull(b.handler, "handler");
        this.throttle = b.throttle;
        this.preChecks = List.copyOf(b.preChecks);
        this.signatureCheck = b.signatureCheck;
        // As given: the host's default publisher is the guarded one (a listener's failure is logged and never the
        // outcome); an application's own publisher owns its failures, and one that throws reaches the caller.
        this.events = Objects.requireNonNull(b.events, "events");
        this.observations = Objects.requireNonNull(b.observations, "observations");
        this.maxDocumentBytes = b.maxDocumentBytes;
        this.reader = new SubmissionReader(maxDocumentBytes);
        this.contexts = new RunContextBuilder(
                dataSources,
                b.catalogs,
                configured.getUnknownFields(),
                configured.getLogLevel(),
                b.lockedAnswers,
                List.copyOf(b.customizers),
                List.copyOf(b.rulesProviders),
                List.copyOf(b.contributors),
                b.hostContext,
                b.choiceOptionsProvider);
        this.serverStage = new ServerStage(List.copyOf(b.validators));
    }

    /** A builder; every collaborator but the optional hooks is required. */
    public static Builder builder() {
        return new Builder();
    }

    /** The size cap a document is held to, in bytes of its JSON text ({@link Builder#maxDocumentBytes}). */
    public long maxDocumentBytes() {
        return maxDocumentBytes;
    }

    /**
     * A delivery: judged, handed to the {@link SubmissionHandler} once, events published.
     *
     * @param form the form ({@link FormRef#fromDocument()} for the one the document names)
     * @param document the delivered document: the envelope, or a signed wrapper of it
     * @param context who sent it and through what
     * @return {@link Accepted}, {@link Rejected}, or a refusal before the verdict
     */
    public SubmissionOutcome submit(FormRef form, JsonNode document, SubmissionContext context) {
        return submit(form, document, context, null);
    }

    /**
     * A delivery, as {@link #submit(FormRef, JsonNode, SubmissionContext)}, with the options the caller drew for its
     * choices: the run's {@code choiceOptions}, by component id, each a list of {@code {value, label?}}. For a choice
     * whose source the caller's renderer names at a property path of its own, which the definition does not carry at
     * {@code data.sourceId}: its answer is held to exactly those values, over whatever the definition says about its
     * options. The caller's own, never read from the document. Null sends none, and a choice the definition gives no
     * options and no source then takes any answer of its shape. Options the run cannot take (not JSON data within the host
     * context's bounds, or an entry that is not a list) are the caller's fault, answered as a host context the run cannot
     * take is: {@link Unavailable} {@code server.unavailable}, logged at ERROR, and no run. Given, they win over the
     * {@link ChoiceOptionsProvider}, which is then not asked; null asks it, when there is one (the routes pass null).
     *
     * @param choiceOptions the options drawn for each choice, by component id, or null for the provider's (or none)
     */
    public SubmissionOutcome submit(
            FormRef form, JsonNode document, SubmissionContext context, @Nullable Map<String, ?> choiceOptions) {
        return run(SubmissionMode.SUBMIT, form, document, null, null, context, choiceOptions);
    }

    /** {@link #validate(FormRef, JsonNode, JourneyCheck, SubmissionContext)} of {@link JourneyCheck#journey()}. */
    public SubmissionOutcome validate(FormRef form, JsonNode document, SubmissionContext context) {
        return validate(form, document, JourneyCheck.journey(), context);
    }

    /**
     * A journey's check: a page or the whole journey judged (the whole form, when it has no journeys or opens as the
     * form), nothing kept.
     *
     * @return {@link Checked}, or a refusal before the verdict
     */
    public SubmissionOutcome validate(FormRef form, JsonNode document, JourneyCheck check, SubmissionContext context) {
        return validate(form, document, check, context, null);
    }

    /**
     * A journey's check with the options the caller drew for its choices (see
     * {@link #submit(FormRef, JsonNode, SubmissionContext, Map)}).
     *
     * @param choiceOptions the options drawn for each choice, by component id, or null
     * @return {@link Checked}, or a refusal before the verdict
     */
    public SubmissionOutcome validate(
            FormRef form,
            JsonNode document,
            JourneyCheck check,
            SubmissionContext context,
            @Nullable Map<String, ?> choiceOptions) {
        Objects.requireNonNull(check, "check");
        return run(SubmissionMode.VALIDATE, form, document, check, null, context, choiceOptions);
    }

    /** {@link #test(FormRef, JsonNode, String, SubmissionContext)} at the form's own log level. */
    public SubmissionOutcome test(FormRef form, JsonNode document, SubmissionContext context) {
        return test(form, document, null, context);
    }

    /**
     * A dry run: every check of a delivery, reported, and nothing kept, handed on or published.
     *
     * @param logLevel the run's own log level over the form's ({@link RunSettings#LOG_LEVELS}), or null; another word is
     *     ignored, as the dry-run route ignores it
     * @return {@link DryRun}, or a refusal before the verdict
     */
    public SubmissionOutcome test(FormRef form, JsonNode document, String logLevel, SubmissionContext context) {
        return test(form, document, logLevel, context, null);
    }

    /**
     * A dry run with the options the caller drew for its choices (see
     * {@link #submit(FormRef, JsonNode, SubmissionContext, Map)}).
     *
     * @param choiceOptions the options drawn for each choice, by component id, or null
     * @return {@link DryRun}, or a refusal before the verdict
     */
    public SubmissionOutcome test(
            FormRef form,
            JsonNode document,
            String logLevel,
            SubmissionContext context,
            @Nullable Map<String, ?> choiceOptions) {
        String level = logLevel != null && RunSettings.LOG_LEVELS.contains(logLevel) ? logLevel : null;
        return run(SubmissionMode.TEST, form, document, null, level, context, choiceOptions);
    }

    /**
     * The answers behind a PDF request ({@link SubmissionMode#PDF}): judged exactly as a dry run and not counted by the
     * throttle, which the PDF facade asked once under kind {@code pdf} before it came here.
     *
     * @return {@link DryRun}, or a refusal before the verdict
     */
    public SubmissionOutcome pdfCheck(FormRef form, JsonNode document, SubmissionContext context) {
        return pdfCheck(form, document, context, null);
    }

    /**
     * The answers behind a PDF request with the options the caller drew for its choices (see
     * {@link #submit(FormRef, JsonNode, SubmissionContext, Map)}): held to them exactly as a dry run is, so a PDF is
     * never made for answers {@link #test} would refuse. Null asks the {@link ChoiceOptionsProvider}, when there is one
     * (the PDF routes pass null).
     *
     * @param choiceOptions the options drawn for each choice, by component id, or null
     * @return {@link DryRun}, or a refusal before the verdict
     */
    public SubmissionOutcome pdfCheck(
            FormRef form, JsonNode document, SubmissionContext context, @Nullable Map<String, ?> choiceOptions) {
        return run(SubmissionMode.PDF, form, document, null, null, context, choiceOptions);
    }

    /**
     * One call, observed: {@value DatumObservationNames#SUBMISSION} with the mode and the channel from the
     * start, the outcome and the stage at the end, and the form's key (high-cardinality) once the form was found, so a key
     * no form has never reaches a trace. The sandbox run, the data sources and the hooks it calls are its children.
     */
    private SubmissionOutcome run(
            SubmissionMode mode,
            FormRef form,
            JsonNode document,
            JourneyCheck check,
            String level,
            SubmissionContext context,
            @Nullable Map<String, ?> choiceOptions) {
        Objects.requireNonNull(form, "form");
        Objects.requireNonNull(document, "document");
        Objects.requireNonNull(context, "context");
        String modeWord = mode.name().toLowerCase(Locale.ROOT);
        DatumObservation observation = observations.start(
                DatumObservationNames.SUBMISSION,
                "datum submission " + modeWord,
                DatumObservationNames.MODE,
                modeWord,
                DatumObservationNames.CHANNEL,
                context.channel());
        try {
            SubmissionOutcome outcome = judged(mode, form, document, check, level, context, choiceOptions, observation);
            observation
                    .lowCardinality(DatumObservationNames.OUTCOME, outcomeWord(outcome))
                    .lowCardinality(DatumObservationNames.STAGE, stageOf(outcome));
            return outcome;
        } catch (RuntimeException | Error e) {
            observation
                    .lowCardinality(DatumObservationNames.OUTCOME, DatumObservations.outcomeOf(e))
                    .lowCardinality(DatumObservationNames.STAGE, DatumObservationNames.NONE)
                    .error(e);
            throw e;
        } finally {
            observation.close();
        }
    }

    /** An outcome as one fixed word, for the observation. */
    static String outcomeWord(SubmissionOutcome outcome) {
        if (outcome instanceof Accepted) {
            return "accepted";
        } else if (outcome instanceof Rejected) {
            return "rejected";
        } else if (outcome instanceof Checked) {
            return "checked";
        } else if (outcome instanceof DryRun) {
            return "dry_run";
        } else if (outcome instanceof Outdated) {
            return "outdated";
        } else if (outcome instanceof NotFound) {
            return "not_found";
        } else if (outcome instanceof Malformed) {
            return "malformed";
        } else if (outcome instanceof TooLarge) {
            return "too_large";
        } else if (outcome instanceof Refused) {
            return "refused";
        } else if (outcome instanceof Throttled) {
            return "throttled";
        }
        return "unavailable";
    }

    /** Where a delivery or a dry run was refused ({@code journey}, {@code sandbox}, {@code signature}, {@code server}), else none. */
    static String stageOf(SubmissionOutcome outcome) {
        if (outcome instanceof Rejected rejected) {
            return rejected.stage();
        }
        if (outcome instanceof DryRun dryRun && dryRun.stage() != null) {
            return dryRun.stage();
        }
        return DatumObservationNames.NONE;
    }

    private SubmissionOutcome judged(
            SubmissionMode mode,
            FormRef form,
            JsonNode document,
            JourneyCheck check,
            String level,
            SubmissionContext context,
            @Nullable Map<String, ?> choiceOptions,
            DatumObservation observation) {
        try {
            Read read = reader.read(form, document, mode, check, level);

            // The throttle: a refused request costs no run. A PDF request was counted once, under kind pdf, by the
            // facade.
            if (mode != SubmissionMode.PDF) {
                throttle(read.formKey(), context, mode);
            }

            preCheck(read.formKey(), context, mode);

            // The definition and its version. DefinitionService snapshots the version the first time its hash is seen,
            // so the sha256 an accepted record carries resolves later (re-validation, amendment, export) even for a
            // repository that never saves; the repository itself would not.
            CurrentDefinition current;
            try {
                current = definitions.current(read.formKey());
            } catch (FormNotFoundException e) {
                return new NotFound(read.formKey());
            }
            // Found: the key names a form of this host, so it may be a (high-cardinality) key of the observation.
            observation.highCardinality(DatumObservationNames.FORM, read.formKey());
            String version = versionOf(current.definition());
            JsonNode posted =
                    read.envelope().path("versionContext").path("form").path("version");
            if (!posted.isString() || !posted.stringValue().equals(version)) {
                return new Outdated(version, current.sha256());
            }

            return mode == SubmissionMode.VALIDATE
                    ? check(read, current, version, context, choiceOptions)
                    : deliver(read, current, context, mode, choiceOptions);
        } catch (Stop stop) {
            return stop.outcome();
        }
    }

    // ------------------------------------------------------------------------------------------ the document's values

    /**
     * Whether a parsed value holds a number JSON cannot write back: any number whose double is not finite, so a
     * BigInteger or BigDecimal past the range of a double counts as an infinity. Iterative; the nesting is bounded by the
     * mapper's limit or by the caller's tree.
     */
    public static boolean hasNonFiniteNumber(JsonNode value) {
        Deque<JsonNode> stack = new ArrayDeque<>();
        stack.push(value);
        while (!stack.isEmpty()) {
            JsonNode node = stack.pop();
            if (node.isContainer()) {
                for (JsonNode child : node.values()) {
                    stack.push(child);
                }
            } else if (node.isNumber() && !Double.isFinite(asDouble(node))) {
                return true;
            }
        }
        return false;
    }

    /**
     * A number as a double, with a BigInteger or BigDecimal past the range of one as an infinity (Jackson 3's own
     * {@code doubleValue()} throws for those rather than answering).
     */
    private static double asDouble(JsonNode number) {
        if (number.isBigInteger()) {
            return number.bigIntegerValue().doubleValue();
        }
        if (number.isBigDecimal()) {
            return number.decimalValue().doubleValue();
        }
        return number.doubleValue();
    }

    /**
     * Whether a parsed value holds what strict JSON refuses but Jackson reads: an unpaired UTF-16 surrogate escape in a
     * string or a key (the conformance suite's lone-surrogate row, REC-02), as {@link StrictJson} reads it (a key starting
     * with NUL is read: the suite's CAN-07 row for it is advisory).
     */
    public static boolean holdsUnpairedSurrogate(JsonNode value) {
        return StrictJson.holdsUnpairedSurrogate(value);
    }

    /** The definition's version: a string, else "". */
    static String versionOf(JsonNode definition) {
        JsonNode version = definition.path("version");
        return version.isString() ? version.stringValue() : "";
    }

    // ------------------------------------------------------------------------------------------ throttle, pre-check

    /**
     * The address limit, which a route asks before it reads the body ({@link SubmissionThrottle#admitAddress}): one request
     * from the client address counted, whatever the body turns out to hold. The per-form throttle in the steps above
     * needs the form the document names, so a body that never parses would never reach it; this count does not wait for
     * the body. A refusal is the per-form throttle's own: {@link Throttled} with the throttle's wait, and for every mode but
     * a dry run the same {@link SubmissionThrottledEvent}, its key naming only the counted address and the route's kind.
     * Only callers that read a body from a client ask this: a queue or a batch has no address to count.
     *
     * @param remoteAddress the client address as the request gives it, or null (not counted)
     * @param mode which route
     * @param channel how the request came in ({@code http} for the routes)
     * @return the refusal, or null when the request may go on (and was counted)
     */
    public @Nullable Throttled admitAddress(@Nullable String remoteAddress, SubmissionMode mode, String channel) {
        Objects.requireNonNull(mode, "mode");
        Objects.requireNonNull(channel, "channel");
        ThrottleDecision.Deny deny = SubmissionThrottle.admitAddress(throttle, remoteAddress);
        if (deny == null) {
            return null;
        }
        ThrottleKey key =
                new ThrottleKey(CountedAddress.of(remoteAddress), null, null, ThrottleKey.kindOf(mode), channel);
        // As the per-form refusal: a dry run publishes nothing, not even its throttling.
        if (!mode.dryRun()) {
            publish(new SubmissionThrottledEvent(key, key.kind(), deny.retryAfter(), channel));
        }
        // The refusal is observed as the per-form one is, dry run included, so the refused count of a flood shows in
        // the
        // metrics: the refusal ends the call before a form is read, so the observation has no form key.
        observations
                .start(
                        DatumObservationNames.SUBMISSION,
                        "datum submission " + mode.name().toLowerCase(Locale.ROOT),
                        DatumObservationNames.MODE,
                        mode.name().toLowerCase(Locale.ROOT),
                        DatumObservationNames.CHANNEL,
                        channel)
                .lowCardinality(DatumObservationNames.OUTCOME, "throttled")
                .lowCardinality(DatumObservationNames.STAGE, DatumObservationNames.NONE)
                .close();
        return new Throttled(deny.retryAfter(), key);
    }

    private void throttle(String formKey, SubmissionContext context, SubmissionMode mode) {
        ThrottleKey.Caller caller = context.throttleKey();
        if (throttle == null || caller == null) {
            return;
        }
        // The throttle sees the address it counts (CountedAddress: an IPv6 client by its /64), so a replacement
        // throttle keys alike.
        ThrottleKey key = new ThrottleKey(
                CountedAddress.of(caller.ip()),
                formKey,
                caller.principal(),
                ThrottleKey.kindOf(mode),
                context.channel());
        ThrottleDecision decision = throttle.check(key);
        if (decision instanceof ThrottleDecision.Deny deny) {
            // A dry run (testSubmission) publishes nothing, not even its throttling: a form's author testing it is not
            // abuse.
            if (!mode.dryRun()) {
                publish(new SubmissionThrottledEvent(key, key.kind(), deny.retryAfter(), context.channel()));
            }
            throw new Stop(new Throttled(deny.retryAfter(), key));
        }
        // Counted before any later check may refuse it: a refusal counts like any other attempt.
        throttle.record(key);
    }

    private void preCheck(String formKey, SubmissionContext context, SubmissionMode mode) {
        if (preChecks.isEmpty()) {
            return;
        }
        IncomingSubmission incoming = new IncomingSubmission(formKey, mode, context);
        for (SubmissionPreCheck check : preChecks) {
            PreCheckDecision decision = check.check(incoming);
            if (decision instanceof PreCheckDecision.Reject reject) {
                LOG.info("Submission to {} refused by a pre-check ({}).", formKey, reject.code());
                throw new Stop(new Refused(reject));
            }
        }
    }

    // ------------------------------------------------------------------------------------------ a delivery or a dry
    // run

    private SubmissionOutcome deliver(
            Read read,
            CurrentDefinition current,
            SubmissionContext context,
            SubmissionMode mode,
            @Nullable Map<String, ?> choiceOptions) {
        boolean real = mode == SubmissionMode.SUBMIT;
        ObjectNode definition = current.definition();
        Judgement judged = new Judgement();
        String formVersion = versionOf(definition);

        // The journey the answers were given through, taken from the server's definition. One that names none
        // is judged by the form's default journey, or refused when a form with journeys has none: leaving the journey
        // out
        // must not leave out its exit page.
        JsonNode named = read.envelope().path("submission").get("journey");
        JsonNode id = named == null ? null : (named.isObject() ? named.get("id") : named);
        ObjectNode journey = null;
        if (id != null && !id.isNull()) {
            journey = id.isString() ? Journeys.journey(definition, id.stringValue()) : null;
            if (journey == null) {
                return rejected(
                        mode,
                        read,
                        context,
                        "journey",
                        List.of(SubmissionError.error(null, "journey.unknown", null)),
                        judged);
            }
        } else if (Journeys.required(definition)) {
            journey = Journeys.defaultJourney(definition);
            if (journey == null) {
                return rejected(
                        mode,
                        read,
                        context,
                        "journey",
                        List.of(SubmissionError.error(null, "journey.required", null)),
                        judged);
            }
        }
        String journeyId = journey == null ? null : journey.path("id").stringValue();

        // The runtime first: a runtime that is down answers before any data source is asked.
        Sandbox service = sandboxNow();
        Built built = contexts.build(read, definition, journey, null, read.document(), context, mode, choiceOptions);
        judged.context = built.context();
        judged.ruleIds = built.rules().stream().map(RuleModule::id).toList();

        SandboxResult result;
        try {
            result = service.validate(built.context(), built.rules(), real);
        } catch (SandboxException e) {
            logRunFailure(read.formKey(), e, real);
            throw Stop.unavailable(e);
        } catch (DefinitionTooDeepException e) {
            // The registered form is the one too deep (the document's own depth was refused before, a 400): the
            // server's
            // fault, so its 503, never a 422 that reads as a judgement of the answers.
            if (real) {
                LOG.error("Sandbox run for {} failed: {}", read.formKey(), e.getMessage());
            }
            throw Stop.unavailable(DefinitionTooDeepException.registered(e));
        } catch (ProgramUnavailableException e) {
            if (real) {
                LOG.error("Sandbox run for {} failed: {}", read.formKey(), e.getMessage());
            }
            throw Stop.unavailable(e);
        }
        judged.result = result;
        ObjectNode outcome = result.outcome();

        List<SubmissionError> errors = OutcomeDescriber.plainErrors(outcome.path("errors"));
        ObjectNode sanitized = outcome.path("values").isObject() ? (ObjectNode) outcome.get("values") : null;
        Described described = OutcomeDescriber.described(outcome, sanitized != null);
        if (described.problem() != null) {
            if (real) {
                LOG.error("Sandbox run for {} failed: {}", read.formKey(), described.problem());
            }
            throw Stop.validatorUnavailable(described.problem(), null);
        }
        // Defence in depth: the host's own canonical form of the same document must give the same digest, or the
        // program
        // and the host disagree on the bytes a record is stored and signed under.
        String hostDigest = CanonicalJson.digest(read.document());
        if (!MessageDigest.isEqual(
                hostDigest.getBytes(StandardCharsets.US_ASCII),
                described.digest().getBytes(StandardCharsets.US_ASCII))) {
            if (real) {
                LOG.error(
                        "Sandbox run for {} refused: the program and the host disagree on the document digest (program {}, host {}).",
                        read.formKey(),
                        described.digest(),
                        hostDigest);
            }
            throw Stop.validatorUnavailable(
                    "The sandbox program digested the document as " + described.digest() + "; the host digests it as "
                            + hostDigest + ".",
                    null);
        }
        judged.sanitized = sanitized;
        judged.canonical = described.canonical();
        judged.digest = described.digest();

        if (OutcomeDescriber.blocks(errors) || sanitized == null) {
            return rejected(mode, read, context, "sandbox", errors, judged);
        }

        ValidationScope scope = new ValidationScope("submission", journeyId, null, null, !real);
        CandidateSubmission candidate = new CandidateSubmission(
                read.formKey(),
                mode,
                definition.deepCopy(),
                current.sha256(),
                read.document().deepCopy(),
                read.envelope().deepCopy(),
                sanitized.deepCopy(),
                read.locale(),
                scope,
                built.context().deepCopy(),
                context);

        // The signature seam, when the webauthn module (or the application) provides it.
        if (signatureCheck != null) {
            SignatureVerdict verdict;
            try {
                verdict = signatureCheck.check(candidate);
            } catch (DatumException e) {
                throw e;
            } catch (Exception e) {
                if (real) {
                    LOG.error("The signature check for {} threw: {}", read.formKey(), e.getMessage(), e);
                }
                throw Stop.validatorUnavailable("The signature check threw.", e);
            }
            if (verdict == null) {
                throw Stop.validatorUnavailable("The signature check gave no verdict.", null);
            }
            judged.signature = verdict;
            if (verdict.refuses()) {
                // An INVALID verdict refuses even when its check gave no errors (fail closed).
                return rejected(mode, read, context, "signature", verdict.refusalErrors(), judged);
            }
        }

        // The server stage: every validator, in order, over the values the sandbox judged.
        List<SubmissionError> all = new ArrayList<>(errors);
        all.addAll(serverStage.judge(candidate, real, read.formKey()));
        if (OutcomeDescriber.blocks(all)) {
            return rejected(mode, read, context, "server", all, judged);
        }

        if (mode.dryRun()) {
            return new DryRun(
                    true,
                    null,
                    all,
                    judged.sanitized.deepCopy(),
                    OutcomeDescriber.report(read, judged, "accepted", null, all));
        }

        AcceptedSubmission accepted = new AcceptedSubmission(
                read.formKey(),
                current.sha256(),
                described.digest(),
                described.canonical(),
                sanitized.deepCopy(),
                all,
                OutcomeDescriber.logsOf(outcome),
                OutcomeDescriber.ids(outcome, "clockDependent"),
                OutcomeDescriber.ids(outcome, "serverRules"),
                OutcomeDescriber.ids(outcome, "visibilitySkipped"),
                OutcomeDescriber.ids(outcome, "clientDerived"),
                context.remoteAddress(),
                context.userAgent(),
                judged.signature,
                read.locale(),
                journeyId,
                described.index(),
                context.principal(),
                context.channel());
        // The store is the application's handler, not a transaction of Datum's: a use recorded for a record that was
        // then
        // not stored is released, or the person could never send the same signed document again (a replay refusal for a
        // record that does not exist).
        boolean used = false;
        SubmissionReceipt receipt;
        try {
            if (signatureCheck != null) {
                signatureCheck.recordUse(accepted);
                used = true;
            }
            receipt = handler.handle(accepted);
            if (receipt == null) {
                throw new IllegalStateException(
                        "The SubmissionHandler " + handler.getClass().getName() + " returned no receipt.");
            }
        } catch (Exception | Error e) {
            // An Error from the handler (a linkage error, a failed assertion) stored no record either: the release does
            // not depend on the throwable's type, or the signed document would be refused as a replay.
            if (used) {
                releaseUse(accepted, e);
            }
            throw e;
        }
        if (used) {
            stored(accepted, receipt);
        }
        publish(new SubmissionValidatedEvent(accepted, receipt));
        return new Accepted(receipt, accepted, all);
    }

    /** A verdict that refuses: {@link Rejected} (with its event) for a delivery, the report for a dry run. */
    private SubmissionOutcome rejected(
            SubmissionMode mode,
            Read read,
            SubmissionContext context,
            String stage,
            List<SubmissionError> errors,
            Judgement judged) {
        if (mode.dryRun()) {
            return new DryRun(
                    false,
                    stage,
                    errors,
                    judged.sanitized == null ? null : judged.sanitized.deepCopy(),
                    OutcomeDescriber.report(read, judged, "rejected", stage, errors));
        }
        publish(new SubmissionRejectedEvent(read.formKey(), errors, stage, context.remoteAddress(), context.channel()));
        return new Rejected(errors, stage);
    }

    // ------------------------------------------------------------------------------------------ a journey's check

    /** A page, a whole journey or the whole form judged, nothing kept, answered {@link Checked}. */
    private SubmissionOutcome check(
            Read read,
            CurrentDefinition current,
            String version,
            SubmissionContext context,
            @Nullable Map<String, ?> choiceOptions) {
        ObjectNode definition = current.definition();
        String named = read.journeyId() == null ? null : read.journeyId().stringValue();

        // A check that names no journey is judged as a submission is: by the default journey, answered
        // journey.required when a form with journeys has none, or by the whole form when it has no journeys or opens
        // as the form.
        ObjectNode journey = null;
        if (named != null) {
            journey = Journeys.journey(definition, named);
            if (journey == null) {
                return checked(
                        read.formKey(),
                        null,
                        null,
                        false,
                        List.of(SubmissionError.error(null, "journey.unknown", null)),
                        List.of(),
                        context);
            }
        } else if (Journeys.required(definition)) {
            journey = Journeys.defaultJourney(definition);
            if (journey == null) {
                return checked(
                        read.formKey(),
                        null,
                        null,
                        false,
                        List.of(SubmissionError.error(null, "journey.required", null)),
                        List.of(),
                        context);
            }
        }
        String journeyId = journey == null ? null : journey.path("id").stringValue();
        ObjectNode page = null;
        if (JourneyCheck.PAGE.equals(read.scope())) {
            if (journey == null) {
                throw Stop.malformed("A page check names the journey its answers were given through.");
            }
            page = Journeys.page(journey, read.pageId());
            if (page == null) {
                throw Stop.malformed("The check names no page of the journey.");
            }
        }
        String pageId = page == null ? null : page.path("id").stringValue();

        Sandbox service = sandboxNow();
        // A check has no delivered document, and asks for the judged values of a run that blocked elsewhere
        // (reportFold):
        // the server stage is never handed the raw answers.
        Built built = contexts.build(
                read, definition, journey, pageId, null, context, SubmissionMode.VALIDATE, choiceOptions);
        ObjectNode outcome;
        try {
            outcome = service.validate(built.context(), built.rules(), false).outcome();
        } catch (SandboxException e) {
            // A run that failed is no verdict, whatever it failed on: the check answers it as a delivery does (the
            // run's own
            // 503, never a 200 that reads as an answer about the person's page).
            logRunFailure(read.formKey(), e, true);
            throw Stop.unavailable(e);
        } catch (DefinitionTooDeepException e) {
            // The registered form is the one too deep: the host's fault, not a finding about the answers (503).
            LOG.error("Sandbox check for {} failed: {}", read.formKey(), e.getMessage());
            throw Stop.unavailable(DefinitionTooDeepException.registered(e));
        } catch (ProgramUnavailableException e) {
            LOG.error("Sandbox check for {} failed: {}", read.formKey(), e.getMessage());
            throw Stop.unavailable(e);
        }

        List<String> members = null;
        if (page != null) {
            members = pageMembers(outcome);
            if (members == null) {
                // The run named no components for the page (a contributor took the journey or the page out of the
                // context):
                // fail closed rather than guess a set.
                LOG.error(
                        "Sandbox check for {} named no components for page {}: the context lost its journey or page.",
                        read.formKey(),
                        pageId);
                throw Stop.validatorUnavailable("The sandbox named no components for the page.", null);
            }
        }
        List<SubmissionError> errors = inScope(OutcomeDescriber.plainErrors(outcome.path("errors")), members);
        List<SubmissionError> notes = new ArrayList<>();
        ObjectNode values = null;
        if (!OutcomeDescriber.blocks(errors)) {
            // The values the sandbox judged: its sanitized values, else (a run that blocked on another page) its
            // submittable. With neither, the server stage is skipped and says so.
            if (outcome.path("values").isObject()) {
                values = (ObjectNode) outcome.get("values");
            } else if (outcome.path("submittable").isObject()) {
                values = (ObjectNode) outcome.get("submittable");
            } else {
                notes.add(new SubmissionError(null, "server.skipped", null, "info", null, null));
            }
        }
        if (values != null) {
            ObjectNode envelope = NODES.objectNode();
            ObjectNode form = envelope.putObject("versionContext").putObject("form");
            form.put("id", read.formKey());
            form.put("version", version);
            ObjectNode submission = envelope.putObject("submission");
            submission.put("locale", read.locale());
            submission.set("values", values.deepCopy());
            if (journeyId != null) {
                submission.putObject("journey").put("id", journeyId);
            }
            ValidationScope scope =
                    new ValidationScope(read.scope(), journeyId, members != null ? pageId : null, members, false);
            CandidateSubmission candidate = new CandidateSubmission(
                    read.formKey(),
                    SubmissionMode.VALIDATE,
                    definition.deepCopy(),
                    current.sha256(),
                    null,
                    envelope,
                    values.deepCopy(),
                    read.locale(),
                    scope,
                    built.context().deepCopy(),
                    context);
            List<SubmissionError> server = inScope(serverStage.judge(candidate, true, read.formKey()), members);
            errors = new ArrayList<>(errors);
            errors.addAll(server);
        }
        // Findings that block are the verdict's errors; the rest (warnings, info) ride along as notes, in the order
        // given.
        boolean accepted = !OutcomeDescriber.blocks(errors);
        List<SubmissionError> blocking = new ArrayList<>();
        List<SubmissionError> riders = new ArrayList<>();
        for (SubmissionError error : errors) {
            (error.blocks() ? blocking : riders).add(error);
        }
        riders.addAll(notes);
        return checked(read.formKey(), journeyId, pageId, accepted, blocking, riders, context);
    }

    private SubmissionOutcome checked(
            String formKey,
            String journeyId,
            String pageId,
            boolean accepted,
            List<SubmissionError> errors,
            List<SubmissionError> notes,
            SubmissionContext context) {
        publish(new JourneyCheckedEvent(formKey, journeyId, pageId, accepted, context.channel()));
        return new Checked(accepted, errors, notes, journeyId, pageId);
    }

    /** The components a page check answers for: the outcome's pageComponentIds, or null. */
    private static List<String> pageMembers(JsonNode outcome) {
        JsonNode ids = outcome.path("pageComponentIds");
        if (!ids.isArray()) {
            return null;
        }
        List<String> out = new ArrayList<>();
        for (JsonNode id : ids) {
            if (id.isString()) {
                out.add(id.stringValue());
            }
        }
        return out;
    }

    /** The errors a page check keeps: its components' and form-level ones, without journey.exit. */
    private static List<SubmissionError> inScope(List<SubmissionError> errors, List<String> members) {
        if (members == null) {
            return errors;
        }
        return errors.stream()
                .filter(error -> !"journey.exit".equals(error.code())
                        && (error.field() == null || members.contains(error.field())))
                .toList();
    }

    // ------------------------------------------------------------------------------------------ helpers

    /** The sandbox, asked once per call; a runtime that is down is {@link Unavailable} with its own refusal. */
    private Sandbox sandboxNow() {
        try {
            return sandbox.get();
        } catch (ProgramUnavailableException e) {
            throw Stop.unavailable(e);
        }
    }

    private static void logRunFailure(String formKey, SandboxException e, boolean real) {
        if (real) {
            logRunFailure(LOG, formKey, e);
        }
    }

    /**
     * A failed run, logged: a busy refusal at INFO (the limit working, not a fault), any other failure at ERROR with the
     * start of the run's stderr, and its whole kept stderr at DEBUG. The stderr is the guest's words, and a thrown message
     * can quote a submitted value: escaped onto one line always, and only its start at ERROR, so a run can neither forge
     * log lines nor pour its input into the error log.
     */
    static void logRunFailure(Logger log, String formKey, SandboxException e) {
        if (e.reason() == SandboxException.Reason.BUSY) {
            log.info("Sandbox run for {} failed ({}): {}", formKey, e.reason(), e.getMessage());
            return;
        }
        log.error("Sandbox run for {} failed ({}): {} {}", formKey, e.reason(), e.getMessage(), e.stderrSummary());
        if (log.isDebugEnabled() && !e.stderr().isEmpty()) {
            log.debug("Sandbox run for {} failed ({}): its stderr: {}", formKey, e.reason(), e.stderrLine());
        }
    }

    /** Releases a recorded signature use after the handler failed; a failure here is logged and suppressed. */
    private void releaseUse(AcceptedSubmission accepted, Throwable failure) {
        try {
            signatureCheck.releaseUse(accepted);
        } catch (Exception e) {
            LOG.error(
                    "Releasing the signature use of a submission to {} that was not stored failed.",
                    accepted.formKey(),
                    e);
            failure.addSuppressed(e);
        }
    }

    /**
     * Tells the signature check that the handler stored the document. The record is stored by now: a
     * failure is logged, and the answer, the record and the claimed use all stand.
     */
    private void stored(AcceptedSubmission accepted, SubmissionReceipt receipt) {
        try {
            signatureCheck.stored(accepted, receipt);
        } catch (Exception | LinkageError | AssertionError | StackOverflowError e) {
            LOG.error(
                    "The signature check's stored step for a submission to {} failed; the submission is stored.",
                    accepted.formKey(),
                    e);
        }
    }

    /** Publishes an event through the publisher as given (the host guards its default, {@link DatumEventPublisher#guarded}). */
    private void publish(Object event) {
        events.publish(event);
    }

    /** Builds a service. */
    public static final class Builder {

        private Supplier<? extends Sandbox> sandbox;
        private DefinitionService definitions;
        private DataSourceOptions dataSources;
        private TranslationCatalogStore catalogs;
        // Unset: RunSettings carries the kernel's own defaults (strip, warn), the one place they are written.
        private String unknownFields;
        private String logLevel;
        private String lockedAnswers;
        private SubmissionHandler handler;
        private SubmissionThrottle throttle;
        private List<SubmissionPreCheck> preChecks = List.of();
        private List<SubmissionValidator> validators = List.of();
        private List<SandboxRulesProvider> rulesProviders = List.of();
        private List<SandboxContextContributor> contributors = List.of();
        private List<HostOptionsCustomizer> customizers = List.of();
        private HostContextProvider hostContext;
        private ChoiceOptionsProvider choiceOptionsProvider;
        private SubmissionSignatureCheck signatureCheck;
        private DatumEventPublisher events;
        private DatumObservations observations = DatumObservations.none();
        private long maxDocumentBytes = ProgramLimits.BODY_BYTES.defaultValue();

        private Builder() {}

        /** The sandbox, asked once per call (it throws {@code ProgramUnavailableException} while the runtime is down). */
        public Builder sandbox(Supplier<? extends Sandbox> sandbox) {
            this.sandbox = sandbox;
            return this;
        }
        /**
         * Where the current definition comes from: datum-forms' service, never the repository itself, so every version a
         * record names is snapshotted when first seen.
         */
        public Builder definitions(DefinitionService definitions) {
            this.definitions = definitions;
            return this;
        }

        public Builder dataSources(DataSourceOptions dataSources) {
            this.dataSources = dataSources;
            return this;
        }
        /** The host's translation catalogs, read per run into the context's {@code catalog}; null (the default) when the host keeps none. */
        public Builder catalogs(TranslationCatalogStore catalogs) {
            this.catalogs = catalogs;
            return this;
        }
        /** {@code datum.host.unknown-fields}: one of {@link RunSettings#UNKNOWN_FIELDS}, or null for the kernel's default. */
        public Builder unknownFields(String unknownFields) {
            this.unknownFields = unknownFields;
            return this;
        }
        /** {@code datum.host.log-level}: one of {@link RunSettings#LOG_LEVELS}, or null for the kernel's default. */
        public Builder logLevel(String logLevel) {
            this.logLevel = logLevel;
            return this;
        }
        /**
         * {@code datum.host.locked-answers}: one of {@link RunSettings#LOCKED_ANSWERS}, or null for the kernel's default
         * ({@code refuse}).
         */
        public Builder lockedAnswers(String lockedAnswers) {
            this.lockedAnswers = lockedAnswers;
            return this;
        }

        public Builder handler(SubmissionHandler handler) {
            this.handler = handler;
            return this;
        }
        /** The throttle, or null for none. */
        public Builder throttle(SubmissionThrottle throttle) {
            this.throttle = throttle;
            return this;
        }

        public Builder preChecks(List<SubmissionPreCheck> preChecks) {
            this.preChecks = Objects.requireNonNull(preChecks);
            return this;
        }

        public Builder validators(List<SubmissionValidator> validators) {
            this.validators = Objects.requireNonNull(validators);
            return this;
        }

        public Builder rulesProviders(List<SandboxRulesProvider> rulesProviders) {
            this.rulesProviders = Objects.requireNonNull(rulesProviders);
            return this;
        }

        public Builder contributors(List<SandboxContextContributor> contributors) {
            this.contributors = Objects.requireNonNull(contributors);
            return this;
        }

        public Builder customizers(List<HostOptionsCustomizer> customizers) {
            this.customizers = Objects.requireNonNull(customizers);
            return this;
        }
        /**
         * Where each run's {@code hostContext} comes from ({@link HostContextProvider}), or null (the default) for none: no
         * run then carries one, and the kernel leaves every rule reading {@code host.} unjudged.
         */
        public Builder hostContext(HostContextProvider hostContext) {
            this.hostContext = hostContext;
            return this;
        }
        /**
         * Where a run's {@code choiceOptions} come from when its caller passed none ({@link ChoiceOptionsProvider}), or
         * null (the default) for none: a run then carries only the options a direct caller passes. The routes pass
         * none, so this is how a host that serves them supplies its options.
         */
        public Builder choiceOptionsProvider(ChoiceOptionsProvider choiceOptionsProvider) {
            this.choiceOptionsProvider = choiceOptionsProvider;
            return this;
        }
        /** The signature check, or null for none. */
        public Builder signatureCheck(SubmissionSignatureCheck signatureCheck) {
            this.signatureCheck = signatureCheck;
            return this;
        }
        /** Where the events go, used as given: the host's default publisher is the guarded one ({@link DatumEventPublisher#guarded}). */
        public Builder events(DatumEventPublisher events) {
            this.events = events;
            return this;
        }
        /** Where the {@value DatumObservationNames#SUBMISSION} observations go ({@link DatumObservations#none()} by default). */
        public Builder observations(DatumObservations observations) {
            this.observations = Objects.requireNonNull(observations);
            return this;
        }

        /**
         * The largest document judged, in bytes of its JSON text: the binding passes {@code ProgramLimits.maxBodyBytes()}
         * ({@code datum.web.api.max-body-size}, the routes' body cap), so every caller meets one cap; the default is that
         * property's default.
         */
        public Builder maxDocumentBytes(long maxDocumentBytes) {
            if (maxDocumentBytes < 1) {
                throw new IllegalArgumentException("The document cap is at least one byte.");
            }
            this.maxDocumentBytes = maxDocumentBytes;
            return this;
        }

        public SubmissionService build() {
            return new SubmissionService(this);
        }
    }
}
