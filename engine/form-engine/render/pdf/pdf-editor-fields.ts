/** The property-editor fields the PDF components are described with. */
import type { PropertyEditorField } from "../../core/schema/contracts.js";

export function number(
  id: string,
  propertyPath: string,
  label: string,
  extra: Partial<PropertyEditorField> = {}
): PropertyEditorField {
  return { id, type: "number", propertyPath, label, ...extra };
}

export function boolean(
  id: string,
  propertyPath: string,
  label: string,
  extra: Partial<PropertyEditorField> = {}
): PropertyEditorField {
  return { id, type: "boolean", propertyPath, label, ...extra };
}

export function text(
  id: string,
  propertyPath: string,
  label: string,
  extra: Partial<PropertyEditorField> = {}
): PropertyEditorField {
  return { id, type: "text", propertyPath, label, ...extra };
}

export function localized(
  id: string,
  propertyPath: string,
  label: string,
  extra: Partial<PropertyEditorField> = {}
): PropertyEditorField {
  return { id, type: "localized-text", propertyPath, label, ...extra };
}
