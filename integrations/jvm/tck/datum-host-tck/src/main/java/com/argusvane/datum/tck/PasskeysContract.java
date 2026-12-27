package com.argusvane.datum.tck;

import static org.assertj.core.api.Assertions.assertThat;
import static org.junit.jupiter.api.Assumptions.assumeFalse;
import static org.junit.jupiter.api.Assumptions.assumeTrue;

import java.nio.charset.StandardCharsets;
import java.time.Clock;
import java.time.Duration;
import java.time.Instant;
import java.time.ZoneOffset;
import java.time.temporal.ChronoUnit;
import java.util.Base64;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.Set;
import java.util.function.Supplier;
import org.junit.jupiter.api.AfterEach;
import org.junit.jupiter.api.Order;
import org.junit.jupiter.api.Test;
import tools.jackson.databind.JsonNode;
import tools.jackson.databind.node.ArrayNode;
import tools.jackson.databind.node.ObjectNode;

/**
 * The passkey endpoints' wire contract, and what a form asks of the signature on a delivery. The first cases need no
 * passkey: the signing block a page reads, who may ask for a registration challenge, the challenge's shape, the order of
 * the register refusals, a person's own list, 404 for a passkey that is not theirs, what each context of a challenge asks,
 * what a token is bound to, 503 where passkeys are not set up, and the refusals of a signature nobody's passkey made.
 *
 * <p>From {@code @Order(1610)} on the cases register and sign with the kit's own {@link SoftwareAuthenticator}: a
 * registration and its refusals, the list and the DELETE, the check route, and a submission signed once, changed, replayed,
 * without user verification, by a removed passkey, by another person and outside the signing window. Each makes the
 * passkeys it needs, on the person's account, so each runs alone, and they are removed after it, passed or failed
 * ({@link #removeTheCasesPasskeys()}): a passkey a stored submission names stays on the host with its label cleared, as the
 * host keeps any. The deliveries need {@link TckFixtures#FORM_B} as the signing form.
 *
 * <p>The host names a form that asks for a signature ({@link HostTarget#signingForm()}), makes requests as
 * {@link HostTarget.Who#PERSON} and {@link HostTarget.Who#OTHER_PERSON}, and takes passkeys used on
 * {@link HostTarget#webAuthnOrigin()}. {@link HostTarget#passkeyOwners()} and {@link HostTarget#signingWindow()} name two
 * rules not every host has. {@link HostTarget#revokePath()} and {@link HostTarget#otherSigningForm()} are what a test
 * deployment offers for a revoked passkey and one made at another form, and with {@link HostTarget#passkeyFlood()} the last
 * two cases spend the host's limits, so nothing may run after them.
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

    /** Another origin and another relying party than any host under test has. */
    String ELSEWHERE = "https://datum-tck.invalid";

    /** The flags byte of an assertion by a synced passkey (WebAuthn 6.1): present, verified, backup eligible and backed up. */
    int USUAL = 0x01 | 0x04 | 0x08 | 0x10;

    int NOT_PRESENT = USUAL & ~0x01;
    int NOT_VERIFIED = USUAL & ~0x04;
    /** Backed up without being backup eligible, which no authenticator is. */
    int NOT_ELIGIBLE = USUAL & ~0x08;
    /** The bit a registration adds: the authenticator data carries the new credential. */
    int ATTESTED = 0x40;

    /** The lists and answers of a passkey, member by member. */
    Set<String> REFERENCE = Set.of("id", "transports", "algorithm", "publicKey");

    Set<String> REGISTERED = Set.of("id", "transports", "algorithm", "publicKey", "label", "createdAt");
    Set<String> LISTED = Set.of(
            "id",
            "transports",
            "algorithm",
            "publicKey",
            "label",
            "formId",
            "origin",
            "browser",
            "createdAt",
            "lastUsed",
            "revoked");

    private static void assertIso(JsonNode entry, String member, String what) {
        assertThat(entry.path(member).asString())
                .as(what + ": " + member + " in " + entry)
                .matches("\\d{4}-\\d{2}-\\d{2}T\\d{2}:\\d{2}:\\d{2}(\\.\\d+)?Z");
    }

    /** An epoch time in seconds, not in milliseconds: from 2001 to 2286. */
    private static void assertEpochSeconds(JsonNode body, String member) {
        assertThat(body.path(member).isNumber())
                .as(member + " is a number in " + body)
                .isTrue();
        assertThat(body.path(member).asDouble()).as(member + " in " + body).isBetween(1e9, 1e10);
    }

    /** The challenge for a passkey made at {@code form}, or on the person's account when it is null. */
    private JsonNode registrationOptions(String form) {
        Reply issued = post("/challenge", body(form, null), HostTarget.Who.PERSON);
        assertThat(issued.status()).as("the challenge: " + issued).isEqualTo(200);
        return issued.json();
    }

    /** The body that registers this passkey for these options. */
    private static ObjectNode registration(
            SoftwareAuthenticator passkey, JsonNode options, String form, Map<String, Object> over) {
        String handle = options.path("user").path("id").asString();
        passkey.userHandle = Base64.getUrlDecoder().decode(handle);
        Map<String, Object> made = new LinkedHashMap<>(over);
        made.put("userHandle", handle);
        String challenge = (String)
                over.getOrDefault("challenge", options.path("challenge").asString());
        ObjectNode body = TckFixtures.JSON.createObjectNode();
        if (form != null) {
            body.put("form", form);
        }
        body.put("token", options.path("token").asString());
        body.put("label", "Kit passkey");
        body.set("credential", passkey.register(challenge, made));
        return body;
    }

    /** Registers as the person; the passkey of an accepted registration is the case's to remove. */
    private Reply register(ObjectNode body) {
        Reply reply = post("/register", body.toString(), HostTarget.Who.PERSON);
        if (reply.status() < 300) {
            LivePasskeys.of(this).add(body.path("credential").path("id").asString());
        }
        return reply;
    }

    /** Removes what the case registered and left on the person's account. */
    @AfterEach
    default void removeTheCasesPasskeys() {
        for (String id : List.copyOf(LivePasskeys.of(this))) {
            Reply reply = remove(id, HostTarget.Who.PERSON);
            assertThat(reply.status())
                    .as("a passkey of the case was not removed: " + reply)
                    .isIn(200, 404);
        }
    }

    private SoftwareAuthenticator authenticator(JsonNode signing) {
        return authenticator(signing, true);
    }

    /** A new passkey; one that does not count reports 0 each time, as many synced passkeys do. */
    private SoftwareAuthenticator authenticator(JsonNode signing, boolean counts) {
        return new SoftwareAuthenticator(
                signing.path("rpId").asString(),
                target().webAuthnOrigin(),
                SoftwareAuthenticator.ES256,
                new byte[0],
                counts);
    }

    /** A passkey the person registered on their account. */
    private SoftwareAuthenticator registered(JsonNode signing) {
        return registered(signing, true);
    }

    private SoftwareAuthenticator registered(JsonNode signing, boolean counts) {
        SoftwareAuthenticator passkey = authenticator(signing, counts);
        ObjectNode body = registration(passkey, registrationOptions(null), null, Map.of());
        Reply reply = register(body);
        assertThat(reply.status()).as("the registration: " + reply).isEqualTo(201);
        return passkey;
    }

    /** The entry of a passkey in someone's list (of a form's passkeys, with {@code query}); a missing node when it has none. */
    private JsonNode listed(String id, HostTarget.Who who, String query) {
        Reply reply = get("/passkeys" + query, who);
        assertThat(reply.status()).as("the list of " + who + ": " + reply).isEqualTo(200);
        JsonNode passkeys = reply.json().path("passkeys");
        assertThat(passkeys.isArray()).as("passkeys in " + reply).isTrue();
        for (JsonNode entry : passkeys) {
            if (id.equals(entry.path("id").asString())) {
                return entry;
            }
        }
        return TckFixtures.JSON.createObjectNode().path("none");
    }

    private void assertNotListed(String id, HostTarget.Who who, String query, String what) {
        JsonNode entry = listed(id, who, query);
        assertThat(entry.isMissingNode()).as(what + ": " + entry).isTrue();
    }

    private Reply ask(String method, String rest, HostTarget.Who who) {
        return http().send(method, path(rest), null, (byte[]) null, who, Map.of("Accept", "application/json"));
    }

    private Reply remove(String id, HostTarget.Who who) {
        Reply reply = ask("DELETE", "/passkeys/" + id, who);
        if (who == HostTarget.Who.PERSON && reply.status() == 200) {
            LivePasskeys.of(this).remove(id);
        }
        return reply;
    }

    /**
     * The signing block of a form the kit can answer and sign; the case is skipped when the kit does not know the form's
     * answers, passkeys are not set up or the submissions route is off (asked with a type it refuses before it counts or
     * reads anything).
     */
    private JsonNode deliveryBlock() {
        assumeTrue(TckFixtures.FORM_B.equals(form()), "the signing form is not the kit's " + TckFixtures.FORM_B);
        JsonNode signing = readyBlock();
        Reply typed = http().send(
                        "POST",
                        target().api("/submissions"),
                        "text/plain",
                        "{}".getBytes(StandardCharsets.UTF_8),
                        HostTarget.Who.PERSON,
                        Map.of("Accept", "application/json"));
        assumeFalse(isRouteOff(typed), "the submissions route is off");
        return signing;
    }

    /** The form's document with this name among the answers. */
    private static ObjectNode answers(String name) {
        return answers(name, TckFixtures.FORM_B, TckFixtures.VERSION);
    }

    private static ObjectNode answers(String name, String form, String version) {
        ObjectNode values = TckFixtures.controlValues("CTL-01");
        values.put("name", name);
        return TckFixtures.envelope(form, version, values);
    }

    /** That document signed by {@code passkey} as the form's settings say, but for {@code over}. */
    private static ObjectNode sign(
            JsonNode signing, SoftwareAuthenticator passkey, String name, Map<String, Object> over) {
        return sign(signing, passkey, answers(name), over);
    }

    private static ObjectNode sign(
            JsonNode signing, SoftwareAuthenticator passkey, ObjectNode unsigned, Map<String, Object> over) {
        Map<String, Object> options = new LinkedHashMap<>();
        options.put("scope", signing.path("scope").asString());
        options.put("placement", signing.path("placement").asString());
        options.put("statement", signing.path("statement").asString());
        options.putAll(over);
        if ("".equals(options.get("statement"))) {
            options.remove("statement");
        }
        return passkey.signSubmission(unsigned, options);
    }

    private static ObjectNode sign(JsonNode signing, SoftwareAuthenticator passkey, String name) {
        return sign(signing, passkey, name, Map.of());
    }

    private Reply deliver(ObjectNode document, HostTarget.Who who, String unavailable) {
        Map<String, String> headers = new LinkedHashMap<>(Map.of("Accept", "application/json"));
        if (unavailable != null) {
            headers.put("X-Datum-Signing", unavailable);
        }
        return http().send(
                        "POST",
                        target().api("/submissions"),
                        "application/json",
                        TckFixtures.delivered(document).getBytes(StandardCharsets.UTF_8),
                        who,
                        headers);
    }

    private void taken(ObjectNode document, String what) {
        Reply reply = deliver(document);
        assertThat(reply.status()).as(what + ": " + reply).isEqualTo(200);
    }

    /** The one signature of a signed document, to change after it was made. */
    private static ObjectNode signatureOf(ObjectNode document) {
        return (ObjectNode) document.path("signatures").path(0);
    }

    private static String otherScope(JsonNode signing) {
        return "values".equals(signing.path("scope").asString()) ? "envelope" : "values";
    }

    @Test
    @Order(1610)
    default void aPersonRegistersAPasskeyOnceAndItIsTheirsAlone() {
        JsonNode signing = readyBlock();
        String form = form();
        String where = signing.path("register").asBoolean() ? form : null;
        SoftwareAuthenticator passkey = authenticator(signing);
        ObjectNode body = registration(passkey, registrationOptions(where), where, Map.of());
        Reply reply = register(body);
        assertThat(reply.status()).as("the registration: " + reply).isEqualTo(201);
        assertPasskey(reply.json(), passkey, REGISTERED, "the registration");
        JsonNode own = listed(passkey.id(), HostTarget.Who.PERSON, "");
        assertPasskey(own, passkey, LISTED, "the person's list");
        assertThat(own.path("lastUsed").isNull())
                .as("a passkey never used: lastUsed in " + own)
                .isTrue();
        assertThat(own.path("revoked").isBoolean() && !own.path("revoked").asBoolean())
                .as("the person's list: revoked in " + own)
                .isTrue();
        assertPasskey(
                listed(passkey.id(), HostTarget.Who.PERSON, "?form=" + form), passkey, REFERENCE, "the form's list");

        register(body).assertRefused(400, "passkey.challenge", "the spent token");
        JsonNode next = registrationOptions(where);
        assertThat(next.path("excludeCredentials"))
                .as("the next challenge excludes the passkey: " + next)
                .anyMatch(entry -> passkey.id().equals(entry.path("id").asString()));
        register(registration(passkey, next, where, Map.of())).assertRefused(409, "passkey.exists", "the same passkey");
        SoftwareAuthenticator renamed = passkey.copyWithCredentialId(SoftwareAuthenticator.random(16));
        register(registration(renamed, registrationOptions(where), where, Map.of()))
                .assertRefused(409, "passkey.exists", "the same key under another id");

        for (String query : new String[] {"", "?form=" + form}) {
            assertNotListed(
                    passkey.id(), HostTarget.Who.OTHER_PERSON, query, "the other person's list has the passkey");
        }
        String route = "/passkeys/" + passkey.id();
        remove(passkey.id(), HostTarget.Who.OTHER_PERSON)
                .assertRefused(404, "passkey.notFound", "the other person's DELETE");
        remove(passkey.id(), HostTarget.Who.VISITOR).assertRefused(404, "passkey.notFound", "a visitor's DELETE");
        ask("POST", route + "/check-challenge", HostTarget.Who.OTHER_PERSON)
                .assertRefused(404, "passkey.notFound", "the other person's check-challenge");
        post(route + "/check", "{}", HostTarget.Who.OTHER_PERSON)
                .assertRefused(404, "passkey.notFound", "the other person's check");
        assertThat(listed(passkey.id(), HostTarget.Who.PERSON, "").isMissingNode())
                .as("the passkey is gone from the person's list")
                .isFalse();
    }

    /** An answer or a list entry that names this passkey, with exactly these members. */
    private static void assertPasskey(JsonNode entry, SoftwareAuthenticator passkey, Set<String> members, String what) {
        assertThat(Set.copyOf(entry.propertyNames()))
                .as("the members of " + what + ": " + entry)
                .isEqualTo(members);
        assertThat(entry.path("id").asString()).as(what + ": id").isEqualTo(passkey.id());
        assertThat(entry.path("algorithm").asInt()).as(what + ": algorithm").isEqualTo(SoftwareAuthenticator.ES256);
        assertThat(entry.path("publicKey").asString())
                .as(what + ": publicKey")
                .isEqualTo(Base64.getEncoder().encodeToString(passkey.spki));
        assertThat(entry.path("transports").isArray())
                .as(what + ": transports in " + entry)
                .isTrue();
        if (members.contains("label")) {
            assertThat(entry.path("label").asString()).as(what + ": label").isEqualTo("Kit passkey");
            assertIso(entry, "createdAt", what);
        }
    }

    @Test
    @Order(1611)
    default void aRegistrationThatDoesNotVerifyIsRefusedAndStoresNothing() {
        JsonNode signing = readyBlock();
        String where = signing.path("register").asBoolean() ? form() : null;
        SoftwareAuthenticator passkey = authenticator(signing);
        String otherChallenge = SoftwareAuthenticator.base64Url(SoftwareAuthenticator.random(32));
        String otherKey = Base64.getEncoder().encodeToString(authenticator(signing).spki);
        Map<String, Map<String, Object>> broken = new LinkedHashMap<>();
        broken.put("another challenge", Map.of("challenge", otherChallenge));
        broken.put("another origin", Map.of("origin", ELSEWHERE));
        broken.put("another relying party", Map.of("rpId", "datum-tck.invalid"));
        broken.put("another type", Map.of("type", "webauthn.get"));
        broken.put("a cross-origin frame", Map.of("crossOrigin", true));
        broken.put("no person present", Map.of("flags", NOT_PRESENT | ATTESTED));
        broken.put("backed up and not eligible", Map.of("flags", NOT_ELIGIBLE | ATTESTED));
        broken.put("another public key", Map.of("publicKey", otherKey));
        broken.forEach((what, over) -> {
            ObjectNode body = registration(passkey, registrationOptions(where), where, over);
            if (over.get("publicKey") instanceof String publicKey) {
                ((ObjectNode) body.get("credential")).put("publicKey", publicKey);
            }
            register(body).assertRefused(422, "passkey.invalid", what);
        });
        assertNotListed(passkey.id(), HostTarget.Who.PERSON, "", "a passkey that was refused is listed");
        ObjectNode good = registration(passkey, registrationOptions(where), where, Map.of());
        Reply reply = register(good);
        assertThat(reply.status()).as("as it should be: " + reply).isEqualTo(201);
    }

    @Test
    @Order(1612)
    default void aPasskeyThatSignedNothingIsDeleted() {
        JsonNode signing = readyBlock();
        String id = registered(signing).id();
        Reply reply = remove(id, HostTarget.Who.PERSON);
        assertThat(reply.status()).as("the DELETE: " + reply).isEqualTo(200);
        assertThat(Set.copyOf(reply.json().propertyNames()))
                .as("the members of the DELETE's answer")
                .isEqualTo(Set.of("id", "status"));
        assertThat(reply.json().path("id").asString()).as("the id").isEqualTo(id);
        assertThat(reply.json().path("status").asString()).as("the status").isEqualTo("deleted");
        for (String query : new String[] {"", "?form=" + form()}) {
            assertNotListed(id, HostTarget.Who.PERSON, query, "a deleted passkey is listed");
        }
        remove(id, HostTarget.Who.PERSON).assertRefused(404, "passkey.notFound", "a second DELETE");
        ask("POST", "/passkeys/" + id + "/check-challenge", HostTarget.Who.PERSON)
                .assertRefused(404, "passkey.notFound", "a check-challenge");
    }

    @Test
    @Order(1613)
    default void theCheckRouteTestsAPasskeyAndHoldsItsCounter() {
        JsonNode signing = readyBlock();
        SoftwareAuthenticator passkey = registered(signing);

        JsonNode options = checkOptions(passkey);
        assertThat(Set.copyOf(options.propertyNames()))
                .as("the members of the check-challenge")
                .isEqualTo(Set.of("allowCredentials", "challenge", "expires", "rpId", "token", "userVerification"));
        assertThat(options.path("rpId").asString())
                .as("rpId")
                .isEqualTo(signing.path("rpId").asString());
        assertEpochSeconds(options, "expires");
        JsonNode allowed = options.path("allowCredentials");
        assertThat(allowed.size() == 1
                        && passkey.id().equals(allowed.path(0).path("id").asString()))
                .as("allowCredentials is the one passkey: " + allowed)
                .isTrue();
        ObjectNode bare = TckFixtures.JSON
                .createObjectNode()
                .put("token", options.path("token").asString());
        refused(
                "/passkeys/" + passkey.id() + "/check",
                bare.toString(),
                HostTarget.Who.PERSON,
                400,
                "passkey.bad_request");
        SoftwareAuthenticator stranger = authenticator(signing).copyWithCredentialId(passkey.credentialId);
        // The good assertion has the lowest counter and is sent after the refused ones.
        JsonNode tested = checkOptions(passkey);
        ObjectNode made = passkey.assertion(challengeOf(tested));
        long counter = passkey.counter;
        check(passkey, options, passkey.assertion(SoftwareAuthenticator.random(32)))
                .assertRefused(422, "passkey.check", "over another challenge");
        JsonNode fresh = checkOptions(passkey);
        check(passkey, fresh, passkey.assertion(challengeOf(fresh), Map.of("origin", ELSEWHERE)))
                .assertRefused(422, "passkey.check", "from another origin");
        fresh = checkOptions(passkey);
        check(passkey, fresh, passkey.assertion(challengeOf(fresh), Map.of("rpId", "datum-tck.invalid")))
                .assertRefused(422, "passkey.check", "for another relying party");
        fresh = checkOptions(passkey);
        check(passkey, fresh, stranger.assertion(challengeOf(fresh)))
                .assertRefused(422, "passkey.check", "by another key");

        Reply good = check(passkey, tested, made);
        assertThat(good.status()).as("a good assertion: " + good).isEqualTo(200);
        assertThat(Set.copyOf(good.json().propertyNames()))
                .as("the members of the check's answer")
                .isEqualTo(Set.of("ok", "lastUsed"));
        assertThat(good.json().path("ok").asBoolean()).as("ok").isTrue();
        assertEpochSeconds(good.json(), "lastUsed");
        assertIso(listed(passkey.id(), HostTarget.Who.PERSON, ""), "lastUsed", "the list after a check");
        check(passkey, tested, made).assertRefused(400, "passkey.challenge", "the token again");
        fresh = checkOptions(passkey);
        Reply lax = check(passkey, fresh, passkey.assertion(challengeOf(fresh), Map.of("flags", NOT_VERIFIED)));
        if ("required".equals(fresh.path("userVerification").asString())) {
            lax.assertRefused(422, "passkey.check", "without user verification");
        } else {
            assertThat(lax.status()).as("without user verification: " + lax).isEqualTo(200);
        }
        JsonNode last = checkOptions(passkey);
        passkey.counter = counter - 1;
        check(passkey, last, passkey.assertion(challengeOf(last)))
                .assertRefused(422, "passkey.counter", "a counter that did not go up");
        SoftwareAuthenticator uncounted = registered(signing, false);
        for (String what : List.of("a passkey that keeps no counter", "a passkey that keeps no counter, again")) {
            JsonNode asked = checkOptions(uncounted);
            Reply zero = check(uncounted, asked, uncounted.assertion(challengeOf(asked)));
            assertThat(zero.status()).as(what + ": " + zero).isEqualTo(200);
        }
    }

    private JsonNode checkOptions(SoftwareAuthenticator passkey) {
        Reply issued = checkChallenge(passkey.id());
        assertThat(issued.status()).as("the check-challenge: " + issued).isEqualTo(200);
        return issued.json();
    }

    private static byte[] challengeOf(JsonNode options) {
        return Base64.getUrlDecoder().decode(options.path("challenge").asString());
    }

    private Reply check(SoftwareAuthenticator passkey, JsonNode options, ObjectNode assertion) {
        ObjectNode body = TckFixtures.JSON
                .createObjectNode()
                .put("token", options.path("token").asString());
        body.set("assertion", assertion);
        return post("/passkeys/" + passkey.id() + "/check", body.toString(), HostTarget.Who.PERSON);
    }

    @Test
    @Order(1614)
    default void aSubmissionSignedWithAPasskeyIsTakenOnce() {
        JsonNode signing = deliveryBlock();
        SoftwareAuthenticator passkey = registered(signing);
        ObjectNode first = sign(signing, passkey, "Kit One");
        Reply reply = deliver(first);
        assertThat(reply.status()).as("signed: " + reply).isEqualTo(200);
        assertThat(reply.json().path("status").asString())
                .as("the receipt's status")
                .isEqualTo("accepted");
        assertThat(reply.json().path("digest").asString())
                .as("the digest in " + reply)
                .matches("[0-9a-f]{64}");
        assertIso(listed(passkey.id(), HostTarget.Who.PERSON, ""), "lastUsed", "the list after a submission");
        deliver(first).assertRefused(422, "signature.invalid", "the same document again");
        deliver(sign(signing, passkey, "Kit One"))
                .assertRefused(422, "signature.invalid", "the same answers signed again");
        // The highest counter the host took is the first signature's.
        passkey.counter -= 2;
        deliver(sign(signing, passkey, "Kit Two"))
                .assertRefused(422, "signature.invalid", "a counter that did not go up");
        taken(sign(signing, passkey, "Kit Two"), "a counter that went up");
        String placement = "wrapper".equals(signing.path("placement").asString()) ? "embedded" : "wrapper";
        taken(sign(signing, passkey, "Kit Three", Map.of("placement", placement)), "placement " + placement);
        SoftwareAuthenticator uncounted = registered(signing, false);
        taken(sign(signing, uncounted, "Kit One"), "a passkey that keeps no counter");
        taken(sign(signing, uncounted, "Kit Two"), "a passkey that keeps no counter, again");
    }

    @Test
    @Order(1615)
    default void aSignatureThatDoesNotCoverTheSubmissionIsRefused() {
        JsonNode signing = deliveryBlock();
        SoftwareAuthenticator passkey = registered(signing);
        SoftwareAuthenticator stranger = authenticator(signing);
        String scope = signing.path("scope").asString();
        String statement = signing.path("statement").asString();
        Map<String, Object> rescope = Map.of("scope", otherScope(signing));
        Map<String, Object> reword = Map.of("statement", statement + " And more.");
        String name = "Kit Four";
        // The good document has the lowest counter and is sent after the refused ones.
        ObjectNode good = sign(signing, passkey, name);

        deliver(sign(signing, passkey, name, rescope)).assertRefused(409, "signature.stale", "another scope");
        deliver(sign(signing, passkey, name, reword)).assertRefused(409, "signature.stale", "another statement");
        deliver(sign(signing, stranger, name)).assertRefused(422, "signature.unknown", "a passkey nobody registered");
        ObjectNode changed = sign(signing, passkey, name);
        JsonNode payload = changed.has("payload") ? changed.get("payload") : changed;
        ((ObjectNode) payload.path("submission").path("values")).put("name", "Kit Five");
        deliver(changed).assertRefused(422, "signature.invalid", "answers changed afterwards");
        ObjectNode rescoped = sign(signing, passkey, name, rescope);
        ((ObjectNode) signatureOf(rescoped).get("format")).put("scope", scope);
        deliver(rescoped).assertRefused(422, "signature.invalid", "another scope labelled as the form's");
        ObjectNode reworded = sign(signing, passkey, name, reword);
        if (statement.isEmpty()) {
            signatureOf(reworded).remove("statement");
        } else {
            signatureOf(reworded).put("statement", statement);
        }
        deliver(reworded).assertRefused(422, "signature.invalid", "another statement labelled as the form's");
        deliver(sign(signing, stranger.copyWithCredentialId(passkey.credentialId), name))
                .assertRefused(422, "signature.invalid", "another key");
        Map<String, Map<String, Object>> broken = new LinkedHashMap<>();
        broken.put("another origin", Map.of("origin", ELSEWHERE));
        broken.put("a cross-origin frame", Map.of("crossOrigin", true));
        broken.put("a topOrigin", Map.of("topOrigin", ELSEWHERE));
        broken.put("another relying party", Map.of("rpId", "datum-tck.invalid"));
        broken.put("another type", Map.of("type", "webauthn.create"));
        broken.put("no person present", Map.of("flags", NOT_PRESENT));
        broken.put("backed up and not eligible", Map.of("flags", NOT_ELIGIBLE));
        broken.forEach((what, over) ->
                deliver(sign(signing, passkey, name, over)).assertRefused(422, "signature.invalid", what));
        ObjectNode redated = sign(signing, passkey, name);
        signatureOf(redated).put("signedAt", Instant.now().minusSeconds(90).toEpochMilli());
        deliver(redated).assertRefused(422, "signature.invalid", "two signing times");
        taken(good, "as it should be");
    }

    @Test
    @Order(1616)
    default void aRemovedPasskeySignsNothing() {
        JsonNode signing = deliveryBlock();
        SoftwareAuthenticator passkey = registered(signing);
        taken(sign(signing, passkey, "Kit Six"), "before");
        Reply reply = remove(passkey.id(), HostTarget.Who.PERSON);
        assertThat(reply.status()).as("the DELETE: " + reply).isEqualTo(200);
        assertThat(reply.json().path("status").asString())
                .as("the status of a passkey a stored submission names")
                .isEqualTo("removed");
        assertNotListed(passkey.id(), HostTarget.Who.PERSON, "", "a removed passkey is listed");
        String code = target().passkeyOwners() ? "signature.unusable" : "signature.unknown";
        deliver(sign(signing, passkey, "Kit Seven")).assertRefused(422, code, "a removed passkey");
        SoftwareAuthenticator unused = registered(signing);
        Reply deleted = remove(unused.id(), HostTarget.Who.PERSON);
        assertThat(deleted.status())
                .as("the DELETE of an unused passkey: " + deleted)
                .isEqualTo(200);
        deliver(sign(signing, unused, "Kit Seven")).assertRefused(422, "signature.unknown", "a deleted passkey");
    }

    @Test
    @Order(1617)
    default void aSignatureNeedsUserVerificationWhereTheFormAsksForIt() {
        JsonNode signing = deliveryBlock();
        String where = signing.path("register").asBoolean() ? TckFixtures.FORM_B : null;
        JsonNode options = registrationOptions(where);
        ObjectNode body =
                registration(authenticator(signing), options, where, Map.of("flags", NOT_VERIFIED | ATTESTED));
        Reply made = register(body);
        if ("required".equals(options.path("userVerification").asString())) {
            made.assertRefused(422, "passkey.invalid", "a registration without user verification");
        } else {
            assertThat(made.status())
                    .as("a registration without user verification: " + made)
                    .isEqualTo(201);
        }

        SoftwareAuthenticator passkey = registered(signing);
        ObjectNode unverified = sign(signing, passkey, "Kit Eight", Map.of("flags", NOT_VERIFIED));
        if ("required".equals(signing.path("userVerification").asString())) {
            deliver(unverified).assertRefused(422, "signature.invalid", "a signature without user verification");
            taken(sign(signing, passkey, "Kit Eight"), "a signature with it");
        } else {
            taken(unverified, "a signature without user verification");
        }
    }

    @Test
    @Order(1618)
    default void aBrowserWithoutPasskeysPassesOnlyWhereTheFormAcceptsIt() {
        JsonNode signing = deliveryBlock();
        assumeTrue("required".equals(signing.path("mode").asString()), "the signing form does not require a signature");
        ObjectNode unsigned = answers("Kit Nine");
        Reply reply = deliver(unsigned, HostTarget.Who.PERSON, "unavailable");
        if ("accept".equals(signing.path("unavailable").asString())) {
            assertThat(reply.status())
                    .as("a browser without passkeys: " + reply)
                    .isEqualTo(200);
        } else {
            reply.assertRefused(422, "signature.required", "a browser without passkeys");
        }
        deliver(unsigned, HostTarget.Who.PERSON, "available")
                .assertRefused(422, "signature.required", "another word in the header");
        deliver(sign(signing, authenticator(signing), "Kit Nine"), HostTarget.Who.PERSON, "unavailable")
                .assertRefused(422, "signature.unknown", "the header beside a signature");
    }

    @Test
    @Order(1619)
    default void theDryRunReportsTheSignatureAndSpendsNothing() {
        JsonNode signing = deliveryBlock();
        SoftwareAuthenticator passkey = registered(signing);
        ObjectNode document = sign(signing, passkey, "Kit Ten");
        Reply accepted = dryRun(document);
        assumeFalse(isRouteOff(accepted), "the dry run is off");
        assumeFalse(accepted.status() == 401 || accepted.status() == 403, "the person may not use the dry run");
        assertThat(accepted.status()).as("a dry run: " + accepted).isEqualTo(200);
        assertThat(accepted.json().path("outcome").asString())
                .as("the outcome of a signed document: " + accepted)
                .isEqualTo("accepted");
        assertThat(accepted.json().path("signature").isObject())
                .as("the signature's verdict in " + accepted)
                .isTrue();
        assertRejected(
                dryRun(sign(signing, passkey, "Kit Ten", Map.of("scope", otherScope(signing)))),
                "signature.stale",
                "another scope");
        taken(document, "the document delivered after its dry run");
        assertRejected(dryRun(document), "signature.invalid", "a dry run of a document already sent");
    }

    private Reply dryRun(ObjectNode document) {
        return send("/submissions/test", TckFixtures.JSON.createObjectNode().set("document", document));
    }

    private static void assertRejected(Reply reply, String code, String what) {
        assertThat(reply.status()).as(what + ": " + reply).isEqualTo(200);
        assertThat(reply.json().path("outcome").asString())
                .as(what + ": the outcome")
                .isEqualTo("rejected");
        assertThat(reply.json().path("stage").asString())
                .as(what + ": the stage")
                .isEqualTo("signature");
        assertThat(reply.code()).as(what + ": the code").isEqualTo(code);
    }

    @Test
    @Order(1620)
    default void aPasskeySignsOnlyForItsOwner() {
        assumeTrue(target().passkeyOwners(), "the host does not check a passkey's owner (passkey-owners)");
        JsonNode signing = deliveryBlock();
        ObjectNode document = sign(signing, registered(signing), "Kit Eleven");
        deliver(document, HostTarget.Who.OTHER_PERSON, null)
                .assertRefused(422, "signature.unusable", "the other person");
        boolean signIn = signing.path("signIn").asBoolean();
        deliver(document, HostTarget.Who.VISITOR, null)
                .assertRefused(422, signIn ? "signature.sign_in" : "signature.unusable", "a visitor");
        if (signIn && "required".equals(signing.path("mode").asString())) {
            deliver(answers("Kit Eleven"), HostTarget.Who.VISITOR, null)
                    .assertRefused(422, "signature.sign_in", "a visitor, unsigned");
        }
        taken(document, "its owner");
    }

    @Test
    @Order(1621)
    default void aSignatureOutsideTheSigningWindowIsRefused() {
        long window = target().signingWindow();
        assumeTrue(window > 0, "the host names no signing window (signing-window)");
        JsonNode signing = deliveryBlock();
        SoftwareAuthenticator passkey = registered(signing);
        deliver(signedAt(signing, passkey, Instant.now().minusSeconds(window + 60)))
                .assertRefused(422, "signature.invalid", "too long ago");
        deliver(signedAt(signing, passkey, Instant.now().plusSeconds(window + 60)))
                .assertRefused(422, "signature.invalid", "too far ahead");
        taken(signedAt(signing, passkey, Instant.now().minusSeconds(window / 2)), "inside the window");
    }

    /** A document whose signature says it was made at this time, in both places that say so. */
    private static ObjectNode signedAt(JsonNode signing, SoftwareAuthenticator passkey, Instant at) {
        passkey.clock = Clock.fixed(at, ZoneOffset.UTC);
        return sign(signing, passkey, "Kit Twelve");
    }

    @Test
    @Order(1622)
    default void aSignatureMadeForAnotherFormIsRefused() {
        JsonNode signing = deliveryBlock();
        SoftwareAuthenticator passkey = registered(signing);
        String form = TckFixtures.FORM_B;
        String version = TckFixtures.VERSION;
        // The good document has the lowest counter and is sent after the refused ones.
        ObjectNode own = madeFor(signing, passkey, form, version);
        deliver(madeFor(signing, passkey, TckFixtures.FORM, version))
                .assertRefused(422, "signature.invalid", "made for another form");
        deliver(madeFor(signing, passkey, form, version + ".1"))
                .assertRefused(422, "signature.invalid", "made for another version of the form");
        taken(own, "made for the form");
    }

    /** The signing form's document, under a signature made for this form and version. */
    private static ObjectNode madeFor(JsonNode signing, SoftwareAuthenticator passkey, String form, String version) {
        ObjectNode document = sign(signing, passkey, answers("Kit Thirteen", form, version), Map.of());
        JsonNode envelope = document.has("payload") ? document.get("payload") : document;
        ((ObjectNode) envelope.path("versionContext").path("form"))
                .put("id", TckFixtures.FORM_B)
                .put("version", TckFixtures.VERSION);
        return document;
    }

    @Test
    @Order(1623)
    default void aRevokedPasskeyIsKeptAndSignsNothing() {
        String revokePath = target().revokePath();
        assumeTrue(revokePath != null, "the host names no route that revokes a passkey (revoke-path)");
        JsonNode signing = deliveryBlock();
        SoftwareAuthenticator passkey = registered(signing);
        taken(sign(signing, passkey, "Kit Fourteen"), "before it was revoked");
        JsonNode issued = checkOptions(passkey);
        Reply told = http().send(
                        "POST",
                        target().baseUrl() + revokePath + "/" + passkey.id(),
                        null,
                        null,
                        HostTarget.Who.PERSON,
                        Map.of("Accept", "application/json"));
        assertThat(told.status())
                .as("the host did not revoke the passkey: " + told)
                .isBetween(200, 299);

        JsonNode own = listed(passkey.id(), HostTarget.Who.PERSON, "");
        assertThat(own.path("revoked").isBoolean() && own.path("revoked").asBoolean())
                .as("the person's list: revoked in " + own)
                .isTrue();
        assertNotListed(
                passkey.id(),
                HostTarget.Who.PERSON,
                "?form=" + TckFixtures.FORM_B,
                "the form's list has a revoked passkey");
        checkChallenge(passkey.id()).assertRefused(409, "passkey.revoked", "its check-challenge");
        ObjectNode good = passkey.assertion(challengeOf(issued));
        check(passkey, issued, good).assertRefused(409, "passkey.revoked", "a check over a good challenge");
        JsonNode unknown = TckFixtures.JSON.createObjectNode().put("token", "never-issued");
        check(passkey, unknown, good).assertRefused(409, "passkey.revoked", "a check with no challenge");
        deliver(sign(signing, passkey, "Kit Fifteen"))
                .assertRefused(422, "signature.unusable", "a submission it signs");
        Reply reply = remove(passkey.id(), HostTarget.Who.PERSON);
        assertThat(reply.status()).as("the DELETE: " + reply).isEqualTo(200);
        assertThat(reply.json().path("status").asString())
                .as("the status of a passkey a stored submission names")
                .isEqualTo("removed");
    }

    private Reply checkChallenge(String id) {
        return ask("POST", "/passkeys/" + id + "/check-challenge", HostTarget.Who.PERSON);
    }

    @Test
    @Order(1624)
    default void aPasskeyMadeAtOneFormSignsNoOther() {
        String other = target().otherSigningForm();
        assumeTrue(other != null, "the host names no other form that makes passkeys (other-signing-form)");
        JsonNode signing = deliveryBlock();
        assumeTrue(signing.path("register").asBoolean(), "the host makes no passkeys at its forms");
        SoftwareAuthenticator elsewhere = registeredAt(signing, other);
        SoftwareAuthenticator own = registeredAt(signing, TckFixtures.FORM_B);
        assertOfferedOnlyAt(elsewhere, other, TckFixtures.FORM_B);
        assertOfferedOnlyAt(own, TckFixtures.FORM_B, other);
        deliver(sign(signing, elsewhere, "Kit Sixteen"))
                .assertRefused(422, "signature.unusable", "a passkey made at another form");
        taken(sign(signing, own, "Kit Sixteen"), "a passkey made at the form");
    }

    /** A passkey the person registered at this form. */
    private SoftwareAuthenticator registeredAt(JsonNode signing, String form) {
        SoftwareAuthenticator passkey = authenticator(signing);
        Reply reply = register(registration(passkey, registrationOptions(form), form, Map.of()));
        assertThat(reply.status())
                .as("the registration at " + form + ": " + reply)
                .isEqualTo(201);
        return passkey;
    }

    private void assertOfferedOnlyAt(SoftwareAuthenticator passkey, String form, String other) {
        JsonNode entry = listed(passkey.id(), HostTarget.Who.PERSON, "");
        assertThat(entry.path("formId").asString())
                .as("made at " + form + ": formId in " + entry)
                .isEqualTo(form);
        assertThat(listed(passkey.id(), HostTarget.Who.PERSON, "?form=" + form).isMissingNode())
                .as("the list of " + form + " has not the passkey made at it")
                .isFalse();
        assertNotListed(
                passkey.id(),
                HostTarget.Who.PERSON,
                "?form=" + other,
                "the list of " + other + " has a passkey made at " + form);
    }

    /** The longest a challenge may hold for the expiry case to wait for its end, in seconds. */
    int LONGEST_LIFETIME = 30;

    /** The case waits for two challenges to expire, on a host whose challenges hold no longer than {@link #LONGEST_LIFETIME}, by the host's clock. */
    @Test
    @Order(1625)
    default void aChallengeServesNothingOnceItHasExpired() throws InterruptedException {
        JsonNode signing = readyBlock();
        Reply issued = post("/challenge", body(null, null), HostTarget.Who.PERSON);
        Duration ahead = issued.clockAhead(Instant.now());
        assertThat(issued.status()).as("the challenge: " + issued).isEqualTo(200);
        JsonNode options = issued.json();
        long holds = Math.round(
                options.path("expires").asLong() - Instant.now().plus(ahead).toEpochMilli() / 1000.0);
        // A lifetime reads up to a second long, since the Date is whole seconds.
        assumeTrue(
                holds <= LONGEST_LIFETIME + 1,
                "a challenge of this host holds " + holds + " s: this case waits " + LONGEST_LIFETIME + " s at most");
        SoftwareAuthenticator passkey = authenticator(signing);
        ObjectNode body = registration(passkey, options, null, Map.of());
        SoftwareAuthenticator tested = registered(signing);
        JsonNode asked = checkOptions(tested);
        ObjectNode answer = tested.assertion(challengeOf(asked));
        long last =
                Math.max(options.path("expires").asLong(), asked.path("expires").asLong());
        // A challenge holds through the second it expires in.
        Thread.sleep(Math.max(0, (last + 1) * 1000 + 100 - ahead.toMillis() - System.currentTimeMillis()));
        register(body).assertRefused(400, "passkey.challenge", "a registration that came too late");
        check(tested, asked, answer).assertRefused(400, "passkey.challenge", "a check that came too late");
        Reply again = register(registration(passkey, registrationOptions(null), null, Map.of()));
        assertThat(again.status())
                .as("the registration over a new challenge: " + again)
                .isEqualTo(201);
        JsonNode fresh = checkOptions(tested);
        Reply good = check(tested, fresh, tested.assertion(challengeOf(fresh)));
        assertThat(good.status()).as("the check over a new challenge: " + good).isEqualTo(200);
    }

    /** The most requests the next case sends to meet a per-form limit, and the one after it to meet an address limit. */
    int FORM_TRIES = 120;

    int ADDRESS_TRIES = 700;

    /**
     * Meets the per-form limit twice, from one address: the host's address limit is over twice its per-form limit plus 20.
     * What does not name the signing form is not held to that form's count; a context of no kind is judged before it.
     */
    @Test
    @Order(1626)
    default void thePasskeyRoutesCountWhatIsAskedOfAForm() {
        assumeTrue(target().passkeyFlood(), "the host's limits are not the passkeys cases' to spend (passkey-flood)");
        JsonNode signing = readyBlock();
        String form = form();
        SoftwareAuthenticator passkey = registered(signing);
        HostTarget.Who person = HostTarget.Who.PERSON;
        if (signing.path("register").asBoolean()) {
            askUntilFlood(
                    () -> post("/challenge", body(form, null), person), FORM_TRIES, 200, "a challenge for the form");
            JsonNode never = TckFixtures.JSON.readTree(
                    "{\"token\":\"never-issued\",\"challenge\":\"AAAA\",\"user\":{\"id\":\"AAAA\"}}");
            assertFlood(
                    register(registration(authenticator(signing), never, form, Map.of())),
                    "a registration at the form");
            refused("/challenge", body(form, "tck"), person, 403, "signing.context");
            refused("/challenge", "[]", person, 400, "passkey.bad_request");
            refused("/challenge", body(NO_SUCH_FORM, null), person, 404, "signing.off");
            Reply account = post("/challenge", body(null, null), person);
            assertThat(account.status())
                    .as("a challenge for the account: " + account)
                    .isEqualTo(200);
        }
        askUntilFlood(() -> checkChallenge(passkey.id()), FORM_TRIES, 200, "a check-challenge");
        checkChallenge(PASSKEY_ID).assertRefused(404, "passkey.notFound", "a passkey nobody has");
        refused("/passkeys/" + passkey.id() + "/check", "{}", person, 400, "passkey.bad_request");
        for (String query : new String[] {"", "?form=" + form}) {
            assertThat(listed(passkey.id(), person, query).isMissingNode())
                    .as("a list has not the passkey")
                    .isFalse();
        }
        Reply removed = remove(passkey.id(), person);
        assertThat(removed.status()).as("the DELETE: " + removed).isEqualTo(200);
    }

    @Test
    @Order(1627)
    default void thePasskeyRoutesCountAnAddressBeforeTheyReadABody() {
        assumeTrue(target().passkeyFlood(), "the host's limits are not the passkeys cases' to spend (passkey-flood)");
        readyBlock();
        HostTarget.Who visitor = HostTarget.Who.VISITOR;
        askUntilFlood(() -> post("/challenge", "{", visitor), ADDRESS_TRIES, 400, "a body that does not parse");
        assertFlood(post("/register", "{", visitor), "a registration that does not parse");
        assertFlood(post("/challenge", "{\"label\":\"" + "x".repeat(65536) + "\"}", visitor), "a body over 64 KiB");
        assertFlood(checkChallenge(PASSKEY_ID), "a check-challenge");
        Reply submission = http().postJson(target().api("/submissions"), "{");
        if (!isRouteOff(submission)) {
            assertFlood(submission, "a submission from the same address");
        }
        http().send(
                        "POST",
                        path("/challenge"),
                        "text/plain",
                        "{}".getBytes(StandardCharsets.UTF_8),
                        visitor,
                        Map.of("Accept", "application/json"))
                .assertRefused(415, "unsupported_media_type", "text/plain past the limit");
        refused("/passkeys/" + PASSKEY_ID + "/check", "{}", HostTarget.Who.PERSON, 404, "passkey.notFound");
        assertNotListed(PASSKEY_ID, HostTarget.Who.PERSON, "", "a passkey nobody has");
    }

    /** 429 {@code flood}, with a {@code Retry-After} of whole seconds. */
    private static void assertFlood(Reply reply, String what) {
        reply.assertRefused(429, "flood", what);
        assertThat(reply.header("Retry-After").orElse(""))
                .as(what + ": Retry-After")
                .matches("[1-9][0-9]*");
    }

    /** Asks until the answer is a 429, at most {@code tries} times; every answer before it has the status {@code before}. */
    private static void askUntilFlood(Supplier<Reply> ask, int tries, int before, String what) {
        Reply last = ask.get();
        assertThat(last.status()).as(what + ", the first request: " + last).isEqualTo(before);
        last = ask.get();
        for (int sent = 2; sent < tries && last.status() != 429; sent++) {
            assertThat(last.status())
                    .as(what + ", request " + sent + ": " + last)
                    .isEqualTo(before);
            last = ask.get();
        }
        assertFlood(last, what + ", after " + tries + " requests");
    }
}
