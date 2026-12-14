import type { TextAddress } from "../../core/localization/translations.js";

/**
 * One translatable text of the form as `BuilderController.translatableTexts` lists it: a string in the form's default language and the address its translations live at.
 * The builder still names the text by its `propertyPath` (`label`, `options.2.label`,
 * `messages.required`, `chrome.header.0.text`) to read and write the default; `address`
 * is the same text as the map keys it, by ids and values, never an index.
 */
export interface TranslatableText {
  componentId: string;
  /** The component's own label (the form's title on the root), resolved in the builder's locale. */
  componentLabel: string;
  propertyPath: string;
  /** The inspector's name for the property ("Label", "Pattern message"). */
  label: string;
  /** The inspector section the property sits in, when it has one. */
  section?: string;
  /** The text in the form's default language: what every language without a translation shows. */
  default: string;
  address: TextAddress;
}
