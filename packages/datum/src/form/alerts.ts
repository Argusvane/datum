/**
 * The alerts `<datum-form>` draws itself, above the form or in its place: a definition the runtime
 * refused, one that never came, and the journeys or PDF code that did not arrive.
 */
import type { DatumFormRendererElement } from "@argusvane/datum-engine";

/** The form texts the alerts are worded by. */
export type FormAlertText = "definitionUnavailable" | "journeysUnavailable" | "pdfUnavailable" | "retry";

/** What {@link FormAlerts} reads of the element it serves. */
export interface FormAlertsHost {
  root: () => ShadowRoot;
  /** The renderer, once the element has been on a page. */
  renderer: () => DatumFormRendererElement | undefined;
  /** Whether the element has a form, drawn or still being built, or a card saying why its journeys could not start. */
  hasForm: () => boolean;
  /** Whether the journeys card is up, which keeps the renderer hidden. */
  waitsForJourneys: () => boolean;
  text: (key: FormAlertText) => string;
}

/** The element's alerts, all marked `data-form-error`. */
export class FormAlerts {
  /** A definition could not be put in place (a failed `src`, a refused one): the card says so, until a definition arrives or `src` changes. */
  public definitionFailed = false;

  private readonly host: FormAlertsHost;

  constructor(host: FormAlertsHost) {
    this.host = host;
  }

  /**
   * The notice a refused definition draws inside the element: `data-form-error`, `role="alert"`,
   * the error's message, and for a formula refusal one line per problem (where, then the text).
   * The renderer has no runtime to paint then, so without this the page would be blank.
   */
  public showFormError(error: unknown): HTMLElement {
    this.clearFormError();
    const notice = document.createElement("div");
    notice.setAttribute("data-form-error", "");
    notice.setAttribute("role", "alert");
    const message = document.createElement("p");
    message.className = "form-error__message";
    message.textContent = error instanceof Error ? error.message : String(error);
    notice.append(message);
    const problems = (error as { problems?: unknown } | null)?.problems;
    if (Array.isArray(problems) && problems.length > 0) {
      const list = document.createElement("ul");
      list.className = "form-error__problems";
      for (const problem of problems as Array<{ where?: unknown; message?: unknown }>) {
        const item = document.createElement("li");
        const where = document.createElement("code");
        where.textContent = String(problem.where ?? "");
        item.append(where, document.createTextNode(` ${String(problem.message ?? "")}`));
        list.append(item);
      }
      notice.append(list);
    }
    this.host.root().insertBefore(notice, this.host.renderer() ?? null);
    return notice;
  }

  /**
   * The card a definition that could not be put in place leaves: the form's alert marked
   * `data-definition-error`, worded by the form's `definitionUnavailable` text for the person
   * filling in the form. The reason (address, status) stays with `datum-error` and the console.
   * It is drawn only when the element has no form at all: the renderer is hidden so its
   * "Loading form…" line does not stand beside the card. An element that holds a definition, drawn
   * or still being built, keeps that form and says nothing over it, as it does for any refused
   * definition; so does one showing why its journeys could not start. The card stays until a
   * definition arrives or `src` changes or goes (see {@link clearDefinitionFailure}), through any
   * rebuild in between.
   */
  public showDefinitionUnavailable(): void {
    if (this.host.hasForm()) {
      return;
    }
    this.definitionFailed = true;
    // Before the element is connected there is no shadow tree yet: connecting draws the card.
    const renderer = this.host.renderer();
    if (!renderer) {
      return;
    }
    this.host.root().querySelector("[data-definition-error]")?.remove();
    this.showFormError(new Error(this.host.text("definitionUnavailable"))).setAttribute("data-definition-error", "");
    renderer.hidden = true;
  }

  /** Takes the definition card down and brings the renderer (and its loading line, while there is no form) back. */
  public clearDefinitionFailure(): void {
    if (!this.definitionFailed) {
      return;
    }
    this.definitionFailed = false;
    this.host.root().querySelector("[data-definition-error]")?.remove();
    const renderer = this.host.renderer();
    if (renderer && !this.host.waitsForJourneys()) {
      renderer.hidden = false;
    }
  }

  /** The alert the form's PDF button leaves when the PDF module is missing: `data-form-error` with `data-pdf-error`, worded by the form's `pdfUnavailable` text. */
  public showPdfUnavailable(): void {
    this.showFormError(new Error(this.host.text("pdfUnavailable"))).setAttribute("data-pdf-error", "");
  }

  /** Takes down what the last build said of the form. */
  public clearFormError(): void {
    // The definition card is not a build's to take down: no build mends a definition that never came.
    this.host.root().querySelector("[data-form-error]:not([data-definition-error])")?.remove();
  }

  /**
   * The card a journey form leaves when its runtime did not arrive: the form's alert
   * (`data-form-error`, `role="alert"`) marked `data-journeys-error`, worded by the form's
   * `journeysUnavailable` text, with a Retry button (`data-journeys-retry`, worded by `retry`)
   * that builds again, the chunk asked for anew. The renderer is hidden meanwhile: it has no form
   * to draw, and its "Loading form…" would never end.
   */
  public showJourneysUnavailable(again: () => void): void {
    const card = this.showFormError(new Error(this.host.text("journeysUnavailable")));
    card.setAttribute("data-journeys-error", "");
    const retry = document.createElement("button");
    retry.type = "button";
    retry.setAttribute("data-journeys-retry", "");
    retry.textContent = this.host.text("retry");
    retry.addEventListener("click", again);
    card.append(retry);
    this.host.renderer()!.hidden = true;
  }

  /** Takes the journeys card down and shows the renderer again, when a build replaces a failed one. */
  public clearJourneysUnavailable(): void {
    this.host.root().querySelector("[data-journeys-error]")?.remove();
    this.host.renderer()!.hidden = false;
  }
}
