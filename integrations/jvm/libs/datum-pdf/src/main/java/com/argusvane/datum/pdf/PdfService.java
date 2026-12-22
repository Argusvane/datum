package com.argusvane.datum.pdf;

import com.argusvane.datum.core.DatumEventPublisher;
import com.argusvane.datum.core.ProgramUnavailableException;
import com.argusvane.datum.core.RequestTooLargeException;
import com.argusvane.datum.core.assets.HostBindings;
import com.argusvane.datum.core.canonical.CanonicalJson;
import com.argusvane.datum.core.contracts.DatumJson;
import com.argusvane.datum.core.contracts.pdf.PdfCapabilitiesResponse;
import com.argusvane.datum.core.observation.DatumObservationNames;
import com.argusvane.datum.core.observation.DatumObservations;
import com.argusvane.datum.pdf.verify.PdfTrust;
import com.argusvane.datum.pdf.verify.PdfTrustPolicy;
import com.argusvane.datum.pdf.verify.PdfVerification;
import com.argusvane.datum.pdf.verify.PdfVerifier;
import com.argusvane.datum.sandbox.protocol.DefinitionDepth;
import com.argusvane.datum.sandbox.protocol.LogText;
import com.argusvane.datum.sandbox.protocol.PdfAbi;
import com.argusvane.datum.sandbox.protocol.PdfKernel;
import com.argusvane.datum.sandbox.protocol.RunSlots;
import com.argusvane.datum.sandbox.protocol.SandboxException;
import com.argusvane.datum.timestamp.Timestamper;
import java.security.cert.X509Certificate;
import java.time.Clock;
import java.util.ArrayList;
import java.util.Base64;
import java.util.List;
import java.util.Objects;
import java.util.Set;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import tools.jackson.databind.JsonNode;
import tools.jackson.databind.json.JsonMapper;
import tools.jackson.databind.node.ArrayNode;
import tools.jackson.databind.node.JsonNodeFactory;
import tools.jackson.databind.node.ObjectNode;

/**
 * The PDF program's ops for a server host, framework-free: request assembly (fonts, the
 * formula inputs, the slot, the answer), the seal (prepare, sign with the server's key, timestamp, complete) and a
 * submission's {@code document} request, with the host-side half of verifying in {@link PdfVerifier} (PDF ABI {@link PdfAbi}).
 *
 * <p>Every request names {@link PdfAbi#MIN} as its {@code abi} (the program answers any request of its major line,
 * {@code pdfAbiCompatible}; the ABI gate has proved the program is at least that version) and its op; neither can be
 * changed by a caller or a {@link PdfRequestCustomizer}. Each run takes a PDF slot of {@link PdfRuntime#slots()}:
 * at once or within {@code datum.runtime.pdf.wait}, else 503 {@code server.busy} (a page render is not worth a long
 * wait); the second half of a seal ({@code complete}) and a {@code timestampRequest} wait for a slot as long as one
 * render may take, so a seal half done is not thrown away.
 * A runtime that runs QuickJS as JVM bytecode cannot run the PDF program: every op is a
 * {@link PdfUnavailableException} (503) before any slot is taken.
 *
 * <p>What a refusal is: the program's own ({@code ok: false}) is a {@link PdfException} with the kernel's code
 * (500, the endpoint catalog's PDF routes); a run that gave no answer stays datum-core's {@link SandboxException}
 * (time, memory, a throw: 503 {@code wasm.execution_error}; busy: 503 {@code server.busy}), the same answers as a validation run; a
 * program that cannot be used is a {@link PdfUnavailableException}.
 *
 * <p>Which PDFs are sealed ({@link SealPreset}, the host's sealing preset): the PDFs this service issues
 * from a definition, {@link #renderSubmission} and {@link #document} (a {@code document} request without a
 * {@code signature} of its own), are planned per printed layout, the layout chosen by the answers re-rendered under
 * its own plan. The building-block ops ({@link #render}, {@link #fill},
 * {@link #build}, {@link #layout}) never seal: they make parts of a document, not an issued PDF.
 * Answers that were never submitted (a caller's posted answers, judged only by the receiver's dry run) are sealed,
 * when their plan says so, with a throwaway {@link TestSeal} certificate and never the server's key
 * ({@link SealMode#TEST}, the builder's test of a form), unless the application says otherwise.
 *
 * <p>Before the server's key signs anything, the handoff is tied to the prepared bytes (the sandboxed program's
 * handoff is never signed on its word): the digest is the SHA-256 over the byte range of those bytes, the
 * {@code toBeSigned} is a DER SET whose one {@code messageDigest} attribute is that digest, and
 * {@code toBeSignedDigest} is its SHA-256. So the key signs only signed attributes over the file this server
 * delivers, whatever the sandboxed program answered.
 *
 * <p>This class holds the ops and their wiring; the work is in package-private collaborators: {@code PdfRequests}
 * makes a request ready (abi and op, customizers, defaults), {@code PdfCalls} runs one in a slot and reads the answer,
 * {@code PdfValidators} runs the application's validators, {@code PdfSealing} issues and seals a {@code document}
 * request under the {@code SealPlanner}'s plan with the handoff checked by {@code SigningChecks}, and
 * {@code PdfObserver} observes each op.
 */
public final class PdfService {

    private static final Logger LOG = LoggerFactory.getLogger(PdfService.class);

    /** The ABI every request names. */
    public static final String ABI = PdfAbi.MIN;

    /** The layout id that names none unless the definition declares one by it: the program then chooses. */
    public static final String DEFAULT_LAYOUT = "default";

