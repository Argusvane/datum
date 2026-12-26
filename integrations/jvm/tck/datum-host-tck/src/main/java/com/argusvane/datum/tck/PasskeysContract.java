package com.argusvane.datum.tck;

import static org.assertj.core.api.Assertions.assertThat;
import static org.junit.jupiter.api.Assumptions.assumeFalse;
import static org.junit.jupiter.api.Assumptions.assumeTrue;

import java.nio.charset.StandardCharsets;
import java.time.Instant;
import java.time.temporal.ChronoUnit;
import java.util.List;
import java.util.Map;
import org.junit.jupiter.api.Order;
import org.junit.jupiter.api.Test;
import tools.jackson.databind.JsonNode;
import tools.jackson.databind.node.ArrayNode;
import tools.jackson.databind.node.ObjectNode;

/**
 * The passkey endpoints' wire contract, without an authenticator: the signing block a page reads, who may ask for a
 * registration challenge, the challenge's shape, the order of the register refusals (400 {@code passkey.bad_request},
 * 400 {@code passkey.challenge} for a token never issued, 422 {@code passkey.invalid} for a credential that does not
 * verify, then the token is spent), a person's own list, 404 for a passkey that is not theirs, what each context of
 * a challenge asks, what a token is bound to, 503 where passkeys are not set up, and what a form asks of the signature on
 * a delivery (one, over the form's scope and statement, by a passkey the host knows). The host names a
 * form that asks for a signature ({@link HostTarget#signingForm()}) and makes requests as {@link HostTarget.Who#PERSON}
 * and {@link HostTarget.Who#OTHER_PERSON}. The full ceremony with a software authenticator (register, sign, replay,
 * revoke) stays in the Spring passkeys example, which also implements this contract.
 */
public interface PasskeysContract extends HostContract {

    /** A credential id no host has stored. */
    String PASSKEY_ID = "AAAAAAAAAAAAAAAAAAAAAA";

    /** The key of a form no host has. */
    String NO_SUCH_FORM = "datum-tck-no-such-form";

    private String path(String rest) {
        return target().webAuthnPath() + rest;
    }

    private Reply post(String rest, String json, HostTarget.Who who) {
        return http().send(
                        "POST",
                        path(rest),
                        "application/json",
                        json.getBytes(StandardCharsets.UTF_8),
                        who,
                        Map.of("Accept", "application/json"));
    }

    private String form() {
        assumeTrue(target().signingForm() != null, "the host names no form that asks for a passkey signature");
        return target().signingForm();
    }

    private String challengeBody() {
        return "{\"form\":\"" + form() + "\",\"context\":\"submit\"}";
    }

    private Reply get(String rest, HostTarget.Who who) {
        return http().get(path(rest), who, Map.of("Accept", "application/json"));
    }

    /** The signing block the page reads, as the visitor or the person. */
    private JsonNode signingBlock(HostTarget.Who who) {
        Reply page = get("/passkeys?form=" + form(), who);
        assertThat(page.status()).as(page.toString()).isEqualTo(200);
        return page.json().path("signing");
    }

    /** The signing block of a host with passkeys set up; the case is skipped on a host without. */
    private JsonNode readyBlock() {
        JsonNode signing = signingBlock(HostTarget.Who.VISITOR);
        assumeTrue(signing.path("ready").asBoolean(), "passkeys are not set up on this host");
        return signing;
    }

    /** A challenge or registration that is refused with this status and code. */
    private Reply refused(String rest, String json, HostTarget.Who who, int status, String code) {
        Reply reply = post(rest, json, who);
        assertThat(reply.status()).as(who + " " + json + " " + reply).isEqualTo(status);
        assertThat(reply.code()).as(who + " " + json).isEqualTo(code);
        return reply;
    }

    /** {@code {form?, context?}} with the members that are not null. */
    private static String body(String form, String context) {
        ObjectNode body = TckFixtures.JSON.createObjectNode();
        if (form != null) {
            body.put("form", form);
        }
        if (context != null) {
            body.put("context", context);
        }
        return body.toString();
    }

