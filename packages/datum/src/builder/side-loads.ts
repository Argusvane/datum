/**
 * The loads of <datum-form-builder>'s designer sides: the PDF and Journeys modes are chunks,
 * fetched only for a side that is on and a workspace that is shown. What the page asked of a side
 * while its chunk was coming follows once it registers; a chunk that fails leaves an inline card
 * with Retry (absent-code resilience).
 */
import {
  JOURNEY_BUILDER_MODE,
  escapeHtml,
  type BuilderWorkspace,
  type DatumBuilderElement,
  type JourneyBuilderMode,
  type PdfBuilderMode
} from "@argusvane/datum-engine";

import type { DatumFormBuilderElement } from "../builder-element.js";
import { reportError } from "../support.js";

/** A designer side: the PDF layouts or the journeys, each a mode of its own chunk. */
export type DesignerSide = "pdf" | "journeys";

/** What {@link SideLoads} reads of the element it serves. */
export interface SideLoadsHost {
  /** The element: whether it is on the page, which features it has, its shadow root (the status card's), and where a failure is reported. */
  element: Pick<DatumFormBuilderElement, "featureEnabled"> & HTMLElement;
  /** The inner builder, once it is built. */
  builder: () => DatumBuilderElement | undefined;
  /** A side's registered mode, if any. */
  modeOf: (side: DesignerSide) => PdfBuilderMode | JourneyBuilderMode | undefined;
  /** Forgets a side's mode that was made but never put on the bar. */
  dropMode: (side: DesignerSide) => void;
  /** Whether the bar may offer the side's workspace. */
  workspaceShown: (side: DesignerSide) => boolean;
  /** The side a `workspaces` list makes the builder's whole page, if any. */
  designerAlone: () => DesignerSide | undefined;
  /** Leaves the side to be applied by the next flush, without asking for one. */
  pend: (side: DesignerSide) => void;
  /** Asks for the side to be applied again. */
  request: (side: DesignerSide) => void;
}

/** The designer sides' loads, what waits on them, and the cards they leave. */
export class SideLoads {
  /**
   * Each apply bumps the side's `token`, so a load that resolves after the `features` list drops
   * the side, a hidden workspace or a later apply registers nothing; `loading` says a load is in
   * flight, for a switch to that side asked for meanwhile. `failed` says the side's chunk failed to
   * load: an inline card with Retry says so, and the next flush (a reconnect, any change, Retry)
   * tries the chunk again.
   */
  private readonly loads: Record<DesignerSide, { token: number; loading: boolean; failed: boolean }> = {
    pdf: { token: 0, loading: false, failed: false },
    journeys: { token: 0, loading: false, failed: false }
  };
  /** A designer workspace (`"pdf"`, `"journeys"`) asked for while its mode's chunk was coming: entered once it registers. */
  public pendingWorkspace: BuilderWorkspace | undefined;
  /** A side (`mode`, `setMode`) asked for while its mode's chunk was coming: put on the page once it registers, unless the author moved on meanwhile. */
  public pendingMode: string | undefined;
  /** While a late mode registers and catches up: the builder's own workspace and mode events then are not the author moving on. */
  public registeringLate = false;
  /** The status card's markup as last written, so it is written only when it changes. */
  public statusMarkup = "";
  /** Sides whose chunk failed: asked for again on a reconnect or Retry, never by an unrelated flush. */
  public readonly failed = new Set<DesignerSide>();
  /** Sides the author pressed Retry on and whose chunk is still coming: the card stays, busy, so focus has somewhere to stay. */
  private readonly retrying = new Set<DesignerSide>();

  private readonly host: SideLoadsHost;

  constructor(host: SideLoadsHost) {
    this.host = host;
  }

