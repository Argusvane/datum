package com.argusvane.datum.webauthn.web.mvc;

import com.argusvane.datum.springweb.mvc.DatumController;
import com.argusvane.datum.springweb.mvc.MvcBodies;
import com.argusvane.datum.springweb.mvc.MvcRequestViews;
import com.argusvane.datum.webauthn.spring.openapi.PasskeysOperations;
import com.argusvane.datum.webauthn.web.PasskeysApi;
import com.argusvane.datum.webauthn.web.PasskeysReply;
import com.argusvane.datum.webauthn.web.PasskeysRequest;
import jakarta.servlet.http.HttpServletRequest;
import org.springframework.http.MediaType;
import org.springframework.http.ResponseEntity;
import org.springframework.web.bind.annotation.DeleteMapping;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.PathVariable;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RequestParam;
import org.springframework.web.bind.annotation.RestController;

/**
 * The passkey endpoints on Spring MVC. Registered only when {@code datum.webauthn.enabled=true}; the paths come
 * from {@code PasskeysRoutes} through SpEL, so {@code datum.webauthn.path} applies to both stacks alike. Bodies
 * are read raw (415, then the 64 KiB cap counted on the stream) and every decision is {@link PasskeysApi}'s: this
 * class only moves bytes. CSRF is the application's Spring Security configuration (the glue sends the header).
 */
@RestController
@DatumController
@PasskeysOperations.Group
@RequestMapping("#{@datumWebAuthnRoutes.path()}")
public class PasskeysMvcController {

    private final PasskeysApi api;

    public PasskeysMvcController(PasskeysApi api) {
        this.api = api;
    }

    @PostMapping("challenge")
    @PasskeysOperations.PasskeyChallenge
    public ResponseEntity<byte[]> challenge(HttpServletRequest request) {
        PasskeysRequest view = view(request);
        // 415, then the address limit, before a byte of the body is read: a body that never parses is counted too.
        api.admit(view);
        byte[] body = MvcBodies.readJsonBytes(request, api.maxBodyBytes());
        return entity(api.challenge(body, view));
    }

    @PostMapping("register")
    @PasskeysOperations.PasskeyRegister
    public ResponseEntity<byte[]> register(HttpServletRequest request) {
        PasskeysRequest view = view(request);
        // 415, then the address limit, before a byte of the body is read: a body that never parses is counted too.
        api.admit(view);
        byte[] body = MvcBodies.readJsonBytes(request, api.maxBodyBytes());
        return entity(api.register(body, view));
    }

    @GetMapping("passkeys")
    @PasskeysOperations.ListPasskeys
    public ResponseEntity<byte[]> mine(
            @RequestParam(name = "form", required = false) String form, HttpServletRequest request) {
        return entity(api.mine(form, view(request)));
    }

    @DeleteMapping("passkeys/{id}")
    @PasskeysOperations.RemovePasskey
    public ResponseEntity<byte[]> remove(@PathVariable("id") String id, HttpServletRequest request) {
        return entity(api.revoke(id, view(request)));
    }

    @PostMapping("passkeys/{id}/check-challenge")
    @PasskeysOperations.PasskeyCheckChallenge
    public ResponseEntity<byte[]> checkChallenge(@PathVariable("id") String id, HttpServletRequest request) {
        return entity(api.checkChallenge(id, view(request)));
    }

    @PostMapping("passkeys/{id}/check")
    @PasskeysOperations.PasskeyCheck
    public ResponseEntity<byte[]> check(@PathVariable("id") String id, HttpServletRequest request) {
        byte[] body = MvcBodies.readJsonBytes(request, api.maxBodyBytes());
        return entity(api.check(id, body, view(request)));
    }

    private static PasskeysRequest view(HttpServletRequest request) {
        return new PasskeysRequest(
                request.getContentType(),
                MvcRequestViews.headers(request),
                MvcRequestViews.remoteAddress(request),
                MvcRequestViews.principal(request));
    }

    private static ResponseEntity<byte[]> entity(PasskeysReply reply) {
        ResponseEntity.BodyBuilder builder = ResponseEntity.status(reply.status());
        reply.headers().forEach(builder::header);
        return builder.contentType(MediaType.parseMediaType(PasskeysApi.contentType()))
                .body(reply.body());
    }
}