    private static ObjectNode forgedCredential(ObjectNode posted) {
        ObjectNode credential = posted.putObject("credential");
        credential.put("id", PASSKEY_ID);
        credential.putObject("response").put("clientDataJSON", "e30").put("attestationObject", "oA");
        return posted;
    }

    @Test
    @Order(1601)
    default void aPageReadsTheSigningBlockAndAVisitorHasNoPasskeys() {
        Reply page = http().send(
                        "GET",
                        path("/passkeys?form=" + form()),
                        null,
                        null,
                        HostTarget.Who.VISITOR,
                        Map.of("Accept", "application/json"));
        assertThat(page.status()).as(page.toString()).isEqualTo(200);
        JsonNode body = page.json();
        assertThat(body.path("passkeys").isArray()).as(body.toString()).isTrue();
        assertThat(body.path("passkeys")).isEmpty();
        JsonNode signing = body.path("signing");
        assertThat(signing.path("mode").asString()).as(signing.toString()).isIn("required", "optional");
        for (String member : new String[] {"scope", "placement", "userVerification", "unavailable", "rpId"}) {
            assertThat(signing.path(member).isString())
                    .as(member + " in " + signing)
                    .isTrue();
        }
        for (String member : new String[] {"ready", "register", "signIn", "signedIn"}) {
            assertThat(signing.path(member).isBoolean())
                    .as(member + " in " + signing)
                    .isTrue();
        }
        assertThat(signing.path("signedIn").asBoolean())
                .as("a visitor's signedIn")
                .isFalse();
        JsonNode own = signingBlock(HostTarget.Who.PERSON);
        assertThat(own.path("signedIn").asBoolean()).as("a person's signedIn").isTrue();
        assertThat(own.path("signIn").asBoolean()).as("a person's signIn").isFalse();
    }

    @Test
    @Order(1602)
    default void aVisitorMayAskForAChallengeOnlyWhereSigningNeedsNoSignIn() {
        JsonNode signing = readyBlock();
        Reply anonymous = post("/challenge", challengeBody(), HostTarget.Who.VISITOR);
        if (signing.path("signIn").asBoolean()) {
            assertThat(anonymous.status()).as(anonymous.toString()).isEqualTo(403);
            assertThat(anonymous.code()).isEqualTo("signing.sign_in");
        } else {
            assertThat(anonymous.status()).as(anonymous.toString()).isEqualTo(200);
        }
        Reply wrongType = http().send(
                        "POST",
                        path("/challenge"),
                        "text/plain",
                        challengeBody().getBytes(StandardCharsets.UTF_8),
                        HostTarget.Who.PERSON,
                        Map.of());
        assertThat(wrongType.status()).as(wrongType.toString()).isEqualTo(415);
    }

    @Test
    @Order(1603)
    default void aSignedInPersonGetsAChallengeAndTheRegisterRefusalsComeInOrder() {
        readyBlock();
        Reply challenge = post("/challenge", challengeBody(), HostTarget.Who.PERSON);
        assertThat(challenge.status()).as(challenge.toString()).isEqualTo(200);
        JsonNode options = challenge.json();
        for (String member :
                new String[] {"challenge", "token", "expires", "userVerification", "residentKey", "attestation"}) {
            assertThat(options.path(member).asString())
                    .as(member + " in " + options)
                    .isNotBlank();
        }
        assertThat(options.path("rp").path("id").asString()).isNotBlank();
        assertThat(options.path("user").path("id").asString()).isNotBlank();
        assertThat(options.path("excludeCredentials").isArray())
                .as("excludeCredentials in " + options)
                .isTrue();
        assertThat(options.path("pubKeyCredParams")).isNotEmpty();

        Reply unreadable = post(
                "/register",
                "{\"form\":\"" + form() + "\",\"context\":\"submit\",\"token\":\"x\"}",
                HostTarget.Who.PERSON);
        assertThat(unreadable.status()).as(unreadable.toString()).isEqualTo(400);
        assertThat(unreadable.code()).isEqualTo("passkey.bad_request");

        ObjectNode posted = TckFixtures.JSON.createObjectNode();
        posted.put("form", form());
        posted.put("context", "submit");
        forgedCredential(posted);
        posted.put("token", "never-issued");
        Reply notIssued = post("/register", posted.toString(), HostTarget.Who.PERSON);
        assertThat(notIssued.status()).as(notIssued.toString()).isEqualTo(400);
        assertThat(notIssued.code()).isEqualTo("passkey.challenge");

        posted.put("token", options.path("token").asString());
        Reply forged = post("/register", posted.toString(), HostTarget.Who.PERSON);
        assertThat(forged.status()).as(forged.toString()).isEqualTo(422);
        assertThat(forged.code()).isEqualTo("passkey.invalid");
        Reply again = post("/register", posted.toString(), HostTarget.Who.PERSON);
        assertThat(again.status()).as("the token is single-use: " + again).isEqualTo(400);
        assertThat(again.code()).isEqualTo("passkey.challenge");
    }