    /** {@code env.producer} of a submission's PDF: this host's name. */
    public static final String PRODUCER = "Datum for Spring Boot";

    /** Warning codes the log is told of, the ones an operator should see: a template's scripts, an overflow, a collection mapping. */
    public static final Set<String> LOGGED_WARNINGS = Set.of(
            "template.javascript_open_action",
            "template.javascript_additional_actions",
            "template.javascript_names",
            "field.overflow",
            "mapping.collection");

    private static final JsonNodeFactory NODES = JsonNodeFactory.instance;

    /** How sealing applies to one issued PDF: the preset, forced, never, or with a throwaway test key. */
    public enum SealMode {
        /** The preset decides (and a layout's own block), with the server's key: a stored submission's PDF. */
        PRESET,
        /** Sealed with the server's key whatever the preset says: an explicit sign request for a stored submission. */
        FORCE,
        /** Never with the server's key: a template the caller posted (its pages are the caller's). */
        NEVER,
        /**
         * As {@link #PRESET}, but with a throwaway {@link TestSeal} certificate made for the call, never the server's
         * key: answers that were never submitted (the dry run's). No timestamp is asked for, the
         * reason is {@value TestSeal#REASON}, and the result's {@link PdfSeal#test()} is true.
         */
        TEST,
        /** As {@link #FORCE}, with a throwaway {@link TestSeal} certificate as {@link #TEST}. */
        TEST_FORCE;

        boolean forced() {
            return this == FORCE || this == TEST_FORCE;
        }

        boolean test() {
            return this == TEST || this == TEST_FORCE;
        }
    }

    /** The capabilities answer of one program file, remembered here so a cached answer takes no PDF slot. */
    private record Capabilities(String sha256, PdfCapabilitiesResponse answer) {}

    private final PdfSigner signer;
    private final Timestamper timestamper;
    private final String timestampSource;
    private final SealPreset seal;
    private final PdfTrust trust;
    private final PdfVerifier verifier;
    private final long verifyMaxBytes;
    private final DatumEventPublisher events;
    /** Request preparation: abi and op, the customizers, the host's defaults. */
    private final PdfRequests requests;
    /** One run of the program and its answer read. */
    private final PdfCalls calls;

    private final PdfValidators validators;
    private final SealPlanner planner;
    /** Issuing and sealing a {@code document} request. */
    private final PdfSealing sealing;

    private final PdfObserver observer;
    private volatile Capabilities capabilities;

    private PdfService(Builder b) {
        PdfRuntime runtime = Objects.requireNonNull(b.runtime, "runtime");
        PdfFonts fonts = b.fonts != null ? b.fonts : PdfFonts.fromClasspath(PdfService.class.getClassLoader());
        PdfFonts.Pack defaultPack = b.defaultPack == null ? PdfFonts.Pack.DEFAULT : b.defaultPack;
        this.signer = b.signer;
        this.timestamper = b.timestamper;
        this.timestampSource = b.timestamper == null ? "" : (b.timestampSource == null ? "" : b.timestampSource);
        this.seal = b.seal == null ? SealPreset.OFF : b.seal;
        Clock clock = b.clock == null ? Clock.systemUTC() : b.clock;
        JsonMapper json = DatumJson.mapper();
        if (b.verifier != null) {
            // The host's own verifier: its trust and policy are what verification uses, as given.
            if (b.trust != null || b.trustPolicy != null) {
                throw new IllegalArgumentException(
                        "Give the PDF service a verifier or a trust and a trust policy, not both: the verifier carries its own.");
            }
            this.verifier = b.verifier;
            this.trust = b.verifier.trust();
            if (signer != null && !holds(this.trust.siteSigners().get(), signer.leaf())) {
                LOG.warn(
                        "Datum PDF: the verifier's trust does not list the server's signing certificate as a site signer, so this server's own "
                                + "seals verify as self-signed or unknown. Build its trust with PdfTrust.withSiteSigner(signer.leaf()).");
            }
        } else {
            PdfTrust given = b.trust == null ? PdfTrust.none(clock) : b.trust;
            // The current signer is always "site": a configured trust that forgot it would call the server's own seal
            // unknown.
            this.trust = signer == null ? given : given.withSiteSigner(signer.leaf());
            this.verifier = new PdfVerifier(
                    this.trust, b.trustPolicy == null ? PdfTrustPolicy.standard() : b.trustPolicy, json);
        }
        this.verifyMaxBytes = b.verifyMaxBytes > 0 ? b.verifyMaxBytes : 20L * 1024 * 1024;
        // As given: through the host's guarded default a listener's failure is logged and the PDF or the report is
        // answered all the same; an application's own publisher that throws reaches the caller.
        this.events = b.events == null ? DatumEventPublisher.noop() : b.events;
        DatumObservations observations = b.observations == null ? DatumObservations.none() : b.observations;
        if (this.seal.enabled() && signer == null) {
            LOG.warn(
                    "Datum PDF: datum.pdf.seal.enabled is set and there is no signing key (datum.pdf.signing.*): issued PDFs go out "
                            + "unsealed, each with a sealing.unavailable warning, and a layout that requires a seal fails to render.");
        }
        this.requests = new PdfRequests(fonts, defaultPack, List.copyOf(b.customizers), b.bindings, clock);
        this.calls = new PdfCalls(runtime, json);
        this.validators = new PdfValidators(List.copyOf(b.validators));
        this.planner = new SealPlanner(this.seal, signer, timestamper != null);
        this.sealing = new PdfSealing(calls, validators, planner, timestamper, events, clock);
        this.observer = new PdfObserver(observations, timestampSource);
    }

