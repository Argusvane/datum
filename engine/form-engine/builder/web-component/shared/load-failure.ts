/**
 * Tells the host that a chunk of the builder did not arrive: a composed, bubbling `datum-error`
 * (`file.unavailable`) from `target`, its `message` in the builder's words, `cause` the load's own error.
 */
export function reportLoadFailure(target: EventTarget, message: string, cause: unknown): void {
  target.dispatchEvent(
    new CustomEvent("datum-error", {
      bubbles: true,
      composed: true,
      detail: { code: "file.unavailable", message, cause }
    })
  );
}