    @Test
    @Order(1604)
    default void aPersonsListIsTheirsAndAnotherPersonsPasskeyIsNotFound() {
        Reply mine = http().send(
                        "GET",
                        path("/passkeys"),
                        null,
                        null,
                        HostTarget.Who.PERSON,
                        Map.of("Accept", "application/json"));
        assertThat(mine.status()).as(mine.toString()).isEqualTo(200);
        assertThat(mine.json().path("passkeys").isArray()).isTrue();
        Reply none = get("/passkeys", HostTarget.Who.VISITOR);
        assertThat(none.status()).as(none.toString()).isEqualTo(200);
        assertThat(none.json().path("passkeys").toString()).isEqualTo("[]");
        http().head(path("/passkeys")).assertHeadRefused("a visitor's list");
        String route = path("/passkeys/" + PASSKEY_ID);
        Map<String, String> accept = Map.of("Accept", "application/json");
        for (Reply reply : List.of(
                http().send("DELETE", route, null, null, HostTarget.Who.OTHER_PERSON, accept),
                http().send("DELETE", route, null, null, HostTarget.Who.VISITOR, accept),
                http().send("POST", route + "/check-challenge", null, null, HostTarget.Who.OTHER_PERSON, accept),
                post("/passkeys/" + PASSKEY_ID + "/check", "{}", HostTarget.Who.OTHER_PERSON))) {
            assertThat(reply.status()).as(reply.toString()).isEqualTo(404);
            assertThat(reply.code()).as(reply.toString()).isEqualTo("passkey.notFound");
        }
    }

    @Test
    @Order(1605)
    default void aBodyOfAnotherShapeIs400AndAFormThatIsNotSignedIs404() {
        String form = form();
        readyBlock();
        for (String body :
                new String[] {"[]", "{\"form\":7}", "{\"form\":\"" + form + "\",\"context\":7}", body(null, "submit")
                }) {
            refused("/challenge", body, HostTarget.Who.PERSON, 400, "passkey.bad_request");
        }
        Reply large = post(
                "/challenge",
                "{\"form\":\"" + form + "\",\"label\":\"" + "x".repeat(65536) + "\"}",
                HostTarget.Who.PERSON);
        assertThat(large.status()).as("a body over 64 KiB: " + large.status()).isEqualTo(413);
        assertThat(large.code()).isEqualTo("bad_document");
        refused("/challenge", body("a/b", null), HostTarget.Who.PERSON, 404, "form.notFound");
        refused("/challenge", body(NO_SUCH_FORM, null), HostTarget.Who.PERSON, 404, "signing.off");
        for (Map.Entry<String, String> asked :
                Map.of("a%2Fb", "form.notFound", NO_SUCH_FORM, "signing.off").entrySet()) {
            Reply read = get("/passkeys?form=" + asked.getKey(), HostTarget.Who.PERSON);
            assertThat(read.status()).as(asked.getKey() + " " + read).isEqualTo(404);
            assertThat(read.code()).as(asked.getKey()).isEqualTo(asked.getValue());
        }
    }