    /** Whether a list holds the certificate (by its encoding). */
    private static boolean holds(List<X509Certificate> certificates, X509Certificate certificate) {
        return certificates != null && certificates.stream().anyMatch(certificate::equals);
    }

    /** The verifier that completes {@link #verify}: its trust and its trust policy. */
    public PdfVerifier verifier() {
        return verifier;
    }

    /** A builder; the runtime is required, everything else optional. */
    public static Builder builder() {
        return new Builder();
    }

    // ------------------------------------------------------------------------------------------------- what is set

    /** The server's signer, or null when none is configured. */
    public PdfSigner signer() {
        return signer;
    }

    /** The seal preset. */
    public SealPreset sealPreset() {
        return seal;
    }

    /**
     * Where sealing's timestamps come from: a URL, {@code site} (the in-process authority), {@code custom} (an application's
     * own {@link Timestamper}), or "" for none.
     */
    public String timestampSource() {
        return timestampSource;
    }

    /** Whether a seal can carry a timestamp. */
    public boolean timestampAvailable() {
        return timestamper != null;
    }

    /** The largest file {@link #verify} reads. */
    public long verifyMaxBytes() {
        return verifyMaxBytes;
    }

    /** What verification places signers against. */
    public PdfTrust trust() {
        return trust;
    }

    // ------------------------------------------------------------------------------------------------- the ops

    /**
     * The program's {@code capabilities} answer (its ABI and its kernel's version), asked once per program file and
     * remembered by the ABI gate (a failed answer for 60 s). Takes a slot only when the program must be asked: a known
     * answer is remembered here by the program's SHA-256 and returned before any slot is asked for, so a health or info
     * probe is never answered busy while every PDF slot renders.
     *
     * @throws PdfUnavailableException when the program cannot be used
     */
    public PdfCapabilitiesResponse capabilities() {
        return observer.observed("capabilities", null, this::capabilitiesObserved);
    }

    private PdfCapabilitiesResponse capabilitiesObserved() {
        PdfKernel program = calls.program();
        PdfCapabilitiesResponse known = knownCapabilities(program);
        if (known != null) {
            return known;
        }
        try (RunSlots.Permit ignored = calls.acquire(false)) {
            known = knownCapabilities(program);
            if (known != null) {
                return known;
            }
            PdfCapabilitiesResponse answer = program.capabilities();
            capabilities = new Capabilities(program.program().sha256(), answer);
            return answer;
        } catch (ProgramUnavailableException e) {
            throw PdfCalls.unavailable(e);
        }
    }

    /**
     * Whether PDFs can be made now, without a run: not on a bytecode runner, and the runtime holds a PDF program
     * (refused before the work, never after a run). The endpoints ask this before the receiver's
     * dry run, so a server that cannot print spends no sandbox run on the request.
     *
     * @throws PdfUnavailableException when it cannot
     */
    public void requireAvailable() {
        calls.program();
    }

    /** The capabilities answer remembered for this program file, or null. */
    private PdfCapabilitiesResponse knownCapabilities(PdfKernel program) {
        Capabilities remembered = capabilities;
        return remembered != null
                        && remembered.sha256().equals(program.program().sha256())
                ? remembered.answer()
                : null;
    }

    /**
     * A {@code document} request: the form, layout and answers built and drawn (or a template filled) in one call.
     * With a {@code signature} of its own the request is an explicit prepare: the result's bytes are the prepared
     * file and its {@link PdfResult#signing()} the handoff ({@link #complete}). Without one, the PDF is issued:
     * sealed when the preset or the printed layout says so. A request that carries a {@code template} is taken as
     * the caller's pages and never sealed with the server's key (as {@link #fillSubmission} with
     * {@code callerTemplate}); {@link #document(ObjectNode, PdfOptions, boolean)} says otherwise for a host template.
     *
     * @param request {@code PdfDocumentRequest} without abi and op: form, layout?, pdf?, layoutId?, values, locale,
     *     translations?, formTranslations?, kinds?, optionSnapshot?, theme?, title?, hostContext?, unknownComponents?, attachments?, template?,
     *     fonts?, env?, options?, today?, formulaErrors?, riskyPatterns?
     */
    public PdfResult document(ObjectNode request, PdfOptions options) {
        return document(request, options, false);
    }

    /**
     * {@link #document(ObjectNode, PdfOptions)}, saying whose a {@code template} in the request is.
     *
     * @param hostTemplate whether a {@code template} the request carries is the host's own (sealed as any issued PDF)
     *     rather than one a caller supplied (never sealed with the server's key)
     */
    public PdfResult document(ObjectNode request, PdfOptions options, boolean hostTemplate) {
        return observer.observed(
                "document", formKeyOf(options), () -> documentObserved(request, options, hostTemplate));
    }

    private PdfResult documentObserved(ObjectNode request, PdfOptions options, boolean hostTemplate) {
        PdfOptions given = options == null ? PdfOptions.defaults() : options;
        ObjectNode copy = requests.prepareDocument(request, given);
        if (copy.has("signature")) {
            return validators.validated(sealing.prepareSignature(copy), "document", given.formKey(), false);
        }
        ObjectNode definition = NODES.objectNode();
        definition.set("root", copy.get("form"));
        if (copy.path("pdf").isObject()) {
            definition.set("pdf", copy.get("pdf"));
        }
        return sealing.issue(
                copy, definition, given, copy.has("template") && !hostTemplate ? SealMode.NEVER : SealMode.PRESET);
    }

