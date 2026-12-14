/**
 * The Submit button a new form starts with, and the one Try it's notice adds to a form that has
 * none: one definition of it, so the id, the type, the label and the action are the same wherever
 * the builder makes it. Plain functions with nothing to load, for any bundle to take.
 */
import type { ComponentNode } from "../core/schema/types.js";

/** The button as a component node: a form with no way to send it is the first thing a new author meets. */
export function starterSubmitButton(): ComponentNode {
  return { id: "submit", type: "button", configuration: { label: "Submit", action: "submit" } };
}

/**
 * Whether `node` is still the button {@link starterSubmitButton} makes: nothing about it set
 * beyond its label and action, and nothing inside. The empty form's prompt, File > New's
 * "nothing to lose" and the agent read it, so a form holding only this button counts as not
 * started; an add that names no position goes before it when it closes its slot.
 */
export function isStarterSubmitButton(node: ComponentNode): boolean {
  const { id, type, configuration, children, ...rest } = node;
  const set = Object.entries(configuration ?? {}).filter(([, value]) => value !== undefined);
  const { label, action } = (configuration ?? {}) as { label?: unknown; action?: unknown };
  return (
    id === "submit" &&
    type === "button" &&
    set.length === 2 &&
    label === "Submit" &&
    action === "submit" &&
    // A key written as `undefined` (a spread copy, a cast) counts as not set.
    Object.values(children ?? {}).every((group: ComponentNode[] | undefined) => (group?.length ?? 0) === 0) &&
    Object.values(rest).every((value: unknown) => value === undefined)
  );
}

/**
 * Whether a button anywhere in the tree submits the form: `action` `submit`, or `download`,
 * which submits and saves the file. Try it's missing-submit notice, the builder element's
 * Download warning and the agent's form check read it. The agent's own `isSubmitButton`
 * leaves `download` out on purpose and is not this test.
 */
export function hasSubmitButton(node: ComponentNode): boolean {
  if (node.type === "button") {
    const action = (node.configuration as { action?: unknown } | undefined)?.action;
    if (action === "submit" || action === "download") {
      return true;
    }
  }
  // A tree a host or an agent hands over may hold a missing slot; it holds no button.
  return Object.values<ComponentNode[] | undefined>(node.children ?? {}).some((group) =>
    (group ?? []).some((child) => hasSubmitButton(child))
  );
}
