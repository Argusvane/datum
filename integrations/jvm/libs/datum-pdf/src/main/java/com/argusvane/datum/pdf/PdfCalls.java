package com.argusvane.datum.pdf;

import com.argusvane.datum.core.ProgramUnavailableException;
import com.argusvane.datum.core.contracts.pdf.PdfSigningHandoff;
import com.argusvane.datum.sandbox.protocol.LogText;
import com.argusvane.datum.sandbox.protocol.PdfKernel;
import com.argusvane.datum.sandbox.protocol.ProgramRunner;
import com.argusvane.datum.sandbox.protocol.RunSlots;
import com.argusvane.datum.sandbox.protocol.SandboxException;
import com.argusvane.datum.sandbox.wasi.EngineInfo;
import java.time.Duration;
import java.util.ArrayList;
import java.util.List;
import java.util.Map;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import tools.jackson.databind.JsonNode;
import tools.jackson.databind.json.JsonMapper;
import tools.jackson.databind.node.JsonNodeFactory;
import tools.jackson.databind.node.ObjectNode;

/**
 * One run of the PDF program, and its answer read: the program (or why there is none), a PDF slot, the host's
 * formula inputs, the call, and the program's refusal turned into a {@link PdfException} with the kernel's code. A
 * run that gave no answer stays the sandbox's {@link SandboxException}; a program that cannot be used is a
 * {@link PdfUnavailableException}, decided before any slot is taken.
 */
final class PdfCalls {

    /** The service's logger, which operators already filter on. */
    private static final Logger LOG = LoggerFactory.getLogger(PdfService.class);

    private static final JsonNodeFactory NODES = JsonNodeFactory.instance;

    /** One answered run: the program's reply and the run's wall time. */
    record Answered(ObjectNode answer, double elapsedMs) {}

    private final PdfRuntime runtime;
    private final JsonMapper json;

    PdfCalls(PdfRuntime runtime, JsonMapper json) {
        this.runtime = runtime;
        this.json = json;
    }

    /**
     * Runs one request in a PDF slot and returns a successful answer.
     *
     * @param patient whether to wait for a slot as long as one render may take
     * @param formulas whether to add the host's formula inputs ({@code document} requests always get them)
     */
    Answered answer(ObjectNode request, boolean patient, boolean formulas) {
        PdfKernel program = program();
        try (RunSlots.Permit ignored = acquire(patient)) {
            if (formulas || "document".equals(request.path("op").asString(""))) {
                addFormulaInputs(request);
            }
            long started = System.nanoTime();
            ObjectNode answer = program.call(request);
            return new Answered(answer, (System.nanoTime() - started) / 1e6);
        } catch (SandboxException e) {
            if (e.reason() == SandboxException.Reason.REFUSED) {
                throw PdfException.kernel(e.programCode(), e.programMessage());
            }
            throw e;
        } catch (ProgramUnavailableException e) {
            throw unavailable(e);
        }
    }

    /**
     * Adds the keys the host decides to a request that has not set them: {@code today}, {@code formulaErrors},
     * {@code riskyPatterns}. A caller's {@code today} (the day a submission was judged) is kept.
     */
    private void addFormulaInputs(ObjectNode request) {
        for (Map.Entry<String, String> key : runtime.contextKeys().entrySet()) {
            JsonNode present = request.get(key.getKey());
            if (present == null || present.isNull()) {
                request.put(key.getKey(), key.getValue());
            }
        }
    }

    /**
     * The PDF program, or why not: an engine that cannot run it here first (the runtime's decision from the
     * engine's mode, {@code ProgramRunner.canRunPdf}, false on Endive's bytecode fallback), then the runtime's own answer.
     */
    PdfKernel program() {
        EngineInfo engine = runtime.engine();
        if (!ProgramRunner.canRunPdf(engine)) {
            throw new PdfUnavailableException("PDFs cannot be made on this server: "
                    + (engine.isBytecode()
                            ? "the " + engine.id()
                                    + " engine runs QuickJS as JVM bytecode here, and the PDF program needs a native mode"
                            : "the " + engine.id() + " engine cannot run the PDF program here (mode " + engine.mode()
                                    + ")")
                    + (engine.notes().isEmpty() ? "." : ". " + engine.notes()));
        }
        try {
            return runtime.program();
        } catch (ProgramUnavailableException e) {
            throw unavailable(e);
        }
    }