  /**
   * Registers a side that is on and has no mode yet, from its chunk. None is fetched for a hidden
   * workspace. Once a builder on the page has the module (`loaded`), it registers at once, as it
   * did when it was part of the bundle. Otherwise `load` fetches it, under a new token: a load that
   * resolves after a later apply or cancel registers nothing; one that resolves while the element
   * is off the page is registered by the next connect's flush, from the module then in; one that
   * resolves after the side went off, its workspace was hidden or its mode came another way only
   * brings the status cards up to date.
   */
  public load<M>(
    builder: DatumBuilderElement,
    side: DesignerSide,
    loaded: () => M | undefined,
    load: () => Promise<M>,
    register: (module: M) => void
  ): void {
    const host = this.host;
    if (!host.workspaceShown(side)) {
      this.cancel(side);
      return;
    }
    const ready = loaded();
    if (ready) {
      this.cancel(side);
      // Also the module that came while the element was off the page: what was asked meanwhile follows.
      this.registerLate(builder, side, () => register(ready));
      return;
    }
    const state = this.loads[side];
    const token = (state.token += 1);
    state.loading = true;
    state.failed = false;
    load().then(
      (module) => {
        if (token !== state.token) {
          return;
        }
        state.loading = false;
        if (!host.element.isConnected) {
          // Registered by the next connect's flush, from the module now in.
          host.pend(side);
          return;
        }
        if (
          host.builder() !== builder ||
          host.modeOf(side) ||
          !host.element.featureEnabled(side) ||
          !host.workspaceShown(side)
        ) {
          this.syncStatus();
          return;
        }
        this.registerLate(builder, side, () => register(module));
      },
      (error: unknown) => {
        if (token !== state.token) {
          return;
        }
        this.loadFailed(side, error);
      }
    );
  }

  /** Drops a side's load in flight, if any (its late result registers nothing), and its failure. */
  public cancel(side: DesignerSide): void {
    const state = this.loads[side];
    state.token += 1;
    state.loading = false;
    state.failed = false;
  }

  /**
   * A side's mode chunk failed (absent-code resilience): `datum-error`, the inline card
   * with Retry, and the side back in `pending`, so the next flush — a reconnect, any change, Retry
   * — asks for the chunk again (the loaders forget a failed load). The rest of the builder works on.
   */
  private loadFailed(side: DesignerSide, error: unknown): void {
    const state = this.loads[side];
    state.loading = false;
    state.failed = true;
    if (this.pendingWorkspace === side) {
      this.pendingWorkspace = undefined;
    }
    // The author may have asked for the side's mode too (mode="journeys"): a later Retry must not yank them there.
    if (this.pendingMode === side) {
      this.pendingMode = undefined;
    }
    this.failed.add(side);
    this.syncStatus();
    reportError(
      this.host.element,
      "file.unavailable",
      side === "pdf" ? "The PDF side could not be loaded" : "The Journeys side could not be loaded",
      error
    );
  }

  /** Retry on a failed side's card: the chunk is asked for again now. A second press while it is coming does nothing. */
  public retry(side: DesignerSide): void {
    if (this.retrying.has(side)) {
      return;
    }
    this.failed.delete(side);
    this.retrying.add(side);
    this.loads[side].failed = false;
    this.host.request(side);
  }

  /**
   * Registers a side's mode, then lets what the page asked for meanwhile follow
   * ({@link afterLate}). A registration that throws is reported as `datum-error` and shown as
   * the side's failure card, never an unhandled rejection; the side is tried again on the next flush.
   */
  private registerLate(builder: DatumBuilderElement, side: DesignerSide, register: () => void): void {
    this.registeringLate = true;
    try {
      register();
      this.loads[side].failed = false;
      this.afterLate(builder, side);
    } catch (error) {
      // A mode made but never put on the bar is no mode: the seed keeps the side's block.
      const made = this.host.modeOf(side);
      if (made && !builder.modes.some((mode) => mode.id === made.id)) {
        this.host.dropMode(side);
      }
      this.loadFailed(side, error);
      return;
    } finally {
      this.registeringLate = false;
    }
    this.syncStatus();
  }

  /** Whether a side's mode is loading, failed or registered . */
  public state(side: DesignerSide): "loading" | "failed" | "ready" | "none" {
    const { loading, failed } = this.loads[side];
    if (this.host.modeOf(side)) {
      return "ready";
    }
    if (failed) {
      return "failed";
    }
    return loading ? "loading" : "none";
  }