    /**
     * A submission's PDF: its {@code document} request, issued and sealed as planned. The answers are
     * the sandbox's sanitized values (what the form defines, nothing else).
     *
     * @param definition the form definition the answers were validated against
     * @param values the sanitized values
     * @param locale the locale texts resolve in ("en" when null)
     * @param layoutId a layout of the definition, or null (also "" or {@value #DEFAULT_LAYOUT} unless a layout has
     *     that id) for the one the answers choose
     * @param options fonts, render options, form key, translations, option snapshot, document id and time
     * @throws PdfException {@code layout.notFound} (404) for a layout the definition does not declare; the kernel's
     *     codes; {@code signature} when a layout requires a seal the server cannot make
     * @throws com.argusvane.datum.core.DefinitionTooDeepException (422) when the values nest more than
     *     {@link DefinitionDepth#MAX_DOCUMENT_DEPTH} levels deep, before the program is asked
     */
    public PdfResult renderSubmission(
            ObjectNode definition, ObjectNode values, String locale, String layoutId, PdfOptions options) {
        return renderSubmission(definition, values, locale, layoutId, options, SealMode.PRESET);
    }

    /**
     * A submission's answers written into a template layout's PDF: {@link #renderSubmission} with the template's
     * bytes the layout's source names, resolved by the host (the Java fill sample).
     *
     * @param layoutId a template layout of the definition (required)
     * @param template the template PDF, or null when the layout's source is inline in the definition
     * @param callerTemplate whether the caller supplied the template: such a PDF is never sealed with the server's key
     *     (a seal says "this server issued this", and the pages are the caller's), and a layout that requires a seal
     *     is refused for it
     * @throws PdfException {@code layout.notFound} (404) for a layout the definition does not declare,
     *     {@code layout.notTemplate} (400) for one whose kind is not {@code template} (the program would print that
     *     layout and leave the template unused, so a caller's template must not decide how its PDF is sealed)
     */
    public PdfResult fillSubmission(
            ObjectNode definition,
            ObjectNode values,
            String locale,
            String layoutId,
            byte[] template,
            boolean callerTemplate,
            PdfOptions options) {
        return fillSubmission(definition, values, locale, layoutId, template, callerTemplate, options, SealMode.PRESET);
    }

    /**
     * {@link #fillSubmission(ObjectNode, ObjectNode, String, String, byte[], boolean, PdfOptions)} with the seal mode
     * of a host template ({@link SealMode#TEST} for answers that were never submitted); a caller's template is
     * {@link SealMode#NEVER} whatever the mode.
     */
    public PdfResult fillSubmission(
            ObjectNode definition,
            ObjectNode values,
            String locale,
            String layoutId,
            byte[] template,
            boolean callerTemplate,
            PdfOptions options,
            SealMode mode) {
        return observer.observed(
                "fill_submission",
                formKeyOf(options),
                () -> fillSubmissionObserved(
                        definition, values, locale, layoutId, template, callerTemplate, options, mode));
    }

    private PdfResult fillSubmissionObserved(
            ObjectNode definition,
            ObjectNode values,
            String locale,
            String layoutId,
            byte[] template,
            boolean callerTemplate,
            PdfOptions options,
            SealMode mode) {
        Objects.requireNonNull(definition, "definition");
        Objects.requireNonNull(mode, "mode");
        if (layoutId == null || layoutId.isEmpty() || !PdfLayouts.declares(definition, layoutId)) {
            throw PdfException.layoutNotFound();
        }
        if (!isTemplateLayout(definition, layoutId)) {
            throw PdfException.layoutNotTemplate();
        }
        PdfOptions given = options == null ? PdfOptions.defaults() : options;
        ObjectNode request = requests.submissionRequest(definition, values, locale, layoutId, given);
        if (template != null) {
            request.putObject("template").put("data", Base64.getEncoder().encodeToString(template));
        }
        return sealing.issue(
                requests.prepareDocument(request, given),
                definition,
                given,
                template != null && callerTemplate ? SealMode.NEVER : mode);
    }

    /**
     * A submission's PDF sealed with the server's key whatever the preset says (the Java sign sample's endpoint):
     * the preset's certification, reason, location and timestamp, the printed layout's own block winning key by key.
     *
     * @throws PdfUnavailableException when the server has no signing key
     */
    public PdfResult signSubmission(
            ObjectNode definition, ObjectNode values, String locale, String layoutId, PdfOptions options) {
        return observer.observed(
                "sign_submission",
                formKeyOf(options),
                () -> signSubmissionObserved(definition, values, locale, layoutId, options));
    }

    private PdfResult signSubmissionObserved(
            ObjectNode definition, ObjectNode values, String locale, String layoutId, PdfOptions options) {
        if (signer == null) {
            throw new PdfUnavailableException("This server has no PDF signing key (datum.pdf.signing.*).");
        }
        return renderSubmission(definition, values, locale, layoutId, options, SealMode.FORCE);
    }

    /**
     * {@link #renderSubmission(ObjectNode, ObjectNode, String, String, PdfOptions)} under a seal mode: {@link SealMode#TEST}
     * (or {@link SealMode#TEST_FORCE}) for answers that were never submitted, which a throwaway {@link TestSeal}
     * certificate seals and never the server's key; {@link SealMode#FORCE} is {@link #signSubmission}.
     */
    public PdfResult renderSubmission(
            ObjectNode definition,
            ObjectNode values,
            String locale,
            String layoutId,
            PdfOptions options,
            SealMode mode) {
        return observer.observed(
                "render_submission",
                formKeyOf(options),
                () -> renderSubmissionObserved(definition, values, locale, layoutId, options, mode));
    }