    static PdfUnavailableException unavailable(ProgramUnavailableException e) {
        return e instanceof PdfUnavailableException pdf ? pdf : new PdfUnavailableException(e.getMessage(), e);
    }

    /**
     * Takes a PDF slot. Impatient: within the slots' own wait, else busy. Patient: within the longer of that wait and
     * one render's budget, one timed wait on the fair slots ({@link RunSlots#acquire(Duration)}), so a seal half done is
     * not thrown away while another render runs.
     */
    RunSlots.Permit acquire(boolean patient) {
        RunSlots slots = runtime.slots();
        return patient ? slots.acquire(Duration.ofSeconds(Math.max(1, runtime.pdfSeconds()))) : slots.acquire();
    }

    /** A produced reply ({@code document}, {@code render}, {@code fill}, {@code sign}) read. */
    PdfResult produced(Answered answered) {
        ObjectNode answer = answered.answer();
        byte[] bytes = pdf(answer.get("bytes"));
        List<ObjectNode> warnings = new ArrayList<>();
        for (JsonNode warning :
                answer.path("warnings").isArray() ? answer.path("warnings").values() : List.<JsonNode>of()) {
            if (warning.isObject()) {
                ObjectNode entry = (ObjectNode) warning.deepCopy();
                warnings.add(entry);
                String code = warning.path("code").asString("");
                if (PdfService.LOGGED_WARNINGS.contains(code)) {
                    LOG.warn(
                            "Datum PDF warning {}: {}",
                            code,
                            LogText.summary(warning.path("message").asString("")));
                }
            }
        }
        PdfSigningHandoff signing = null;
        JsonNode handoff = answer.get("signing");
        if (handoff != null && handoff.isObject()) {
            try {
                signing = json.treeToValue(handoff, PdfSigningHandoff.class);
            } catch (RuntimeException e) {
                throw PdfException.noPdf("The PDF program answered with a signing handoff this host cannot read.");
            }
        }
        ObjectNode rest = answer.deepCopy();
        rest.remove("bytes");
        JsonNode pageCount = answer.get("pageCount");
        JsonNode layoutKind = answer.get("layoutKind");
        return new PdfResult(
                bytes,
                pageCount != null && pageCount.canConvertToInt() ? pageCount.intValue() : 0,
                answer.path("layoutId").isString() ? answer.path("layoutId").stringValue() : "",
                layoutKind != null && layoutKind.isString() ? layoutKind.stringValue() : null,
                answer.get("layoutChoice"),
                warnings,
                answered.elapsedMs(),
                signing,
                null,
                rest);
    }

    /** What {@code complete} answered read: the signed file, its field, the CMS and whether a token is in. */
    static PdfService.Completed completed(ObjectNode answer) {
        byte[] bytes = pdf(answer.get("bytes"));
        byte[] cms = Base64Strict.decode(answer.get("cms"));
        return new PdfService.Completed(
                bytes,
                answer.path("field").isString() ? answer.path("field").stringValue() : "",
                cms == null ? new byte[0] : cms,
                answer.path("timestamped").isBoolean()
                        && answer.path("timestamped").booleanValue());
    }

    /** The PDF in an answer's base64 bytes; anything that is not a PDF is no answer. */
    static byte[] pdf(JsonNode base64) {
        byte[] bytes = Base64Strict.decode(base64);
        if (bytes == null
                || bytes.length < 5
                || bytes[0] != '%'
                || bytes[1] != 'P'
                || bytes[2] != 'D'
                || bytes[3] != 'F'
                || bytes[4] != '-') {
            throw PdfException.noPdf("The PDF program answered without a PDF.");
        }
        return bytes;
    }

    /** A warning as a result lists it: its code and message. */
    static ObjectNode warning(String code, String message) {
        ObjectNode warning = NODES.objectNode();
        warning.put("code", code);
        warning.put("message", message);
        return warning;
    }
}
