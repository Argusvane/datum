package com.argusvane.datum.ui.builder;

import com.argusvane.datum.core.DatumException;
import com.argusvane.datum.web.error.ErrorDetails;
import com.argusvane.datum.web.error.ErrorItem;
import com.argusvane.datum.web.error.HostMessages;
import java.util.ArrayList;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;

/**
 * A builder save that stored nothing, with the save routes' refusal body (endpoint catalog {@code saveForm},
 * {@code createForm}) in the shape the error mapper writes: {@code errors} lists one entry per finding (its code and a
 * sentence for the author, the sentence naming where it is), and {@code kernel} lists where each finding is ({@code code},
 * {@code where}), so a client reads codes from one list whichever side found the problem. A code {@link HostMessages}
 * has a sentence for ({@code definition.tooDeep}, {@code definition.id.mismatch}) is answered with that one.
 */
public class BuilderRefusedException extends DatumException implements ErrorDetails {

    private static final long serialVersionUID = 1L;

    private static final String CATALOG_INVALID = "catalog.invalid";

    private final transient List<DefinitionShape.Finding> findings;
    private final boolean kernelList;

    private BuilderRefusedException(
            String code,
            int status,
            String message,
            List<DefinitionShape.Finding> findings,
            boolean kernelList,
            Throwable cause) {
        super(code, status, message, cause);
        this.findings = List.copyOf(findings);
        this.kernelList = kernelList;
    }

    /** 422 {@code definition.refused}: the host's shape findings or the kernel's verdict, with the {@code kernel} list. */
    public static BuilderRefusedException refused(List<DefinitionShape.Finding> findings) {
        StringBuilder words = new StringBuilder();
        for (DefinitionShape.Finding finding : findings) {
            if (words.length() > 0) {
                words.append(' ');
            }
            words.append(finding.message());
            if (words.length() > 500) {
                break;
            }
        }
        return new BuilderRefusedException("definition.refused", 422, words.toString(), findings, true, null);
    }

    /** A refusal with one code and sentence. */
    public static BuilderRefusedException typed(
            String code, int status, String message, boolean kernelEntry, Throwable cause) {
        List<DefinitionShape.Finding> one = List.of(new DefinitionShape.Finding(code, "definition", message, null));
        return new BuilderRefusedException(code, status, message, one, kernelEntry, cause);
    }

    /**
     * 422 {@code catalog.invalid}: one entry per problem of the catalog, in TranslationCatalog's sentences. Each finding's
     * {@code where} is the JSON Pointer of the offence, the entry's {@code field}; empty for the whole catalog.
     */
    public static BuilderRefusedException catalog(List<DefinitionShape.Finding> problems) {
        List<String> sentences = new ArrayList<>();
        for (DefinitionShape.Finding problem : problems) {
            sentences.add(problem.message());
        }
        return new BuilderRefusedException(CATALOG_INVALID, 422, String.join(" ", sentences), problems, false, null);
    }

    /** The findings, in order. */
    public List<DefinitionShape.Finding> findings() {
        return findings;
    }

    @Override
    public List<ErrorItem> errorItems() {
        List<ErrorItem> items = new ArrayList<>();
        for (DefinitionShape.Finding finding : findings) {
            String field =
                    CATALOG_INVALID.equals(finding.code()) && !finding.where().isEmpty() ? finding.where() : null;
            String sentence = HostMessages.of(httpStatus(), finding.code());
            items.add(new ErrorItem(field, finding.code(), sentence != null ? sentence : finding.message()));
        }
        return items;
    }

    @Override
    public Map<String, Object> extraBody() {
        return kernelList ? Map.of("kernel", places(findings)) : Map.of();
    }

    /** Findings as the wire lists them beside their sentences: {@code {code, where}}, a finding with no place at the definition. */
    static List<Map<String, Object>> places(List<DefinitionShape.Finding> findings) {
        List<Map<String, Object>> places = new ArrayList<>();
        for (DefinitionShape.Finding finding : findings) {
            Map<String, Object> entry = new LinkedHashMap<>();
            entry.put("code", finding.code());
            entry.put("where", finding.where() == null || finding.where().isEmpty() ? "definition" : finding.where());
            places.add(entry);
        }
        return places;
    }
}