    private PdfResult renderSubmissionObserved(
            ObjectNode definition,
            ObjectNode values,
            String locale,
            String layoutId,
            PdfOptions options,
            SealMode mode) {
        Objects.requireNonNull(definition, "definition");
        Objects.requireNonNull(mode, "mode");
        if (mode.forced() && signer == null) {
            // A forced seal is an explicit sign request: refused at once on a server that signs no PDFs, as
            // signSubmission, rather than delivered unsealed.
            throw new PdfUnavailableException("This server has no PDF signing key (datum.pdf.signing.*).");
        }
        PdfOptions given = options == null ? PdfOptions.defaults() : options;
        ObjectNode request = requests.submissionRequest(definition, values, locale, layoutId, given);
        ObjectNode prepared = requests.prepareDocument(request, given);
        return sealing.issue(prepared, definition, given, mode);
    }

    /** {@code build}: the layout chosen and the document (or fill plan) built, nothing drawn. */
    public ObjectNode build(ObjectNode request, PdfOptions options) {
        return observer.observed("build", formKeyOf(options), () -> buildObserved(request, options));
    }

    private ObjectNode buildObserved(ObjectNode request, PdfOptions options) {
        PdfOptions given = options == null ? PdfOptions.defaults() : options;
        ObjectNode copy = Objects.requireNonNull(request, "request").deepCopy();
        requests.foldTheme(copy, given);
        PdfRequests.stamp(copy, "build");
        requests.customize(copy, "build", given);
        PdfRequests.stamp(copy, "build");
        return calls.answer(copy, false, true).answer();
    }

    /**
     * {@code render}: a built document drawn. Never sealed and never prepared for a signature: the program takes
     * certificates only from the request, so a document whose own {@code signature} block says {@code required} is
     * refused ({@code signature}). {@link #render(JsonNode, ObjectNode, PdfOptions)} prepares one.
     *
     * @param document a {@code PdfDocument} (what {@link #build} answers)
     */
    public PdfResult render(JsonNode document, PdfOptions options) {
        return render(document, null, options);
    }

    /**
     * {@code render} with a {@code signature} ({@code PdfRenderRequest.signature}): with the caller's certificates the
     * result is the prepared file and its {@link PdfResult#signing()} handoff, for the caller to sign and
     * {@link #complete}; the server's key is never used here ({@link #signWithServerKey} is that).
     *
     * @param document a {@code PdfDocument} (what {@link #build} answers)
     * @param signature a {@code PdfSignatureSpec}, or null for none
     */
    public PdfResult render(JsonNode document, ObjectNode signature, PdfOptions options) {
        return observer.observed("render", formKeyOf(options), () -> renderObserved(document, signature, options));
    }

    private PdfResult renderObserved(JsonNode document, ObjectNode signature, PdfOptions options) {
        PdfOptions given = options == null ? PdfOptions.defaults() : options;
        ObjectNode request = NODES.objectNode();
        request.set("document", Objects.requireNonNull(document, "document").deepCopy());
        if (signature != null) {
            request.set("signature", signature.deepCopy());
        }
        request.set("fonts", requests.fontsFor(given));
        request.set("env", requests.defaultEnv(given));
        PdfRequests.mergeOptions(request, given);
        PdfRequests.stamp(request, "render");
        requests.customize(request, "render", given);
        requests.defaults(request, "render", given);
        PdfCalls.Answered answered = calls.answer(request, false, false);
        PdfResult result = validators.validated(calls.produced(answered), "render", given.formKey(), false);
        if (result.signing() == null) {
            events.publish(new PdfRenderedEvent(given.formKey(), "render", result.bytes(), "", false, false));
        }
        return result;
    }

    /** {@code layout}: a built document measured, page by page. */
    public ObjectNode layout(JsonNode document, PdfOptions options) {
        return observer.observed("layout", formKeyOf(options), () -> layoutObserved(document, options));
    }

    private ObjectNode layoutObserved(JsonNode document, PdfOptions options) {
        PdfOptions given = options == null ? PdfOptions.defaults() : options;
        ObjectNode request = NODES.objectNode();
        request.set("document", Objects.requireNonNull(document, "document").deepCopy());
        request.set("fonts", requests.fontsFor(given));
        request.set("env", requests.defaultEnv(given));
        PdfRequests.stamp(request, "layout");
        requests.customize(request, "layout", given);
        requests.defaults(request, "layout", given);
        return calls.answer(request, false, false).answer();
    }

    /**
     * {@code fill}: a template's fields and areas filled from a fill plan. Never sealed; with a {@code signature} the
     * result is a prepared file and its handoff.
     *
     * @param request {@code PdfFillRequest} without abi and op: template, values, areas?, options, conformance?,
     *     attachments?, signature?, typography?, colors?, fonts?, env?
     */
    public PdfResult fill(ObjectNode request, PdfOptions options) {
        return observer.observed("fill", formKeyOf(options), () -> fillObserved(request, options));
    }

