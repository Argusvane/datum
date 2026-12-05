import type { ChildrenDefinition, ComponentNode, SlotDefinition } from "../../core/schema/types.js";
import type { ComponentRegistry } from "../../registry/components/component-registry.js";
import { configuredSlotIds } from "../../render/core/tab-slots.js";

export interface ParentConstraints {
  children?: ChildrenDefinition | undefined;
  /**
   * What a slot the type does not declare takes — a grid's columns, the slots of a type known
   * only by name — when not anything: a presentation's own layout takes page-only fields and
   * the form's fields alone. Absent: anything goes there.
   */
  otherSlots?: Omit<SlotDefinition, "id"> | undefined;
}

/** The type of the form's root component. */
const ROOT_TYPE = "form";

export type ParentConstraintsResolver = (componentType: string) => ParentConstraints | undefined;

export function createParentConstraintsResolverFromRegistry(registry: ComponentRegistry): ParentConstraintsResolver {
  return (componentType: string): ParentConstraints | undefined => {
    try {
      const component = registry.resolve(componentType);
      return {
        children: component.children
      };
    } catch {
      // Unknown component types are treated as unconstrained until registered.
      return undefined;
    }
  };
}

function resolveSlot(children: ChildrenDefinition | undefined, slotId: string): SlotDefinition | undefined {
  return children?.slots.find((slot) => slot.id === slotId);
}

/** The slot `parent`'s type declares under `slotId`, else what its undeclared slots take; `undefined` when neither says. */
function slotOf(
  parent: ComponentNode,
  slotId: string,
  resolveParentConstraints?: ParentConstraintsResolver
): { constraints: ParentConstraints | undefined; slot: Omit<SlotDefinition, "id"> | undefined } {
  const constraints = resolveParentConstraints?.(parent.type);
  return { constraints, slot: resolveSlot(constraints?.children, slotId) ?? constraints?.otherSlots };
}

export function canAcceptInSlot(
  parent: ComponentNode,
  child: ComponentNode,
  slotId: string,
  existingCount: number,
  resolveParentConstraints?: ParentConstraintsResolver
): { ok: boolean; reason?: string } {
  // The form is the root, once: it is never a child (a second form root would be two forms in one).
  if (child.type === ROOT_TYPE) {
    return { ok: false, reason: "A form cannot be placed inside another component" };
  }
  const { constraints, slot } = slotOf(parent, slotId, resolveParentConstraints);

  if (!slot) {
    // A registered type that declares no children (every leaf: a text field, a button) takes none.
    if (constraints && !constraints.children && !constraints.otherSlots) {
      return { ok: false, reason: `A ${parent.type} component does not take children` };
    }
    // A type whose slots are open by design keeps its undeclared slots open: one that declares
    // none statically (a grid's columns follow its configuration), or a slot its configuration
    // declares (a tab added to a tabs container). A type that declares its slots takes none
    // else: the renderer would never draw a child put there. A type the registry does not know
    // stays unconstrained until it is registered.
    const declared = constraints?.children?.slots;
    if (declared !== undefined && declared.length > 0 && !(configuredSlotIds(parent) ?? []).includes(slotId)) {
      return { ok: false, reason: `A ${parent.type} component has no slot ${slotId}` };
    }
    return { ok: true };
  }

  if (!slot.multiple && existingCount > 0) {
    return { ok: false, reason: `Slot ${slotId} does not allow multiple children` };
  }

  if (slot.max !== undefined && existingCount >= slot.max) {
    return { ok: false, reason: slot.maxMessage ?? `Slot ${slotId} reached max children ${slot.max}` };
  }

  if (slot.allowedTypes && slot.allowedTypes.length > 0 && !slot.allowedTypes.includes(child.type)) {
    return {
      ok: false,
      reason: `Child type ${child.type} is not allowed in slot ${slotId}`
    };
  }

  return { ok: true };
}

/**
 * Whether a child may leave `parent`'s `slotId`, moved to another slot or deleted: the slot's
 * `min` is the fewest children it keeps, so a child it holds no more than `min` of stays.
 * `existingCount` is what the slot holds before the child leaves. A slot that keeps no number
 * lets any child go.
 */
export function canLeaveSlot(
  parent: ComponentNode,
  slotId: string,
  existingCount: number,
  resolveParentConstraints?: ParentConstraintsResolver
): { ok: boolean; reason?: string } {
  const { slot } = slotOf(parent, slotId, resolveParentConstraints);
  if (slot?.min !== undefined && existingCount - 1 < slot.min) {
    return { ok: false, reason: `Slot ${slotId} needs at least ${slot.min} ${slot.min === 1 ? "child" : "children"}` };
  }
  return { ok: true };
}

/**
 * Whether a child may move to another position within `parent`'s `slotId`: a slot with
 * `allowReorder: false` keeps its children in the order they are in.
 */
export function canReorderInSlot(
  parent: ComponentNode,
  slotId: string,
  resolveParentConstraints?: ParentConstraintsResolver
): { ok: boolean; reason?: string } {
  const { slot } = slotOf(parent, slotId, resolveParentConstraints);
  if (slot?.allowReorder === false) {
    return { ok: false, reason: `Slot ${slotId} does not allow reordering its children` };
  }
  return { ok: true };
}
