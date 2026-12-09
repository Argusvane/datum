import type { UnregisterReason } from "@argusvane/datum-engine/agent";
import { isChunkLoadError } from "./chunk-load-error.js";
import { reportError } from "./support.js";

/** What the slot asks of an element's attachment: say the page's tools again, and withdraw. */
interface SlotAttachment {
  announce(): void;
  detach(reason: UnregisterReason): void;
}

/**
 * The agent tools' attachment for one element (`<datum-form>`, `<datum-form-builder>`), while the
 * `agent` token is on and the element is on the page: the per-connection controller whose signal
 * unregisters the element, the attachment promise, and the chunk's attachment once it has landed
 * (undefined when the element left before it did). Each element gives its own `load` (when and how
 * the chunk is asked for) and `attach` (the chunk's attach for that element); what an element may
 * call while the token is on, and its refusals, stay the element's own.
 */
export class AgentSlot<M, A extends SlotAttachment> {
  private abort: AbortController | undefined;
  /** The attach in flight or done; forgotten when it failed, so the next {@link sync} asks again. */
  public attachment: Promise<A | undefined> | undefined;
  public live: A | undefined;

  constructor(
    private readonly host: HTMLElement,
    private readonly load: (signal: AbortSignal) => Promise<M | undefined>,
    private readonly attach: (module: M, signal: AbortSignal) => A
  ) {}

  /**
   * Registers or withdraws the agent tools. Wanted with none: a new controller, and the chunk
   * loaded and attached under its signal; wanted with one already: nothing, or the page's tools
   * said again on `reannounce` (a `features` change that kept the token). Not wanted: the
   * registration withdrawn with its reason and the signal aborted, so the browser's tool list
   * follows synchronously. A chunk that does not arrive, or an attach that throws (the host,
   * registerForm, the catalogue), is reported once as `datum-error` and forgotten, so the next call
   * or toggle asks again; whoever awaits {@link attachment} gets the rejection too.
   */
  public sync(wanted: boolean, reannounce?: boolean): void {
    const controller = this.abort;
    if (wanted) {
      if (controller === undefined) {
        const next = (this.abort = new AbortController());
        const { signal } = next;
        // One handler after the attach, not beside it: both failures end in one datum-error and a
        // forgotten attachment.
        const attachment = this.load(signal)
          .then((module) =>
            module === undefined || signal.aborted ? undefined : (this.live = this.attach(module, signal))
          )
          .catch((error: unknown) => {
            if (this.abort === next) {
              this.abort = this.attachment = undefined;
            }
            // Whatever an attach that threw half-way registered goes with its signal.
            next.abort();
            reportError(
              this.host,
              isChunkLoadError(error) ? "file.unavailable" : "agent.attach-failed",
              error instanceof Error ? error.message : String(error),
              error
            );
            throw error;
          });
        attachment.catch(() => {});
        this.attachment = attachment;
      } else if (reannounce) {
        this.live?.announce();
      }
      return;
    }
    if (controller !== undefined) {
      const live = this.live;
      this.abort = this.attachment = this.live = undefined;
      // The detach folds the going registration's account into the element's marks first.
      live?.detach(this.host.isConnected ? "features-changed" : "disconnected");
      controller.abort();
    }
  }
}
