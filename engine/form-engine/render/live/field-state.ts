/**
 * The state a field is drawn from, built from its node of the presentation fold: the common state
 * (`baseFieldState`), which a mounted form (mount.ts) and a field preview (field-preview.ts) share,
 * and what the chosen adapter's capabilities make of it (`stateForAdapter`). Nothing here reads a
 * mounted form: what a draw knows of the form comes in as {@link FieldStateForm}.
 */
import { countCharacters } from "../../core/schema/length-limits.js";
import { kindOf } from "../../registry/kinds.js";
import { workedOutNoteId, type RenderComponentModel } from "../core/component-model.js";
import type { PresentationField } from "../core/presentation-tree.js";
import { scalarText } from "../core/scalar-text.js";
import { componentTextOf } from "./component-text.js";
import {
  capabilityOf,
  tooltipIdOf,
  type FieldAdapter,
  type FieldSource,
  type FieldState,
  type FormDrawState,
  type TextFieldState
} from "./contract.js";

/** What a field's state takes from the form it is drawn in. */
export interface FieldStateForm extends Pick<FormDrawState, "mode" | "locale" | "dir" | "busy" | "words"> {
  /** The errors to show in place of the model's own; none on a picture of a field. */
  errors?: readonly string[] | undefined;
}

/** A source's state as a field's hook: loading, failed, or cut to the cap; nothing when it answered plainly. */
function sourceOf(model: RenderComponentModel): FieldSource | undefined {
  const state = model.optionState;
  if (state.status === "loading" || state.status === "error") {
    return state.status;
  }
  return state.truncated !== undefined ? "truncated" : undefined;
}

/**
 * The common state of a field, before the features' per-kind state: its worded errors and notices,
 * the ids that exist, its answer, its flags and the form's words.
 */
export function baseFieldState(node: PresentationField, form: FieldStateForm): FieldState {
  const model = node.model;
  const a11y = model.accessibility;
  const errors = [...(form.errors ?? model.errorMessages ?? [])];
  const notices = (model.notices ?? []).map((notice) => ({
    code: notice.code,
    severity: notice.severity,
    message: notice.message
  }));
  const description =
    typeof model.description === "string" && model.description.trim() !== "" ? model.description : undefined;
  const hintId = description !== undefined ? (a11y.descriptionId ?? `${a11y.fieldId}__description`) : undefined;
  const errorId = errors.length > 0 ? (a11y.errorId ?? `${a11y.fieldId}__error`) : undefined;
  // The worked-out line is its own element under the engine's id (the adapter's, else the renderer's).
  const workedOutText = model.workedOut === true ? form.words("workedOut") : "";
  const workedOutId = workedOutText !== "" ? workedOutNoteId(a11y.fieldId) : undefined;
  // A description of only white space draws no hint, so its id describes nothing.
  const describedBy = a11y.ariaDescribedBy.filter(
    (id) =>
      (id !== a11y.descriptionId || hintId !== undefined) &&
      (id !== a11y.errorId || errorId !== undefined) &&
      (id !== workedOutNoteId(a11y.fieldId) || workedOutId !== undefined)
  );
  if (hintId !== undefined && !describedBy.includes(hintId)) {
    describedBy.unshift(hintId);
  }
  if (workedOutId !== undefined && !describedBy.includes(workedOutId)) {
    describedBy.splice(hintId !== undefined ? describedBy.indexOf(hintId) + 1 : 0, 0, workedOutId);
  }
  if (errorId !== undefined && !describedBy.includes(errorId)) {
    describedBy.push(errorId);
  }
  const value = scalarText(model.value);
  const kind = kindOf(node.base)?.kind;
  const row = model.row;
  const source = sourceOf(model);
  return {
    key: node.key,
    componentId: model.id,
    type: node.type,
    base: node.base,
    ...(kind !== undefined ? { kind } : {}),
    id: a11y.fieldId,
    name: a11y.fieldId,
    valuePath: model.valuePath,
    label: model.label,
    labelId: a11y.labelId,
    hideLabel: model.hideLabel,
    ...(hintId !== undefined && description !== undefined ? { hint: description, hintId } : {}),
    ...(workedOutId !== undefined ? { workedOut: workedOutText, workedOutId } : {}),
    value,
    answer: model.value,
    required: a11y.required,
    readOnly: model.readOnly || form.mode === "readonly",
    disabled: model.disabled || form.mode === "disabled",
    invalid: errors.length > 0,
    errors,
    ...(errors.length > 0 ? { message: errors.join(" ") } : {}),
    ...(errorId !== undefined ? { errorId } : {}),
    notices,
    ...(notices.length > 0 ? { noticeId: a11y.noticeId ?? `${a11y.fieldId}__notice` } : {}),
    describedBy,
    pending: model.pending === true,
    ...(source !== undefined ? { source } : {}),
    busy: form.busy,
    overLimit:
      model.characterCount === true && model.maxLength !== undefined && countCharacters(value) > model.maxLength,
    locale: form.locale,
    dir: form.dir,
    classNames: model.classNames,
    ...(row !== undefined
      ? {
          row: {
            index: row.index,
            label: node.rowLabel ?? "",
            ...(row.rowKey !== undefined ? { rowKey: row.rowKey } : {}),
            collectionPath: row.collectionPath,
            ownerId: row.ownerId
          }
        }
      : {}),
    reveal: node.reveal,
    mode: form.mode,
    words: form.words,
    text: componentTextOf(model.node, form.locale, form.words.words),
    model
  };
}

