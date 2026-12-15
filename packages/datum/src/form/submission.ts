/**
 * The submit of <datum-form>: one at a time (a second call asking the same joins it), the
 * `datum-submit` a page delivers the envelope from, the extensions it waits on, and the built-in
 * confirmation.
 */
import {
  SubmitBusyError,
  resolveFormText,
  type AgentProvenance,
  type FormDefinition,
  type FormNotice,
  type FormRuntime,
  type LocalizedText,
  type SubmitOptions
} from "@argusvane/datum-engine";

import type { DatumFormElement } from "../form-element.js";
import type { DatumFormSubmitDetail } from "../form-element-types.js";
import { noticeDraws, receiptData, receiptReference } from "../form-notice.js";
import { EMBED_SUBMISSION_MODE, versionContextFor } from "../runtime-factory.js";
import { emit, reportError } from "../support.js";

/** What a submit through the element takes: the page's options, and the download's skipped end check. */
export type ElementSubmitOptions = Pick<SubmitOptions, "signWith" | "signing" | "trigger" | "journeyEndCheck"> & {
  /** The submit only saves a local copy (the download route): nothing is sent, so the built-in confirmation stays quiet. */
  localCopy?: boolean;
  /** An agent tool is submitting: the `datum-submit` detail carries `trigger: "agent"`; the runtime never sees this key. */
  agent?: true;
};

/** What a submit in flight was asked, so a second call can join it or be refused ({@link FormSubmission.ask}). */
interface SubmitAsk {
  definition: FormDefinition | undefined;
  runtime: FormRuntime | undefined;
  route: string;
}

function sameSubmitAsk(a: SubmitAsk, b: SubmitAsk): boolean {
  return a.definition === b.definition && a.runtime === b.runtime && a.route === b.route;
}

/** What {@link FormSubmission} reads of the element it serves. */
export interface FormSubmissionHost {
  /** The element, by its public surface: the form, the runtime, the renderer, the notice and the settings a submit reads. */
  element: Pick<
    DatumFormElement,
    | "definition"
    | "runtime"
    | "renderer"
    | "texts"
    | "signWith"
    | "wasmLogLevel"
    | "notice"
    | "confirmation"
    | "errors"
    | "setNotice"
  > &
    HTMLElement;
  /** `run` once the form's runtime is built, when it is building (see the element's `afterBuild`). */
  afterBuild: <T>(run: () => Promise<T>) => Promise<T> | undefined;
  requireRuntime: () => FormRuntime;
  /** Reports every typed value not yet reported as `datum-change`. */
  flushPendingChanges: (runtime: FormRuntime) => void;
  allowsSigning: (asked: string, used?: boolean) => boolean;
  agentProvenance: (by: "agent" | "page") => AgentProvenance | undefined;
  /** Puts `notice` up as the form's own, moving no focus. */
  keepNotice: (notice: FormNotice) => void;
}

/** The element's submits: the one in flight, and how each runs. */
export class FormSubmission {
  /** The submit in flight, if one is: a second call asking the same joins it rather than starting another. */
  public inFlight: Promise<DatumFormSubmitDetail> | undefined;
  /** What the submit in flight was asked: the form it submits and the route it takes ({@link ask}). */
  private inFlightAsk: SubmitAsk | undefined;
  /**
   * Whether `datum-submit` is being dispatched for the submit in flight. A submit asked then comes
   * from a listener, and joining would hand it a promise (the run's, a download's wrapper, one it
   * chains on) that its own `waitUntil` would have the run wait on for good: it is refused.
   */
  private dispatchingSubmit = false;

  private readonly host: FormSubmissionHost;

  constructor(host: FormSubmissionHost) {
    this.host = host;
  }