    @Test
    @Order(1606)
    default void theContextSaysWhoMayMakeAPasskeyAndHasADefault() {
        String form = form();
        JsonNode signing = readyBlock();
        for (String named : new String[] {"tck", "account"}) {
            refused("/challenge", body(form, named), HostTarget.Who.PERSON, 403, "signing.context");
        }
        refused("/challenge", body(form, "test"), HostTarget.Who.OTHER_PERSON, 403, "signing.context");
        refused("/challenge", body(null, null), HostTarget.Who.VISITOR, 403, "signing.sign_in");
        for (String named : new String[] {null, "account"}) {
            Reply made = post("/challenge", body(null, named), HostTarget.Who.PERSON);
            assertThat(made.status()).as(named + " " + made).isEqualTo(200);
        }
        for (String named : new String[] {null, "amend"}) {
            if (signing.path("register").asBoolean()) {
                Reply made = post("/challenge", body(form, named), HostTarget.Who.PERSON);
                assertThat(made.status()).as(named + " " + made).isEqualTo(200);
            } else {
                refused("/challenge", body(form, named), HostTarget.Who.PERSON, 403, "signing.register_off");
            }
        }
    }

    @Test
    @Order(1607)
    default void aTokenServesOnlyThePersonAndThePlaceItWasIssuedFor() {
        String form = form();
        JsonNode signing = readyBlock();
        refuseToken(null, null, null, HostTarget.Who.OTHER_PERSON);
        if (signing.path("register").asBoolean()) {
            refuseToken(null, form, null, HostTarget.Who.PERSON);
            refuseToken(form, null, null, HostTarget.Who.PERSON);
            refuseToken(form, form, "amend", HostTarget.Who.PERSON);
        }
    }

    /**
     * A token the person was issued for {@code issuedFor} is refused at {@code usedAt} (a form, or null: the account) with
     * this context (null: the default, which is also what the token was issued with).
     */
    private void refuseToken(String issuedFor, String usedAt, String context, HostTarget.Who who) {
        Reply issued = post("/challenge", body(issuedFor, null), HostTarget.Who.PERSON);
        assertThat(issued.status()).as(issued.toString()).isEqualTo(200);
        ObjectNode posted = forgedCredential(TckFixtures.JSON.createObjectNode());
        posted.put("token", issued.json().path("token").asString());
        if (usedAt != null) {
            posted.put("form", usedAt);
        }
        if (context != null) {
            posted.put("context", context);
        }
        refused("/register", posted.toString(), who, 400, "passkey.challenge");
    }

    @Test
    @Order(1608)
    default void aHostWithoutPasskeysSetUpSaysSoBeforeItAsksWhoTheCallerIs() {
        String form = form();
        assumeFalse(signingBlock(HostTarget.Who.VISITOR).path("ready").asBoolean(), "passkeys are set up on this host");
        for (HostTarget.Who who : new HostTarget.Who[] {HostTarget.Who.PERSON, HostTarget.Who.VISITOR}) {
            for (String rest : new String[] {"/challenge", "/register"}) {
                for (String body : new String[] {body(form, "submit"), body(null, null)}) {
                    Reply reply = refused(rest, body, who, 503, "signing.not_set_up");
                    assertThat(reply.header("Retry-After")).as(reply.toString()).isEmpty();
                }
            }
        }
        refused("/challenge", body(NO_SUCH_FORM, null), HostTarget.Who.PERSON, 404, "signing.off");
    }

