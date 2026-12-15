/**
 * Datum WebAuthn: the passkey registration ceremony and passkey-signed submissions, over webauthn4j.
 *
 * <p>This package is the library's core: {@link com.argusvane.datum.webauthn.WebAuthnVerifier} (the
 * relying party's checks, webauthn4j as a second gate), {@link com.argusvane.datum.webauthn.SignedText}
 * (scope, statement, JCS, SHA-256), the passkey record, subject and context, and the settings. Beside it:
 * {@code .registration} ({@link com.argusvane.datum.webauthn.registration.PasskeyChallenges}, signed single-use
 * registration challenges, and {@link com.argusvane.datum.webauthn.registration.RegistrationCeremony}),
 * {@code .signing} ({@link com.argusvane.datum.webauthn.signing.SubmissionSignatureVerifier} and the per-form signing
 * settings), {@code .store} (the SPIs with their in-memory implementations) and {@code .codec} (CBOR, COSE,
 * base64url). It imports no Spring type. {@code .submissions} is the receiver seam (datum-submissions
 * optional); {@code .web} and {@code .spring} are the endpoints and auto-configuration.
 *
 * <p>Nullability: the package is {@code @NullMarked}, so a type with no annotation is
 * non-null and {@code @Nullable} marks the places a null is meant (an anonymous caller, a verdict's reason when it passed, a
 * per-form setting left to the site's value).
 */
@NullMarked
package com.argusvane.datum.webauthn;

import org.jspecify.annotations.NullMarked;
