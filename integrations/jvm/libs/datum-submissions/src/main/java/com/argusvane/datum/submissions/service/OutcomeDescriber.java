package com.argusvane.datum.submissions.service;

import com.argusvane.datum.core.canonical.CanonicalJson;
import com.argusvane.datum.sandbox.protocol.SandboxResult;
import com.argusvane.datum.submissions.service.SubmissionReader.Read;
import com.argusvane.datum.submissions.spi.SignatureVerdict;
import com.argusvane.datum.submissions.spi.SubmissionError;
import java.nio.charset.StandardCharsets;
import java.security.MessageDigest;
import java.util.ArrayList;
import java.util.List;
import java.util.regex.Pattern;
import org.jspecify.annotations.Nullable;
import tools.jackson.databind.JsonNode;
import tools.jackson.databind.node.ArrayNode;
import tools.jackson.databind.node.JsonNodeFactory;
import tools.jackson.databind.node.ObjectNode;

/**
 * What a sandbox run's outcome says, read the one way the service trusts it: the canonical document, its digest and
 * the value index a record is stored, signed and printed under (from the program or not at all), the findings, the id
 * lists and the run log; and the dry run's report, built from what a delivery's judgement gathered.
 */
final class OutcomeDescriber {

    private static final Pattern SHA256 = Pattern.compile("^[0-9a-f]{64}$");

    private static final JsonNodeFactory NODES = JsonNodeFactory.instance;

    private OutcomeDescriber() {}

    /** What an outcome says of the document and the values, or why it cannot be used. */
    record Described(
            @Nullable String canonical,
            @Nullable String digest,
            @Nullable ArrayNode index,
            @Nullable String problem) {

        static Described problem(String why) {
            return new Described(null, null, null, why);
        }
    }

    /** What a delivery's judgement gathered, for the dry run's report; filled in step by step, so a refusal reports what was reached. */
    static final class Judgement {
        @Nullable
        ObjectNode context;

        List<String> ruleIds = List.of();

        @Nullable
        SandboxResult result;

        @Nullable
        ObjectNode sanitized;

        @Nullable
        String canonical;

        @Nullable
        String digest;

        @Nullable
        SignatureVerdict signature;
    }

    /**
     * The canonical text of the document sent and its digest (the SHA-256 of that text), and, when the run kept values,
     * their index rows {@code {path, delta, value}}. What a record is stored, signed and printed under comes
     * from the program or not at all.
     */
    static Described described(JsonNode outcome, boolean values) {
        JsonNode canonical = outcome.get("canonical");
        JsonNode digest = outcome.get("digest");
        if (canonical == null || !canonical.isString() || digest == null || !digest.isString()) {
            return Described.problem("The sandbox program returned no canonical document or digest.");
        }
        String text = canonical.stringValue();
        String sum = digest.stringValue();
        if (!SHA256.matcher(sum).matches()
                || !MessageDigest.isEqual(
                        CanonicalJson.sha256Hex(text).getBytes(StandardCharsets.US_ASCII),
                        sum.getBytes(StandardCharsets.US_ASCII))) {
            return Described.problem(
                    "The digest the sandbox program returned is not the SHA-256 of the canonical document it returned.");
        }
        ArrayNode index = null;
        if (values) {
            JsonNode rows = outcome.get("index");
            if (rows == null || !rows.isArray()) {
                return Described.problem("The sandbox program returned values without their index.");
            }
            index = NODES.arrayNode();
            for (JsonNode row : rows) {
                if (!row.isObject()
                        || !row.path("path").isString()
                        || !row.path("delta").isString()
                        || !row.has("value")) {
                    return Described.problem(
                            "The value index the sandbox program returned has a row that is not {path, delta, value}.");
                }
                ObjectNode copy = index.addObject();
                copy.set("path", row.get("path"));
                copy.set("delta", row.get("delta"));
                copy.set("value", row.get("value").deepCopy());
            }
        }
        return new Described(text, sum, index, null);
    }