    private PdfResult fillObserved(ObjectNode request, PdfOptions options) {
        PdfOptions given = options == null ? PdfOptions.defaults() : options;
        ObjectNode copy = Objects.requireNonNull(request, "request").deepCopy();
        if (!copy.has("fonts")) {
            copy.set("fonts", requests.fontsFor(given));
        }
        if (!copy.path("env").isObject()) {
            copy.set("env", requests.defaultEnv(given));
        }
        PdfRequests.stamp(copy, "fill");
        requests.customize(copy, "fill", given);
        requests.defaults(copy, "fill", given);
        PdfResult result =
                validators.validated(calls.produced(calls.answer(copy, false, false)), "fill", given.formKey(), false);
        if (result.signing() == null) {
            events.publish(new PdfRenderedEvent(given.formKey(), "fill", result.bytes(), "", false, false));
        }
        return result;
    }

    /**
     * {@code inspect}: what a PDF holds (pages, fields, permissions, signatures, embedded files).
     *
     * @param attachments {@code none}, {@code digest}, {@code data}, or null for the program's default
     * @return the program's {@code info}
     */
    public ObjectNode inspect(byte[] template, String attachments) {
        return observer.observed("inspect", null, () -> inspectObserved(template, attachments));
    }

    private ObjectNode inspectObserved(byte[] template, String attachments) {
        Objects.requireNonNull(template, "template");
        if (attachments != null && !Set.of("none", "digest", "data").contains(attachments)) {
            throw new IllegalArgumentException("attachments is none, digest or data.");
        }
        ObjectNode request = NODES.objectNode();
        request.putObject("template").put("data", Base64.getEncoder().encodeToString(template));
        if (attachments != null) {
            request.put("attachments", attachments);
        }
        PdfRequests.stamp(request, "inspect");
        JsonNode info = calls.answer(request, false, false).answer().get("info");
        if (info == null || !info.isObject()) {
            throw PdfException.noPdf("The PDF program answered the inspect request without info.");
        }
        return (ObjectNode) info;
    }

    /**
     * {@code sign}, the first call of the two-call protocol: a signature field and placeholder added to any PDF, and
     * the handoff (the DER signed attributes the host signs, their digest, the algorithm).
     *
     * @param pdf the PDF
     * @param signature a {@code PdfSignatureSpec}: the settings and the certificates (DER base64, signer first)
     * @return the prepared file and its {@link PdfResult#signing()}
     */
    public PdfResult sign(byte[] pdf, ObjectNode signature, PdfOptions options) {
        return observer.observed("sign", formKeyOf(options), () -> signObserved(pdf, signature, options));
    }

    private PdfResult signObserved(byte[] pdf, ObjectNode signature, PdfOptions options) {
        PdfOptions given = options == null ? PdfOptions.defaults() : options;
        ObjectNode request = NODES.objectNode();
        request.putObject("pdf").put("data", Base64.getEncoder().encodeToString(Objects.requireNonNull(pdf, "pdf")));
        request.set("signature", Objects.requireNonNull(signature, "signature").deepCopy());
        request.set("fonts", requests.fontsFor(given));
        request.set("env", requests.defaultEnv(given));
        PdfRequests.stamp(request, "sign");
        requests.customize(request, "sign", given);
        requests.defaults(request, "sign", given);
        PdfResult result = calls.produced(calls.answer(request, false, false));
        if (result.signing() == null) {
            throw PdfException.noPdf("The PDF program prepared no signature.");
        }
        return validators.validated(result, "sign", given.formKey(), false);
    }

    /** What {@code complete} answers: the signed file, its field, the CMS and whether a token is in. */
    public record Completed(byte[] bytes, String field, byte[] cms, boolean timestamped) {

        public Completed {
            bytes = bytes.clone();
            cms = cms.clone();
        }

        @Override
        public byte[] bytes() {
            return bytes.clone();
        }

        @Override
        public byte[] cms() {
            return cms.clone();
        }
    }

    /**
     * {@code complete}, the second call: the host's signature value (and a timestamp token) embedded in a prepared
     * PDF. Waits for a slot as long as one render may take (a seal half done is not answered busy).
     *
     * @param prepared the prepared PDF
     * @param completion a {@code PdfSignatureCompletion}: value (base64; ECDSA in DER), the same certificates (and
     *     commitment) the prepare had, toBeSignedDigest, and {@code timestamp.token} (a TimeStampToken or the whole
     *     TimeStampResp, base64) when there is one
     */
    public Completed complete(byte[] prepared, ObjectNode completion, String formKey) {
        return observer.observed("complete", formKey, () -> completeObserved(prepared, completion, formKey));
    }

    private Completed completeObserved(byte[] prepared, ObjectNode completion, String formKey) {
        Objects.requireNonNull(prepared, "prepared");
        Objects.requireNonNull(completion, "completion");
        Completed completed = sealing.complete(prepared, completion);
        events.publish(new PdfRenderedEvent(formKey, "complete", completed.bytes(), "", true, completed.timestamped()));
        return completed;
    }

    /**
     * {@code timestampRequest}: the RFC 3161 TimeStampReq the program builds over a signature value (SHA-256 imprint,
     * certReq), for a host that posts it to a timestamp server itself.
     *
     * @return the request, DER ({@code application/timestamp-query})
     */
    public byte[] timestampRequest(byte[] signatureValue) {
        return observer.observed("timestamp_request", null, () -> timestampRequestObserved(signatureValue));
    }

    private byte[] timestampRequestObserved(byte[] signatureValue) {
        ObjectNode request = NODES.objectNode();
        request.put(
                "signature",
                Base64.getEncoder().encodeToString(Objects.requireNonNull(signatureValue, "signatureValue")));
        PdfRequests.stamp(request, "timestampRequest");
        byte[] der =
                Base64Strict.decode(calls.answer(request, true, false).answer().get("request"));
        if (der == null || der.length == 0) {
            throw PdfException.noPdf("The PDF program answered without a timestamp request.");
        }
        return der;
    }