  /** `submit()`, and what the element's own routes add to it (the download's skipped end check). */
  public start(options: ElementSubmitOptions): Promise<DatumFormSubmitDetail> {
    if (this.inFlight) {
      // A double click joins. Anything else would be answered with another request's outcome (a
      // download handed a plain submit's, or the form before a definition change): refused.
      // The refusal names the form in flight, which a definition swap may have replaced since.
      // A call made while the run waits on one of the host's hooks may come from that hook, which
      // the run would then wait on for good: refused too.
      const ask = this.inFlightAsk;
      return ask !== undefined &&
        !this.dispatchingSubmit &&
        ask.runtime?.submitWaitsOnHost() !== true &&
        sameSubmitAsk(ask, this.ask(options))
        ? this.inFlight
        : Promise.reject(
            new SubmitBusyError(ask?.definition?.id ?? this.host.element.definition?.id ?? "", EMBED_SUBMISSION_MODE)
          );
    }
    const later = this.host.afterBuild(() => this.start(options));
    if (later) {
      return later;
    }
    const runtime = this.host.requireRuntime();
    // What the page has been told matches what is about to be submitted.
    this.host.flushPendingChanges(runtime);
    const ask = this.ask(options);
    const run = this.run(runtime, options).finally(() => {
      if (this.inFlight === run) {
        this.inFlight = undefined;
        this.inFlightAsk = undefined;
        this.setSubmitting(false);
      }
    });
    this.inFlight = run;
    this.inFlightAsk = ask;
    this.setSubmitting(true);
    return run;
  }

  /**
   * What a submit call asks for, as far as joining goes: the form and runtime it would submit and
   * the route it takes (a download's local copy and skipped end check, the signer, an agent's).
   * A button's `trigger` is who asked, not what: a click and a `submit()` meanwhile join.
   */
  private ask(options: ElementSubmitOptions): SubmitAsk {
    return {
      definition: this.host.element.definition,
      runtime: this.host.element.runtime,
      route: JSON.stringify([
        options.localCopy === true,
        options.journeyEndCheck ?? null,
        options.signWith ?? null,
        options.signing ?? null,
        options.agent === true
      ])
    };
  }

  private async run(runtime: FormRuntime, options: ElementSubmitOptions): Promise<DatumFormSubmitDetail> {
    const element = this.host.element;
    // A new submit is a new outcome: the last receipt goes the way the last errors do.
    element.setNotice(undefined);
    const definition = element.definition!;
    // The call's provider (a button's `signature`, `submit({ signWith })`), else the one every submit requires.
    const signWith = this.host.allowsSigning("the signWith option and attribute", options.signWith !== undefined)
      ? (options.signWith ?? element.signWith ?? undefined)
      : undefined;
    // `agent` is the element's own key, like `localCopy`: it reaches the
    // detail as `trigger: "agent"` and never the runtime, whose `trigger` is a button's identity.
    const { localCopy, agent, ...submitOptions } = options;
    // Nor does the journey page a refused agent submit moves to, the one holding the first error
    //: the renderer paints it and leaves focus where the person left it. The quiet
    // ends once the submit settles (the page move happens inside it), so a submit that moved no
    // page leaves none for a later page change.
    const release = agent ? element.renderer?.quietNextPageFocus() : undefined;
    // Provenance is read before the runtime submits: the catalogue resets its
    // marks once the submission completes. The runtime hands the hooks a frozen copy, and puts
    // it nowhere else; `datum-submit` carries it too.
    const provenance = this.host.agentProvenance(agent ? "agent" : "page");
    const wasmLogLevel = element.wasmLogLevel;
    let result: Awaited<ReturnType<FormRuntime["submit"]>>;
    try {
      result = await runtime.submit(EMBED_SUBMISSION_MODE, versionContextFor(definition), {
        ...(wasmLogLevel !== undefined ? { wasmLogLevel } : {}),
        ...submitOptions,
        ...(signWith !== undefined ? { signWith } : {}),
        ...(provenance !== undefined ? { agent: provenance } : {})
      });
    } finally {
      release?.();
    }
    // An agent's submit moves no focus: the person may be typing, and the
    // repaint already shows the errors; only the person's own submit takes them to the first one.
    if (!result.accepted && !agent) {
      element.renderer?.focusFirstError();
    }
    const extensions: Promise<unknown>[] = [];
    let open = true;
    const detail: DatumFormSubmitDetail = {
      accepted: result.accepted,
      submission: result.canonicalSubmission,
      errors: result.errors,
      result,
      ...(result.signed ? { signed: result.signed } : {}),
      ...(agent ? { trigger: "agent" as const } : {}),
      ...(provenance !== undefined ? { agent: provenance } : {}),
      waitUntil: (promise) => {
        if (!open) {
          throw new Error(
            "waitUntil() must be called while datum-submit is being dispatched, or while an earlier extension is still pending"
          );
        }
        // This very submit, however a listener came by it (a join after the dispatch, while an
        // earlier extension is pending): waiting on it here would wait on itself, for good.
        if (promise === this.inFlight) {
          throw new Error("waitUntil() cannot wait on the submit whose datum-submit it was handed");
        }
        extensions.push(Promise.resolve(promise));
      }
    };
    this.dispatchingSubmit = true;
    try {
      emit<DatumFormSubmitDetail>(element, "datum-submit", detail);
    } finally {
      this.dispatchingSubmit = false;
    }
    // By index, not by iterator: an extension added while an earlier one is awaited is awaited too.
    const replies: unknown[] = [];
    let delivered = true;
    for (let index = 0; index < extensions.length; index += 1) {
      try {
        const reply = await extensions[index];
        replies.push(reply);
        // The documented recipe hands over a fetch, which resolves on a 500: a Response-like
        // reply that says it is not ok is a refused delivery, not a received one.
        if (reply && typeof reply === "object" && (reply as { ok?: unknown }).ok === false) {
          delivered = false;
        }
      } catch (error) {
        delivered = false;
        reportError(element, "submit.delivery-failed", "The delivery handed to datum-submit's waitUntil failed", error);
      }
    }
    open = false;
    // The built-in confirmation: only when asked for, only for an accepted submit
    // whose delivery did not fail, not for the download route (it sends nothing, so "we have
    // received your answers" would be false), and never over a receipt or verdict the page set itself.
    // A notice the page set with only `data` is no receipt on screen: the confirmation is drawn, the page's data kept.
    const pageNotice = element.notice;
    if (
      element.confirmation &&
      !localCopy &&
      result.accepted &&
      delivered &&
      (pageNotice === undefined || !noticeDraws(pageNotice)) &&
      !element.errors.some((error) => error.severity !== "warning" && error.severity !== "info")
    ) {
      this.showConfirmation(receiptReference(replies), pageNotice?.data ?? receiptData(replies), !agent);
    }
    return detail;
  }

