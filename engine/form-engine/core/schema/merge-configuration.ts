import type { ComponentNode } from "./types.js";

/** `component` with a capability's configuration written over its own, key by key. */
export function mergeConfiguration(component: ComponentNode, configuration: unknown): ComponentNode {
  if (!configuration || typeof configuration !== "object" || Array.isArray(configuration)) {
    return component;
  }
  const base =
    component.configuration && typeof component.configuration === "object" && !Array.isArray(component.configuration)
      ? (component.configuration as Record<string, unknown>)
      : {};
  return { ...component, configuration: { ...base, ...(configuration as Record<string, unknown>) } };
}