    /**
     * Seals any PDF with the server's key: {@code sign} with the server's certificates, the value signed here,
     * optionally timestamped, {@code complete}d.
     *
     * @param settings {@code PdfSignatureSettings} (certify, reason, field, appearance, timestamp, commitment, ...):
     *     only those keys are read; the certificates are always the server's
     * @throws PdfUnavailableException when the server has no signing key
     */
    public PdfResult signWithServerKey(byte[] pdf, ObjectNode settings, PdfOptions options) {
        return observer.observed(
                "sign_with_server_key", formKeyOf(options), () -> signWithServerKeyObserved(pdf, settings, options));
    }

    private PdfResult signWithServerKeyObserved(byte[] pdf, ObjectNode settings, PdfOptions options) {
        PdfOptions given = options == null ? PdfOptions.defaults() : options;
        if (signer == null) {
            throw new PdfUnavailableException("This server has no PDF signing key (datum.pdf.signing.*).");
        }
        SealPlan plan = planner.serverKey(settings);
        PdfResult prepared = sign(pdf, plan.spec(), given);
        return sealing.seal(prepared, plan, new ArrayList<>(prepared.warnings()), given.formKey());
    }

    /**
     * Checks a PDF: the program's {@code verify} completed host-side (the signature values, the signers placed, each
     * timestamp token checked whole).
     *
     * @throws RequestTooLargeException (413) past {@link #verifyMaxBytes()}
     * @throws PdfException {@code pdf.notAPdf} (400) for a file that is not a PDF; {@code pdf.unreadable} (400) for
     *     one the program refuses to read (encrypted, unparseable, too many signatures), the kernel's code and message
     *     on {@link PdfException#kernelCode()} and {@link PdfException#kernelMessage()}; the file is the caller's, so
     *     a refusal to read it is a 400, where other kernel refusals are 500
     */
    public PdfVerification verify(byte[] pdf) {
        return observer.observed("verify", null, () -> verifyObserved(pdf));
    }

    private PdfVerification verifyObserved(byte[] pdf) {
        Objects.requireNonNull(pdf, "pdf");
        if (pdf.length > verifyMaxBytes) {
            throw new RequestTooLargeException(
                    verifyMaxBytes, "The file is over " + (verifyMaxBytes / (1024 * 1024)) + " MiB.");
        }
        if (!looksLikePdf(pdf)) {
            throw PdfException.notAPdf();
        }
        String sha256 = sha256(pdf);
        ObjectNode answer;
        try {
            answer = verifyRaw(pdf);
        } catch (PdfException e) {
            // The program refused the caller's file (encrypted, unparseable, too many signatures): a client mistake,
            // never a 500 that pages the operator. The host's own request is fixed and capped (knownCertificates),
            // so only an ABI mismatch stays the server's fault.
            if (e.kernelCode() == null || "abi_mismatch".equals(e.kernelCode())) {
                throw e;
            }
            // The program's words can quote the posted file: escaped onto one line and clipped.
            LOG.info(
                    "Datum PDF verify: the program refused a posted file (SHA-256 {}): {} {}",
                    sha256,
                    LogText.oneLine(e.kernelCode()),
                    e.kernelMessage() == null ? "" : LogText.summary(e.kernelMessage()));
            throw PdfException.unreadable(e);
        }
        PdfVerification verification = verifier.complete(sha256, pdf.length, answer);
        // What the verifier answered (an application's own subclass included), never the file.
        events.publish(new PdfVerifiedEvent(
                verification.sha256(),
                verification.bytes(),
                verification.documentId(),
                verification.signatures(),
                verification.trustPolicy()));
        return verification;
    }

    /** The program's own {@code verify} answer for a PDF, with the certificates the server knows. */
    public ObjectNode verifyRaw(byte[] pdf) {
        return observer.observed("verify_raw", null, () -> verifyRawObserved(pdf));
    }

    private ObjectNode verifyRawObserved(byte[] pdf) {
        ObjectNode request = NODES.objectNode();
        request.putObject("pdf").put("data", Base64.getEncoder().encodeToString(Objects.requireNonNull(pdf, "pdf")));
        List<String> known = verifier.knownCertificates();
        if (!known.isEmpty()) {
            ArrayNode list = request.putArray("knownCertificates");
            known.forEach(list::add);
        }
        PdfRequests.stamp(request, "verify");
        return calls.answer(request, false, false).answer();
    }

    /**
     * Whether the first kilobyte starts with {@code %PDF-} after leading whitespace (space, tab, line ends, NUL, VT):
     * readers find a header there, so a file with a few bytes in front is still read; anything else is refused 400
     * before a run.
     */
    static boolean looksLikePdf(byte[] bytes) {
        int at = 0;
        int end = Math.min(bytes.length, 1024);
        while (at < end
                && (bytes[at] == ' '
                        || bytes[at] == '\t'
                        || bytes[at] == '\n'
                        || bytes[at] == '\r'
                        || bytes[at] == 0
                        || bytes[at] == 0x0b)) {
            at++;
        }
        byte[] magic = {'%', 'P', 'D', 'F', '-'};
        if (end - at < magic.length) {
            return false;
        }
        for (int i = 0; i < magic.length; i++) {
            if (bytes[at + i] != magic[i]) {
                return false;
            }
        }
        return true;
    }