    /** The outcome's errors as findings. */
    static List<SubmissionError> plainErrors(JsonNode errors) {
        List<SubmissionError> out = new ArrayList<>();
        if (!errors.isArray()) {
            return out;
        }
        for (JsonNode error : errors) {
            if (!error.isObject()) {
                out.add(SubmissionError.error(null, "error", null));
                continue;
            }
            JsonNode component = error.get("componentId");
            String field =
                    component == null || component.isNull() || component.isContainer() ? null : component.asString();
            JsonNode code = error.get("code");
            String codeText = code == null || code.isNull() || code.isContainer() ? "error" : code.asString();
            out.add(new SubmissionError(
                    field,
                    codeText,
                    text(error, "message"),
                    text(error, "severity"),
                    text(error, "stage"),
                    text(error, "source")));
        }
        return out;
    }

    private static @Nullable String text(JsonNode object, String key) {
        JsonNode value = object.get(key);
        return value != null && value.isString() ? value.stringValue() : null;
    }

    /** Whether any finding blocks: severity {@code error}, which is what none means. */
    static boolean blocks(List<SubmissionError> errors) {
        for (SubmissionError error : errors) {
            if (error.blocks()) {
                return true;
            }
        }
        return false;
    }

    /** The outcome's id list under {@code key} (strings only, in the program's order); empty when absent. */
    static List<String> ids(JsonNode outcome, String key) {
        JsonNode list = outcome.get(key);
        List<String> out = new ArrayList<>();
        if (list != null && list.isArray()) {
            for (JsonNode id : list) {
                if (id.isString()) {
                    out.add(id.stringValue());
                }
            }
        }
        return out;
    }

    /** The outcome's run log, a copy; empty when absent. */
    static ArrayNode logsOf(JsonNode outcome) {
        JsonNode logs = outcome.get("logs");
        return logs != null && logs.isArray() ? ((ArrayNode) logs).deepCopy() : NODES.arrayNode();
    }

    /** The dry run's report: what the dry-run route answers, reduced to what this host knows. */
    static ObjectNode report(
            Read read, Judgement judged, String outcome, @Nullable String stage, List<SubmissionError> errors) {
        ObjectNode report = NODES.objectNode();
        report.put("outcome", outcome);
        report.put("stage", stage);
        ArrayNode list = report.putArray("errors");
        for (SubmissionError error : errors) {
            ObjectNode entry = list.addObject();
            entry.put("field", error.field());
            entry.put("code", error.code());
            entry.put("message", error.message());
            entry.put("severity", error.severity() == null ? "error" : error.severity());
            entry.put("stage", error.stage());
            entry.put("source", error.source());
        }
        report.set("sent", read.values().deepCopy());
        ObjectNode outcomeNode = judged.result == null ? null : judged.result.outcome();
        report.set("values", judged.sanitized == null ? NODES.nullNode() : judged.sanitized.deepCopy());
        for (String key : List.of("clientDerived", "clockDependent", "serverRules", "visibilitySkipped")) {
            ArrayNode ids = report.putArray(key);
            if (outcomeNode != null) {
                ids(outcomeNode, key).forEach(ids::add);
            }
        }
        report.put("document", judged.canonical);
        report.put("digest", judged.digest);
        report.set("logs", outcomeNode == null ? NODES.arrayNode() : logsOf(outcomeNode));
        if (judged.context != null) {
            ObjectNode run = report.putObject("sandbox");
            if (judged.result != null) {
                run.put("elapsedMs", Math.round(judged.result.elapsedMs() * 10.0) / 10.0);
            }
            ArrayNode rules = run.putArray("rules");
            judged.ruleIds.forEach(rules::add);
            run.set(
                    "unknownFields",
                    judged.context.path("unknownFields").isString()
                            ? judged.context.get("unknownFields")
                            : NODES.nullNode());
            run.set(
                    "logLevel",
                    judged.context.path("logLevel").isString() ? judged.context.get("logLevel") : NODES.nullNode());
        } else {
            report.putNull("sandbox");
        }
        if (judged.signature != null) {
            ObjectNode signature = report.putObject("signature");
            signature.put("status", judged.signature.status().wire());
            ArrayNode found = signature.putArray("errors");
            for (SubmissionError error : judged.signature.errors()) {
                ObjectNode entry = found.addObject();
                entry.put("field", error.field());
                entry.put("code", error.code());
                if (error.message() != null) {
                    entry.put("message", error.message());
                }
            }
        } else {
            report.putNull("signature");
        }
        return report;
    }
}
