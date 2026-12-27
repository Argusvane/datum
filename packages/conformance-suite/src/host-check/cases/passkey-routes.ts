import type { CaseContext } from "../case.js";
import { assume, expectCode, expectStatus } from "../expect.js";
import type { Reply } from "../http.js";
import { asBoolean, path } from "../json.js";
import type { Who } from "../target.js";

/** What every passkey case sends its requests with (the private methods of the Java kit's PasskeysContract). */
export const JSON_ACCEPT = { Accept: "application/json" };
/** A credential id no host has stored. */
export const PASSKEY_ID = "AAAAAAAAAAAAAAAAAAAAAA";
/** The key of a form no host has. */
export const NO_SUCH_FORM = "datum-tck-no-such-form";

export const webauthn = (context: CaseContext, rest: string): string => `${context.target.webAuthnPath}${rest}`;

export function signingForm(context: CaseContext): string {
  const form = context.target.signingForm;
  assume(form !== undefined, "the host names no form that asks for a passkey signature");
  return form;
}

export function post(context: CaseContext, rest: string, json: string, who: Who): Promise<Reply> {
  return context.http.send("POST", webauthn(context, rest), {
    contentType: "application/json",
    body: json,
    who,
    headers: JSON_ACCEPT
  });
}

/** Whether nothing answers at the route: a 404 without a Datum error code. */
export function routeIsOff(reply: Reply): boolean {
  return reply.status === 404 && !(reply.isJson() && reply.code() !== "");
}

/** The signing block the page reads, as the visitor or the person. */
export async function signingBlock(context: CaseContext, who: Who): Promise<unknown> {
  const page = await context.http.get(webauthn(context, `/passkeys?form=${signingForm(context)}`), who, JSON_ACCEPT);
  expectStatus(page, 200, "the signing block");
  return path(page.json(), "signing");
}

/** The signing block of a host with passkeys set up; the case is skipped on a host without. */
export async function readyBlock(context: CaseContext): Promise<unknown> {
  const signing = await signingBlock(context, "visitor");
  assume(asBoolean(path(signing, "ready")), "passkeys are not set up on this host");
  return signing;
}

/** A challenge or registration that is refused with this status and code. */
export async function refused(
  context: CaseContext,
  rest: string,
  body: unknown,
  who: Who,
  status: number,
  code: string
): Promise<Reply> {
  const text = JSON.stringify(body);
  const reply = await post(context, rest, text, who);
  expectStatus(reply, status, `${who}: ${text}`);
  expectCode(reply, code, `${who}: ${text}`);
  return reply;
}