    // ------------------------------------------------------------------------------------------------- definitions

    /** A layout's own {@code signature} block, when it declares one. */
    public static ObjectNode layoutSignature(ObjectNode definition, String layout) {
        return PdfLayouts.signature(definition, layout);
    }

    /** Whether the definition's layout by this id is a template layout ({@code kind: "template"}). */
    public static boolean isTemplateLayout(ObjectNode definition, String id) {
        return PdfLayouts.isTemplate(definition, id);
    }

    /** The id of the PDF theme a form's binding suggests, or null: what the reply names ({@code X-Datum-Pdf-Theme}). */
    public String pdfThemeId(String formKey) {
        return requests.pdfThemeId(formKey);
    }

    private static String formKeyOf(PdfOptions options) {
        return options == null ? null : options.formKey();
    }

    static String sha256(byte[] bytes) {
        return CanonicalJson.sha256Hex(bytes);
    }

    // ------------------------------------------------------------------------------------------------- builder

    /** Builds a {@link PdfService}. */
    public static final class Builder {

        private PdfRuntime runtime;
        private PdfFonts fonts;
        private PdfFonts.Pack defaultPack;
        private List<PdfRequestCustomizer> customizers = List.of();
        private List<PdfResultValidator> validators = List.of();
        private HostBindings bindings;
        private PdfSigner signer;
        private Timestamper timestamper;
        private String timestampSource;
        private SealPreset seal;
        private PdfTrust trust;
        private PdfTrustPolicy trustPolicy;
        private PdfVerifier verifier;
        private long verifyMaxBytes;
        private DatumEventPublisher events;
        private DatumObservations observations;
        private Clock clock;

        private Builder() {}

        /** Where the program and the slots come from (required). */
        public Builder runtime(PdfRuntime runtime) {
            this.runtime = runtime;
            return this;
        }

        /** The fonts (datum-programs' through this class's loader when unset). */
        public Builder fonts(PdfFonts fonts) {
            this.fonts = fonts;
            return this;
        }

        /** The pack a request carries when the caller names none ({@code datum.pdf.fonts}; DEFAULT when unset). */
        public Builder defaultFonts(PdfFonts.Pack pack) {
            this.defaultPack = pack;
            return this;
        }

        /** The result validators, in their order. */
        public Builder validators(List<PdfResultValidator> validators) {
            this.validators = validators == null ? List.of() : validators;
            return this;
        }

        /**
         * Which binding each form route is drawn by and the PDF theme it suggests: a request for a form that
         * carries no {@code theme} of its own is sent the theme object of its binding's PDF theme, the host rung of the
         * engine's ladder. Unset: no request is given a theme.
         */
        public Builder bindings(HostBindings bindings) {
            this.bindings = bindings;
            return this;
        }

        /** The request customizers, in their order. */
        public Builder customizers(List<PdfRequestCustomizer> customizers) {
            this.customizers = customizers == null ? List.of() : customizers;
            return this;
        }

        /** The server's signing key, or null for none. */
        public Builder signer(PdfSigner signer) {
            this.signer = signer;
            return this;
        }

        /**
         * Where seals get their timestamps: datum-timestamp's {@code TimestampClient} for
         * {@code datum.pdf.signing.tsa.url}, or the in-process {@code TimestampAuthority}; null for none.
         *
         * @param source the URL, {@code site} for the in-process authority, {@code custom} for an application's own (for health
         *     and the headers)
         */
        public Builder timestamper(Timestamper timestamper, String source) {
            this.timestamper = timestamper;
            this.timestampSource = source;
            return this;
        }

        /** The seal preset ({@link SealPreset#OFF} when unset). */
        public Builder seal(SealPreset seal) {
            this.seal = seal;
            return this;
        }

        /** What verification places signers against. */
        public Builder trust(PdfTrust trust) {
            this.trust = trust;
            return this;
        }

        /** What makes a chain trusted ({@link PdfTrustPolicy#standard()} when unset); not with {@link #verifier}. */
        public Builder trustPolicy(PdfTrustPolicy trustPolicy) {
            this.trustPolicy = trustPolicy;
            return this;
        }

        /**
         * The host's own verifier, used as given: its trust (built with {@link PdfTrust#withSiteSigner}, so this
         * server's seals are the site's) and its policy. Not together with {@link #trust} or {@link #trustPolicy}.
         */
        public Builder verifier(PdfVerifier verifier) {
            this.verifier = verifier;
            return this;
        }

        /** The largest file {@link PdfService#verify} reads ({@code datum.runtime.verify-max-bytes}; 20 MiB when unset). */
        public Builder verifyMaxBytes(long verifyMaxBytes) {
            this.verifyMaxBytes = verifyMaxBytes;
            return this;
        }

        /**
         * Where {@link PdfRenderedEvent}s and {@link PdfVerifiedEvent}s go (the host's event bus), or null for
         * none; used as given (the host guards its default, {@link DatumEventPublisher#guarded}).
         */
        public Builder events(DatumEventPublisher events) {
            this.events = events;
            return this;
        }

        /** Where the {@value DatumObservationNames#PDF} observations go; none by default. */
        public Builder observations(DatumObservations observations) {
            this.observations = observations;
            return this;
        }

        /** The clock of {@code env.createdAt} and of verification. */
        public Builder clock(Clock clock) {
            this.clock = clock;
            return this;
        }

        public PdfService build() {
            return new PdfService(this);
        }
    }
}
