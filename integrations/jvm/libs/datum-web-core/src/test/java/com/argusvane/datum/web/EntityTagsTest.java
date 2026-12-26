package com.argusvane.datum.web;

import static org.assertj.core.api.Assertions.assertThat;

import org.junit.jupiter.api.Test;
import org.junit.jupiter.params.ParameterizedTest;
import org.junit.jupiter.params.provider.ValueSource;

/** The one reader of entity-tag headers (RFC 9110 section 8.8.3): If-None-Match compared weakly, If-Match strongly. */
class EntityTagsTest {

    private static final String HASH = "0123abcd";

    @Test
    void theHashIsQuoted() {
        assertThat(EntityTags.of(HASH)).isEqualTo("\"0123abcd\"");
    }

    @Test
    void ifNoneMatchMatchesAnyListedTagWeakOrStrongOrTheStar() {
        assertThat(EntityTags.matchesAny("\"x\", \"" + HASH + "\"", HASH)).isTrue();
        assertThat(EntityTags.matchesAny("W/\"" + HASH + "\"", HASH)).isTrue();
        assertThat(EntityTags.matchesAny("*", HASH)).isTrue();
        assertThat(EntityTags.matchesAny("\"x\", \"y\"", HASH)).isFalse();
        assertThat(EntityTags.matchesAny(null, HASH)).isFalse();
    }

    @Test
    void ifNoneMatchReadsACommaInsideQuotesAsPartOfTheTag() {
        assertThat(EntityTags.matchesAny("\"a\", \"d,e\"", "d,e")).isTrue();
        assertThat(EntityTags.matchesAny("\"d,e\"", "e")).isFalse();
        assertThat(EntityTags.matchesAny("  ", HASH)).isFalse();
    }

    @ParameterizedTest
    @ValueSource(strings = {"0123abcd", "'0123abcd'", "W/0123abcd", "\"0123abcd", "\"0123abcd\" x", "\"0123abcd\", x"})
    void anIfNoneMatchOutsideTheGrammarNamesNoCopy(String header) {
        assertThat(EntityTags.matchesAny(header, HASH)).isFalse();
    }

    @Test
    void ifMatchHoldsWithNoHeaderTheStarOrAStrongTagThatIsTheCurrentOne() {
        assertThat(EntityTags.preconditionHolds(null, HASH)).isTrue();
        assertThat(EntityTags.preconditionHolds("*", HASH)).isTrue();
        assertThat(EntityTags.preconditionHolds(" * ", HASH)).isTrue();
        assertThat(EntityTags.preconditionHolds("\"" + HASH + "\"", HASH)).isTrue();
        assertThat(EntityTags.preconditionHolds("\"stale\", \"" + HASH + "\"", HASH))
                .as("a list naming the current tag")
                .isTrue();
        assertThat(EntityTags.preconditionHolds("W/\"" + HASH + "\" ,, \"" + HASH + "\",", HASH))
                .as("a weak tag beside the strong one, and empty elements")
                .isTrue();
        assertThat(EntityTags.preconditionHolds("\"d,e\"", "d,e")).isTrue();
    }

    @ParameterizedTest
    @ValueSource(
            strings = {
                "",
                "  ",
                ",",
                "W/\"0123abcd\"",
                "w/\"0123abcd\"",
                "0123abcd",
                "'0123abcd'",
                "\"0123abcd",
                "\"0123abcd\" \"0123abcd\"",
                "\"0123abcd\", 0123abcd",
                "*, \"0123abcd\"",
                "\"stale\"",
                "\"stale\", \"other\"",
                "\"\""
            })
    void anIfMatchThatIsThereAndNamesNoCurrentStrongTagDoesNotHold(String header) {
        assertThat(EntityTags.preconditionHolds(header, HASH)).isFalse();
    }

    @Test
    void aQuotedStarIsAnOrdinaryTagNotTheWildcard() {
        assertThat(EntityTags.matchesAny("\"*\"", HASH)).isFalse();
        assertThat(EntityTags.preconditionHolds("\"*\"", HASH)).isFalse();
        assertThat(EntityTags.matchesAny("\"*\"", "*")).isTrue();
    }
}
