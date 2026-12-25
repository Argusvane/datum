/**
 * A component type's settings as capabilities, one property each: what a binding's plugin lists for
 * the types it adds. Each offers one field in the inspector and writes it to the configuration key
 * of the same name.
 */
import type { CapabilityDefinition, PropertyEditorField } from "./contracts.js";
import { mergeConfiguration } from "./merge-configuration.js";

/** The setting `id`, edited as `field` says, at the configuration key `id` unless the field names another path. */
export const property = (
  id: string,
  field: Omit<PropertyEditorField, "id" | "propertyPath"> & { propertyPath?: string }
): CapabilityDefinition => ({
  id,
  version: "1.0.0",
  configureEditor: () => ({ fields: [{ id, propertyPath: id, ...field }] }),
  apply: mergeConfiguration
});

/** A setting of plain text. */
export const text = (id: string, label: string, description?: string): CapabilityDefinition =>
  property(id, { type: "text", label, ...(description !== undefined && { description }) });

/** A setting worded in the form's languages. */
export const words = (id: string, label: string, description?: string): CapabilityDefinition =>
  property(id, { type: "localized-text", label, ...(description !== undefined && { description }) });

/** A setting that is on or off. */
export const flag = (id: string, label: string, description?: string): CapabilityDefinition =>
  property(id, { type: "boolean", label, ...(description !== undefined && { description }) });