/**
 * The state after the adapter is chosen: what the adapter draws only in a reduced form folded
 * into the hint (a degraded tooltip, a degraded pending word), the ids of what it does not
 * draw left out of `describedBy`.
 */
export function stateForAdapter(state: FieldState, adapter: FieldAdapter): FieldState {
  let next = state;
  const folded: string[] = [];
  const tooltip = (state as TextFieldState).tooltip ?? state.model.tooltip;
  const foldsTooltip = tooltip !== undefined && tooltip !== "" && capabilityOf(adapter, "tooltip") === "degraded";
  if (foldsTooltip) {
    folded.push(tooltip);
  }
  if (state.pending && capabilityOf(adapter, "pending") === "degraded") {
    folded.push(state.words("fieldPending"));
  }
  // A component that words its own description takes the worked-out line in its hint.
  const foldsWorkedOut = state.workedOut !== undefined && capabilityOf(adapter, "workedOut") === "degraded";
  if (foldsWorkedOut) {
    folded.push(state.workedOut as string);
  }
  if (folded.length > 0) {
    const hintId = state.hintId ?? `${state.id}__description`;
    next = {
      ...next,
      hint: [state.hint, ...folded].filter((part): part is string => part !== undefined && part !== "").join(" "),
      hintId,
      describedBy: next.describedBy.includes(hintId) ? next.describedBy : [hintId, ...next.describedBy]
    };
    if (foldsTooltip) {
      delete (next as TextFieldState).tooltip;
    }
    if (foldsWorkedOut) {
      const { workedOut: _line, workedOutId: lineId, ...rest } = next;
      next = { ...rest, describedBy: next.describedBy.filter((id) => id !== lineId) };
    }
  }
  if (tooltip !== undefined && tooltip !== "" && capabilityOf(adapter, "tooltip") === "drawn") {
    // The bubble is a description of the control, read after the field's own description.
    const id = tooltipIdOf(state.id);
    if (!next.describedBy.includes(id)) {
      // The hint may be one only the folding above made.
      const at = next.hintId !== undefined ? next.describedBy.indexOf(next.hintId) + 1 : 0;
      const ids = [...next.describedBy];
      ids.splice(at, 0, id);
      next = { ...next, describedBy: ids };
    }
  }
  const drops: string[] = [];
  const countId = state.model.accessibility.countId;
  if (countId !== undefined && capabilityOf(adapter, "characterCount") === "none") {
    drops.push(countId);
  }
  if (state.noticeId !== undefined && capabilityOf(adapter, "notice") === "none") {
    drops.push(state.noticeId);
  }
  if (drops.length > 0) {
    next = { ...next, describedBy: next.describedBy.filter((id) => !drops.includes(id)) };
  }
  return next;
}
