package com.argusvane.datum.pdf;

import com.argusvane.datum.core.ProgramUnavailableException;

/**
 * PDFs cannot be made on this server now: the runtime is down, the PDF program is missing or did not prove its ABI,
 * or the engine cannot run it here ({@code DatumSandbox.canRunPdf} is false, as on Endive's JVM bytecode fallback: the
 * PDF program needs a native runner), or the PDF is to be sealed and the server has no signing key. 503 {@code server.unavailable}, as datum-core's
 * {@link ProgramUnavailableException} it extends (endpoint catalog: the PDF routes' 503).
 */
public class PdfUnavailableException extends ProgramUnavailableException {

    private static final long serialVersionUID = 1L;

    /** The words for a PDF to be sealed on a server that has no key; for the log, never a response. */
    static final String NO_KEY = "This server has no PDF signing key (datum.pdf.signing.*).";

    public PdfUnavailableException(String message) {
        super(message);
    }

    public PdfUnavailableException(String message, Throwable cause) {
        super(message, cause);
    }
}