  /**
   * Draws the built-in confirmation as a success notice (`confirmation`), focused unless an agent
   * submitted (the notice is drawn, focus stays where the person left it).
   * `data` is the receipt as plain JSON (the reply's, else the page's), which a printed header or
   * footer reads as `{{$receipt.<path>}}`.
   */
  private showConfirmation(
    reference: string | undefined,
    data: Record<string, unknown> | undefined,
    focus: boolean
  ): void {
    const word = (key: "confirmationTitle" | "confirmationMessage" | "confirmationReference"): LocalizedText =>
      this.confirmationWord(key);
    const notice: FormNotice = {
      kind: "success",
      title: word("confirmationTitle"),
      message: word("confirmationMessage"),
      ...(reference !== undefined ? { details: [{ label: word("confirmationReference"), value: reference }] } : {}),
      ...(data !== undefined ? { data } : {})
    };
    if (focus) {
      this.host.element.setNotice(notice);
      return;
    }
    this.host.keepNotice(notice);
  }

  /**
   * One of the confirmation's sentences as a `LocalizedText`, so the notice follows a locale
   * switch: the engine's English, the page's `texts` and the form's `texts` translations (the
   * definition's map under the host catalog) worded for each locale any of them names.
   */
  private confirmationWord(key: "confirmationTitle" | "confirmationMessage" | "confirmationReference"): LocalizedText {
    const runtime = this.host.element.runtime;
    const texts = this.host.element.texts;
    const words =
      runtime !== undefined
        ? { translations: runtime.translations(), catalog: runtime.translationCatalog() }
        : undefined;
    const at = (locale: string): string => resolveFormText(texts, key, locale, undefined, undefined, words);
    const tags = new Set<string>([...Object.keys(words?.translations ?? {}), ...Object.keys(words?.catalog ?? {})]);
    const page = texts?.[key];
    if (page !== undefined && typeof page === "object") {
      for (const tag of Object.keys(page.locales ?? {})) {
        tags.add(tag);
      }
    }
    const locales: Record<string, string> = {};
    for (const tag of tags) {
      locales[tag] = at(tag);
    }
    return { default: at("en"), locales };
  }

  /** The lock, on the renderer and on the element's own attribute, for a page to style or observe. */
  private setSubmitting(value: boolean): void {
    const element = this.host.element;
    if (element.renderer) {
      element.renderer.submitting = value;
    }
    element.toggleAttribute("submitting", value);
  }
}