    /**
     * What a form asks of the signature on a delivery, in the order a host asks it: the answers first, then that there is
     * one, that it covers the form's scope and statement, and that the host knows its passkey. It needs a signing form
     * whose answers the kit knows, {@link TckFixtures#FORM_B}, and the submissions and validate routes on.
     */
    @Test
    @Order(1609)
    default void aFormTakesOneSignatureOverItsOwnScopeAndStatement() {
        assumeTrue(TckFixtures.FORM_B.equals(form()), "the signing form is not the kit's " + TckFixtures.FORM_B);
        JsonNode signing = readyBlock();
        String scope = signing.path("scope").asString();
        String statement = signing.path("statement").asString();
        ObjectNode own = assertion(scope, statement);
        ObjectNode stale = assertion("values".equals(scope) ? "envelope" : "values", statement);

        ObjectNode check = TckFixtures.JSON.createObjectNode().put("scope", "journey");
        check.set("document", signed("CTL-01", stale));
        Reply unsigned = deliver(signed("CTL-01"));
        Reply verdict = send("/submissions/validate", check);
        assumeFalse(isRouteOff(unsigned), "the submissions route is off");
        assumeFalse(isRouteOff(verdict), "the validate route is off");
        if ("required".equals(signing.path("mode").asString())) {
            unsigned.assertRefused(422, "signature.required", "unsigned");
        } else {
            assertThat(unsigned.status()).as("unsigned: " + unsigned).isEqualTo(200);
        }
        deliver(signed("CTL-01", own)).assertRefused(422, "signature.unknown", "a passkey nobody has");
        deliver(signed("CTL-01", stale)).assertRefused(409, "signature.stale", "another scope");
        deliver(signed("CTL-01", assertion(scope, statement + " And more.")))
                .assertRefused(409, "signature.stale", "another statement");
        ObjectNode sorted = own.deepCopy();
        ((ObjectNode) sorted.get("format")).put("canonicalization", "sorted");
        deliver(signed("CTL-01", sorted)).assertRefused(409, "signature.stale", "another canonicalization");
        ObjectNode noPasskey = own.deepCopy();
        noPasskey.remove("webauthn");
        deliver(signed("CTL-01", noPasskey)).assertRefused(422, "signature.invalid", "no assertion");
        deliver(signed("CTL-01", own, own)).assertRefused(422, "signature.invalid", "two signatures");
        ObjectNode wrapper = TckFixtures.signedWrapper(signed("CTL-01", own));
        ((ArrayNode) wrapper.get("signatures")).add(own);
        deliver(wrapper).assertRefused(422, "signature.invalid", "one more in a wrapper's payload");
        deliver(signed("CTL-02", stale)).assertRefused(422, "required", "refused answers, and another scope");

        assertThat(verdict.status()).as("a check: " + verdict).isEqualTo(200);
        assertThat(verdict.json().path("accepted").asBoolean())
                .as("a check says nothing of the signature: " + verdict)
                .isTrue();
    }

    /** Whether nothing answers at the route: a 404 without a Datum error code. */
    private static boolean isRouteOff(Reply reply) {
        if (reply.status() != 404) {
            return false;
        }
        try {
            return reply.code().isEmpty();
        } catch (AssertionError notJson) {
            return true;
        }
    }

    private Reply deliver(ObjectNode document) {
        ObjectNode body = TckFixtures.JSON.createObjectNode();
        body.set("document", document);
        return send("/submissions", body);
    }

    private Reply send(String route, ObjectNode body) {
        return http().send(
                        "POST",
                        target().api(route),
                        "application/json",
                        body.toString().getBytes(StandardCharsets.UTF_8),
                        HostTarget.Who.PERSON,
                        Map.of("Accept", "application/json"));
    }

    /** A control's document of {@link TckFixtures#FORM_B} with these signatures in its list. */
    private static ObjectNode signed(String control, ObjectNode... signatures) {
        ObjectNode document =
                TckFixtures.envelope(TckFixtures.FORM_B, TckFixtures.VERSION, TckFixtures.controlValues(control));
        ArrayNode list = document.putArray("signatures");
        for (ObjectNode signature : signatures) {
            list.add(signature);
        }
        return document;
    }

    /** A signature entry over this scope and statement, by a passkey no host has stored: its assertion verifies nowhere. */
    private static ObjectNode assertion(String scope, String statement) {
        Instant now = Instant.now().truncatedTo(ChronoUnit.MILLIS);
        ObjectNode entry = TckFixtures.JSON.createObjectNode();
        entry.put("participantId", "datum-host-check");
        entry.put("algorithm", "webauthn-es256");
        entry.put("signature", "AA");
        entry.put("signedAt", now.toEpochMilli());
        entry.putObject("format")
                .put("scope", scope)
                .put("placement", "embedded")
                .put("digest", "sha-256")
                .put("canonicalization", "jcs");
        if (!statement.isEmpty()) {
            entry.put("statement", statement);
        }
        entry.putObject("webauthn")
                .put("credentialId", PASSKEY_ID)
                .put("authenticatorData", "AA")
                .put("clientDataJSON", "e30")
                .put("signature", "AA")
                .put("signedAt", now.toString());
        return entry;
    }
}
