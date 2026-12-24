package com.argusvane.datum.sandbox.protocol;

import com.argusvane.datum.core.canonical.CanonicalJson;
import com.argusvane.datum.sandbox.wasi.GuestRun;
import java.io.ByteArrayInputStream;
import java.io.InputStream;
import java.nio.ByteBuffer;
import java.util.LinkedHashMap;
import java.util.Map;
import java.util.Objects;
import org.jspecify.annotations.Nullable;

/**
 * A program file the runtime runs: its bytes, their sha256 and which program it is.
 *
 * <p>What the ABI gate proved must be what the guest reads. The bytes are read once,
 * copied in and
 * hashed at construction, and handed out only as copies or read-only views, so the hash can never drift from
 * what a runtime writes into {@code /app}. The ABI proof ({@link AbiProbe}) is kept against {@link #sha256()}.
 *
 * <p>A run loads its text, or, once {@link ProgramCompiler} has compiled it on the runtime it runs on, the compiled form
 * ({@link #compiled()}). Only the compiler can give a program one; two programs of the same text are equal either way.
 */
public final class Program {

    /** Which of the two programs. */
    public enum Kind {
        /** {@code datum-sandbox-program.js}: validation and the inspect ops. */
        SANDBOX("datum-sandbox-program.js"),
        /** {@code datum-pdf-program.js}: the PDF kernel. */
        PDF("datum-pdf-program.js");

        private final String fileName;

        Kind(String fileName) {
            this.fileName = fileName;
        }

        /** The file name under {@code /app} that {@code qjs -I} evaluates. */
        public String fileName() {
            return fileName;
        }

        /** The path the guest reads it from. */
        public String guestPath() {
            return "/app/" + fileName;
        }

        /** The compiled program's name under {@code /app}, in place of {@link #fileName()}. */
        String compiledName() {
            return fileName.substring(0, fileName.length() - ".js".length()) + ".bc";
        }

        /**
         * Which program a guest run holds under {@code /app} ({@link ProgramRunner#guestRun} puts one there, as
         * its text or compiled), or null for a run that holds neither: for a stand-in runtime that answers by program.
         */
        public static @Nullable Kind of(GuestRun run) {
            for (String name : run.appFiles().keySet()) {
                for (Kind kind : values()) {
                    if (kind.fileName.equals(name) || kind.compiledName().equals(name)) {
                        return kind;
                    }
                }
            }
            return null;
        }
    }

    private final Kind kind;
    private final byte[] bytes;
    private final String sha256;
    /** The bytecode {@link ProgramCompiler} got back from a run of its own, or null. */
    private final byte @Nullable [] bytecode;
    /** Why the runs load the text, for {@link #form()}. */
    private final String whyText;

    /**
     * Copies the bytes and computes their sha256. A {@code sha256} given by the caller must match the bytes
     * (a manifest's digest, say), else the program is refused: the file is not the one that was published.
     *
     * @param kind which program: it decides the file name the guest reads ({@link Kind#fileName()})
     * @param bytes the program text, UTF-8
     * @param sha256 the hex sha256 the bytes must have, or null to compute it only
     */
    public Program(Kind kind, byte[] bytes, @Nullable String sha256) {
        this.kind = Objects.requireNonNull(kind, "kind");
        this.bytes = Objects.requireNonNull(bytes, "bytes").clone();
        String actual = digest(this.bytes);
        if (sha256 != null && !sha256.equalsIgnoreCase(actual)) {
            throw new IllegalArgumentException(
                    "The " + kind.fileName() + " bytes do not match the sha256 given for them.");
        }
        this.sha256 = actual;
        this.bytecode = null;
        this.whyText = "not compiled";
    }

    private Program(Program text, byte @Nullable [] bytecode, String whyText) {
        this.kind = text.kind;
        this.bytes = text.bytes;
        this.sha256 = text.sha256;
        this.bytecode = bytecode;
        this.whyText = whyText;
    }

    /** A program from its bytes; the sha256 is computed. */
    public static Program of(Kind kind, byte[] bytes) {
        return new Program(kind, bytes, null);
    }

    /** This program with the bytecode a run of {@link ProgramCompiler} made of its text. Only the compiler calls it. */
    Program compiledTo(byte[] made) {
        return new Program(this, made, "");
    }

    /** This program run as its text, with the reason {@link #form()} gives. */
    Program onText(String why) {
        return new Program(this, null, why);
    }

    /** Which program. */
    public Kind kind() {
        return kind;
    }

    /** A copy of the text's bytes. */
    public byte[] bytes() {
        return bytes.clone();
    }

    /** The lowercase hex sha256 of the text's bytes, computed here. */
    public String sha256() {
        return sha256;
    }

    /** Whether the runs load the compiled form. */
    public boolean compiled() {
        return bytecode != null;
    }

    /** How the runs load the program, for the status and the report: {@code compiled}, or {@code text} with the reason. */
    public String form() {
        return bytecode != null ? "compiled" : "text (" + whyText + ")";
    }

    /** The bytes a run reads the program from: the compiled form's, or the text's. */
    public int loadedSize() {
        return bytecode != null ? bytecode.length : bytes.length;
    }

    /** What a run finds under {@code /app} for this program, by name: read-only views, never copies that could drift. */
    Map<String, ByteBuffer> appFiles() {
        Map<String, ByteBuffer> files = new LinkedHashMap<>();
        if (bytecode == null) {
            files.put(kind.fileName(), buffer());
        } else {
            files.put(kind.compiledName(), ByteBuffer.wrap(bytecode).asReadOnlyBuffer());
            files.put(ProgramCompiler.LOADER, ByteBuffer.wrap(ProgramCompiler.loadScript(kind)));
        }
        return files;
    }

    /** A read-only view of the text's bytes, for a runtime that copies them into its file system. */
    public ByteBuffer buffer() {
        return ByteBuffer.wrap(bytes).asReadOnlyBuffer();
    }

    /** A stream over the text's bytes. */
    public InputStream open() {
        return new ByteArrayInputStream(bytes);
    }

    /** The text's size in bytes. */
    public int size() {
        return bytes.length;
    }

    @Override
    public boolean equals(Object other) {
        return other instanceof Program that && kind == that.kind && sha256.equals(that.sha256);
    }

    @Override
    public int hashCode() {
        return Objects.hash(kind, sha256);
    }

    @Override
    public String toString() {
        return "Program[" + kind.fileName() + ", " + bytes.length + " bytes, sha256=" + sha256 + ", " + form() + "]";
    }

    static String digest(byte[] bytes) {
        return CanonicalJson.sha256Hex(bytes);
    }
}