  /**
   * The inline card for a side whose chunk failed — role alert, the builder's words, a Retry
   * button — and, for a designer alone (`workspaces="pdf"`), the loading card in the builder's
   * place until its mode registers. Written only when it changes.
   */
  public syncStatus(): void {
    const root = this.host.element.shadowRoot!;
    const host = root.querySelector<HTMLElement>("[data-mode-status]");
    const builder = this.host.builder();
    if (!host || !builder) {
      return;
    }
    const cards: string[] = [];
    // One of the builder's words (`shell.load.*`), asked of the inner builder so the cards say what the shell's cards say.
    const word = (key: string): string => escapeHtml(builder.shellText(key));
    const alone = this.host.designerAlone();
    for (const side of ["pdf", "journeys"] as const) {
      const state = this.state(side);
      const name = side === "pdf" ? "layouts" : "journeys";
      if (state !== "loading") {
        this.retrying.delete(side);
      }
      // The failure card; after Retry it stays while the chunk comes (busy: the same button, aria-disabled so it keeps focus).
      const busy = state === "loading" && this.retrying.has(side);
      const retry =
        state === "failed" || busy
          ? `<button type="button" data-mode-retry="${side}"${busy ? ' aria-disabled="true" aria-busy="true"' : ""}>${word("shell.load.retry")}</button>`
          : "";
      if (state === "failed") {
        cards.push(
          `<div role="alert" data-mode-failed="${side}"><p><strong>${word(`shell.load.failed.${name}`)}</strong></p><p>${word("shell.load.check")}</p>${retry}</div>`
        );
      } else if (busy || (state === "loading" && alone === side)) {
        // Busy after Retry, with its button; for a designer alone, the loading card in the builder's place, with none.
        cards.push(`<div role="status" data-mode-loading="${side}"><p>${word(`shell.load.${name}`)}</p>${retry}</div>`);
      }
    }
    const markup = cards.join("");
    if (markup !== this.statusMarkup) {
      this.statusMarkup = markup;
      // The Retry button the author pressed is replaced with the card: put focus on the new one.
      const hadFocus = host.contains(root.activeElement);
      host.innerHTML = markup;
      host.hidden = markup === "";
      if (hadFocus) {
        host.querySelector<HTMLElement>("[data-mode-retry]")?.focus();
      }
    }
    // A designer alone shows no form editor while its mode is coming or failed.
    const awaited = alone ? this.state(alone) : "none";
    const hideBuilder = awaited === "loading" || awaited === "failed";
    if (builder.hidden !== hideBuilder) {
      builder.hidden = hideBuilder;
    }
  }

  /** Whether `id` names the PDF or Journeys side while its mode's chunk is still coming. */
  public loading(id: string): boolean {
    let side: DesignerSide | undefined;
    if (id === "pdf") {
      side = "pdf";
    } else if (id === JOURNEY_BUILDER_MODE) {
      side = "journeys";
    }
    return side !== undefined && this.loads[side].loading && !this.host.modeOf(side);
  }

  /**
   * A mode registered after its chunk came: what the page asked for meanwhile follows —
   * the workspace a host switched to, else the side `mode` names — as the flush that registered
   * it in one go would have done. The mode's own registration (`addMode`) is the one repaint.
   */
  private afterLate(builder: DatumBuilderElement, id: string): void {
    if (this.pendingWorkspace === id) {
      this.pendingWorkspace = undefined;
      this.pendingMode = undefined;
      builder.setWorkspace(id as BuilderWorkspace);
      return;
    }
    // The side asked for (`mode`, `setMode`) while it was coming, unless the author moved on
    // meanwhile; a designer alone (`workspaces="pdf"`) always opens on its own side.
    const wanted = this.pendingMode === id || this.host.designerAlone() === id;
    if (this.pendingMode === id) {
      this.pendingMode = undefined;
    }
    if (wanted && builder.mode !== id && builder.modes.some((mode) => mode.id === id)) {
      builder.setMode(id);
    }
  }
}
