package com.argusvane.datum.sandbox.protocol;

/**
 * The PDF program ABI this host needs.
 *
 * <p>A program of the same major version answers ({@code pdfAbiCompatible} in
 * {@code engine/form-engine/render/pdf/pdf-abi.ts}); the host also needs at least {@link #MIN}. The program it
 * ships may report a later minor ({@code PDF_ABI_VERSION}), which the host's requests need not name.
 */
public final class PdfAbi {

    /** The ABI the host's requests name, and the oldest program it works with. */
    public static final String MIN = "1.0.0";

    private PdfAbi() {}

    /**
     * Whether the host works with a PDF program that reports this ABI: the same major version as {@link #MIN},
     * and not older than it ({@code pdfAbiCompatible} and the host's floor).
     */
    public static boolean speaks(String abi) {
        if (abi == null) {
            return false;
        }
        int[] version = Versions.parse(abi);
        int[] min = Versions.parse(MIN);
        if (version == null || min == null) {
            return false;
        }
        return version[0] == min[0] && Versions.compare(version, min) >= 0;
    }
}
