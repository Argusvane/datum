/**
 * The schema fields each reference kind covers, as the coverage test names them:
 * `Interface.member` for a field of the definition's types (and the documents beside it),
 * `component:<type>.<propertyPath>` for a property a component declares in its inspector, and
 * `FormTestRef.kind:<kind>` for a kind of name a test scenario records. Kept apart from the
 * registry, which ships in the builder, since only the coverage test reads it.
 */
import type { ReferenceKindId } from "./reference-types.js";

export const REFERENCE_KIND_FIELDS: Readonly<Record<ReferenceKindId, readonly string[]>> = {
  rule: [
    "ComponentNode.rules",
    "ComponentRules.visibleWhen",
    "ComponentRules.requiredWhen",
    "ComponentRules.enabledWhen",
    "ComponentRules.readonlyWhen",
    "ComponentRules.validWhen",
    "ComponentRules.value",
    "ComponentRules.minRows",
    "ComponentRules.maxRows",
    "ComponentRules.defaultValue",
    "ComponentRules.filter",
    "ComponentRules.navigationGating",
    "RuleObject.formula"
  ],
  "row-field": ["CollectionBinding.itemFields"],
  "print-slot": ["PrintSlots.start", "PrintSlots.end"],
  "journey-question": ["JourneyPage.components", "PresentationReference.componentId"],
  "journey-fills": ["PresentationNode.configuration.fills"],
  "journey-value-to": ["PresentationNode.configuration.to"],
  "journey-value-formula": ["PresentationNode.configuration.value"],
  "journey-own-rule": ["PresentationNode.rules"],
  "journey-route-when": ["JourneyRoute.when"],
  "journey-route-to": ["JourneyRoute.to"],
  "journey-review-label": ["JourneyReviewSettings.labels"],
  "journey-default": ["JourneyConfiguration.defaultJourneyId"],
  "pdf-when": ["PdfGeneratedLayout.when", "PdfTemplateLayout.when"],
  "pdf-binding": [
    "component:pdf-field.componentId",
    "component:pdf-repeat.collectionPath",
    "component:pdf-table.collectionPath"
  ],
  "pdf-text": ["component:pdf-text.text", "component:pdf-signature.label"],
  "pdf-expression": ["component:pdf-text.expression"],
  "pdf-source-component": [
    "PdfFieldMappingSource.componentId",
    "component:pdf-widget.source.componentId",
    "component:pdf-area.source.componentId"
  ],
  "pdf-source-path": [
    "PdfFieldMappingSource.path",
    "component:pdf-widget.source.path",
    "component:pdf-area.source.path"
  ],
  "pdf-source-template": [
    "PdfFieldMappingSource.text",
    "component:pdf-widget.source.text",
    "component:pdf-area.source.text"
  ],
  "pdf-source-expression": [
    "PdfFieldMappingSource.expression",
    "component:pdf-widget.source.expression",
    "component:pdf-area.source.expression"
  ],
  "pdf-layout-lang": ["PdfAccessibilityConfiguration.lang"],
  "translation-owner": ["LocaleTranslations.components"],
  "translation-review-label": ["LocaleTranslations.journeys"],
  "translation-print-slot": ["LocaleTranslations.form"],
  "translation-pdf-text": ["LocaleTranslations.pdf"],
  "test-path": ["FormTestRef.kind:path"],
  "test-collection": ["FormTestRef.kind:collection"],
  "test-row-key": ["FormTestRef.kind:rowKey"],
  "test-formula-read": ["FormTestExpectation.formula"],
  "test-pluck": ["FormTestExpectation.formula"],
  "test-page": ["FormTestRef.kind:page"],
  "test-journey": ["FormTestRef.kind:journey"],
  "test-locale": ["FormTestGiven.locale"]
};
