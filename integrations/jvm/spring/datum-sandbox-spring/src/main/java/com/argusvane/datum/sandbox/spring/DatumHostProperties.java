package com.argusvane.datum.sandbox.spring;

import com.argusvane.datum.sandbox.runtime.SandboxSettings;
import java.util.Locale;
import org.springframework.boot.context.properties.ConfigurationProperties;
import org.springframework.boot.context.properties.bind.DefaultValue;

/**
 * {@code datum.host.*}: the sandbox-side host options, the keys the host sets on every validation context.
 * Element attributes (theme, features, locale) are the application's, not these.
 *
 * <p>The Spring binding of {@link SandboxSettings.Host}, which {@link #applyTo} sets on the settings builder. Every word is an enum, so a value
 * the program does not read stops the start with Spring's own binding failure naming the property; the zone stays
 * a string, read by {@link SandboxSettings.Host} (which names {@code datum.host.time-zone}), so an empty value is the JVM's zone as the library documents (framework-first). The enums bind relaxed, as any Boot enum:
 * {@code Reject}, {@code REJECT} and {@code reject} are one word.
 *
 * @param formulaErrors What a formula that cannot be evaluated does: {@code fail} (the default) or {@code warn}.
 * @param riskyPatterns A regular expression that repeats a repeat: {@code refuse} (the default) or {@code allow}.
 * @param timeZone The time zone {@code today()} and the clock-dependent rules read, a zone id such as
 *     America/Toronto; unset is the JVM's default.
 * @param unknownFields An answer the form has no component for: {@code strip} (the default), {@code keep} or
 *     {@code reject}.
 * @param logLevel How much of a run's log the program keeps and the host relays: off, error, warn, info, debug.
 * @param lockedAnswers An answer on a disabled or read-only component that is not its default: {@code refuse} (the
 *     default) or {@code reset}.
 * @param rowsCap The most rows a data grid or a repeating section may hold: a whole number from 1 to
 *     9007199254740991. Unset is the program's default, 500. Set the page's {@code rows-cap} to the same number.
 */
@ConfigurationProperties(prefix = "datum.host")
public record DatumHostProperties(
        @DefaultValue("fail") FormulaErrors formulaErrors,
        @DefaultValue("refuse") RiskyPatterns riskyPatterns,
        String timeZone,
        @DefaultValue("strip") UnknownFields unknownFields,
        @DefaultValue("warn") LogLevel logLevel,
        @DefaultValue("refuse") LockedAnswers lockedAnswers,
        Long rowsCap) {

    /** These properties set on the settings builder, which names a word it does not read. */
    public SandboxSettings.Builder applyTo(SandboxSettings.Builder settings) {
        return settings.formulaErrors(word(formulaErrors))
                .riskyPatterns(word(riskyPatterns))
                .timeZone(timeZone)
                .unknownFields(word(unknownFields))
                .logLevel(word(logLevel))
                .lockedAnswers(word(lockedAnswers))
                .rowsCap(rowsCap);
    }

    private static String word(Enum<?> value) {
        return value == null ? null : value.name().toLowerCase(Locale.ROOT);
    }

    /** What a formula that cannot be evaluated does. */
    public enum FormulaErrors {
        /** The default: the run fails. */
        FAIL,
        /** The formula's value is empty and the run goes on. */
        WARN
    }

    /** What a regular expression that repeats a repeat does. */
    public enum RiskyPatterns {
        /** The default: the pattern is refused. */
        REFUSE,
        /** The pattern runs. */
        ALLOW
    }

    /** What an answer the form has no component for does. */
    public enum UnknownFields {
        /** The default: the answer is dropped. */
        STRIP,
        /** The answer is kept. */
        KEEP,
        /** The submission is refused. */
        REJECT
    }

    /** What an answer on a disabled or read-only component that is not its default does. */
    public enum LockedAnswers {
        /** The default: the submission is refused. */
        REFUSE,
        /** The default is put back and the rest is judged. */
        RESET
    }

    /** How much of a run's log the program keeps. */
    public enum LogLevel {
        OFF,
        ERROR,
        WARN,
        INFO,
        DEBUG
    }
}
