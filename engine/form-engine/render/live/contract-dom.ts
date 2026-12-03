/**
 * The binding contract's DOM: the state hooks and marks the renderer writes and finds by, the
 * button attributes, a tooltip's id, and the event a binding problem is reported by
 * (`contract.ts` re-exports them).
 */
// ── DOM contract ───────────────────────────────────────────────────────────────────────────

/**
 * The attributes the renderer writes on every field wrapper, and only the renderer: bindings
 * never write them, and host or binding overrides never remove them. Boolean hooks are present
 * or absent; `data-kind` holds the base type (`date`, `radio`), `data-source` the source state.
 */
export const STATE_HOOKS = [
  "data-kind",
  "data-required",
  "data-invalid",
  "data-readonly",
  "data-disabled",
  "data-over-limit",
  "data-source",
  "data-pending"
] as const;

export type StateHook = (typeof STATE_HOOKS)[number];

/** On every field wrapper: the component id, and where its answer lives (a grid row's own path). */
export const FIELD_ID_ATTRIBUTE = "data-component-id";
export const VALUE_PATH_ATTRIBUTE = "data-value-path";
/** On every container's wrapper. */
export const CONTAINER_ID_ATTRIBUTE = "data-container-id";
/** The field wrapper's instance key (internal: how the renderer finds a field again). */
export const INSTANCE_ATTRIBUTE = "data-instance";

/**
 * Marks an adapter draws and the renderer's behaviour finds by (all inside a field's wrapper).
 * An adapter that draws one gets the behaviour; one that does not gets none, and nothing breaks.
 *
 * - File fields: the renderer sets `data-file-drag` on the wrapper while a file is dragged over
 *   it (the binding's CSS draws the state). A polite live region marked `data-file-status`
 *   (`data-file-announce` too, where picks are to be read out) is filled with what a pick or a
 *   removal did; one marked `data-file-drop-status` hears a drag entering and leaving. A press
 *   that starts inside an element marked `data-file-button` sets `data-file-press` on the
 *   wrapper until it ends.
 * - Tooltips: `data-tooltip` is the container of a mark (`data-tooltip-mark`, the focusable
 *   control) and its bubble. The renderer sets `data-dismissed` on the container while Escape or
 *   the mark's key has closed it, until pointer and focus have left; the binding's CSS shows the
 *   bubble on hover or focus unless it is dismissed.
 */
export const FILE_DRAG_ATTRIBUTE = "data-file-drag";
export const FILE_PRESS_ATTRIBUTE = "data-file-press";
export const FILE_STATUS_ATTRIBUTE = "data-file-status";
export const FILE_ANNOUNCE_ATTRIBUTE = "data-file-announce";
export const FILE_DROP_STATUS_ATTRIBUTE = "data-file-drop-status";
export const FILE_BUTTON_ATTRIBUTE = "data-file-button";
export const TOOLTIP_ATTRIBUTE = "data-tooltip";
export const TOOLTIP_MARK_ATTRIBUTE = "data-tooltip-mark";
export const TOOLTIP_DISMISSED_ATTRIBUTE = "data-dismissed";

/**
 * Buttons: a control an adapter draws for a `button` component carries `data-button-action` (the
 * configured action, on the element a press lands on) and, for a signed submit,
 * `data-button-signature`. The renderer's buttons module hears the press and reports it as
 * `datum-form-action` {componentId, action, signature?}; an adapter draws no handler of its own.
 */
export const BUTTON_ACTION_ATTRIBUTE = "data-button-action";
export const BUTTON_SIGNATURE_ATTRIBUTE = "data-button-signature";

/**
 * The id a drawn tooltip's bubble carries. The renderer adds it to `describedBy` (after the
 * description) for an adapter that answers tooltip `drawn`, so the help is a real description of
 * the control; the adapter puts it on the bubble.
 */
export function tooltipIdOf(fieldId: string): string {
  return `${fieldId}__tooltip`;
}

/** The event a binding problem is reported by, on the shadow root's host. */
export const BINDING_ERROR_EVENT = "datum-binding-error";

/** `datum-binding-error`'s detail. */
export interface BindingErrorDetail {
  /** The hook or stage that failed: `assets`, `render`, `when` (an adapter's `when` threw: it counted as not holding), `template`, `after`, `ready`, `connect`, `focus`, `self-check`, `ids` (a described-by id a binding-written field names and nothing carries), ... */
  hook: string;
  /** The field's instance key or the component id, when the problem is one field's. */
  id?: string;
  message: string;
  url?: string;
  problems?: readonly string[];
}
