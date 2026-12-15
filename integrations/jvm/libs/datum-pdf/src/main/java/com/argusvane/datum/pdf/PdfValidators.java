package com.argusvane.datum.pdf;

import com.argusvane.datum.core.hooks.HookFindings;
import com.argusvane.datum.core.hooks.HookProblem;
import com.argusvane.datum.core.hooks.HookRefusedException;
import java.util.ArrayList;
import java.util.List;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import tools.jackson.databind.node.ObjectNode;

/**
 * The application's {@link PdfResultValidator}s over a produced PDF: every one, in order; their errors refuse
 * ({@code HookRefusedException} INVALID, the first error's code), their warnings are added after the program's. An
 * issued PDF is judged before any seal, so a refused PDF costs no signature.
 */
final class PdfValidators {

    /** The service's logger, which operators already filter on. */
    private static final Logger LOG = LoggerFactory.getLogger(PdfService.class);

    private final List<PdfResultValidator> validators;

    PdfValidators(List<PdfResultValidator> validators) {
        this.validators = validators;
    }

    /** The result judged; with no validator it is returned as it is. */
    PdfResult validated(PdfResult result, String op, String formKey, boolean toBeSealed) {
        if (validators.isEmpty()) {
            return result;
        }
        PdfResultCandidate candidate = new PdfResultCandidate(op, formKey, result, toBeSealed);
        List<HookProblem> errors = new ArrayList<>();
        List<HookProblem> found = new ArrayList<>();
        for (PdfResultValidator validator : validators) {
            HookFindings findings = validator.validate(candidate);
            if (findings == null) {
                throw new IllegalStateException(
                        "A PdfResultValidator answered null; answer HookFindings.NONE to let the PDF go.");
            }
            errors.addAll(findings.errors());
            found.addAll(findings.warnings());
        }
        if (!errors.isEmpty()) {
            LOG.info(
                    "Datum PDF: a {} PDF of {} was refused by the application's validators ({}).",
                    op,
                    formKey == null ? "a form" : formKey,
                    errors.get(0).code());
            throw HookRefusedException.invalid(errors);
        }
        if (found.isEmpty()) {
            return result;
        }
        List<ObjectNode> warnings = new ArrayList<>(result.warnings());
        for (HookProblem problem : found) {
            ObjectNode warning = PdfCalls.warning(problem.code(), problem.message() == null ? "" : problem.message());
            if (problem.field() != null) {
                warning.put("field", problem.field());
            }
            warnings.add(warning);
        }
        return result.withWarnings(warnings);
    }
}
