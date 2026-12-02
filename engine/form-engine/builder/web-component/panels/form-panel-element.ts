/**
 * The Form panel (`<datum-builder-form-panel>`): the inspector held on the form's root, under a
 * tag of its own.
 */
import { DatumBuilderPropertiesElement } from "./inspector-element.js";

/**
 * The activity strip's Form panel: the inspector, fixed to the controller's root.
 *
 * A tag of its own rather than a `subject` attribute on the inspector, because the two are
 * different panels in different columns — a page (or a test) reaching for
 * `datum-builder-properties` means the inspector, and would otherwise find whichever of the
 * two came first in the shell's markup.
 */
export class DatumBuilderFormPanelElement extends DatumBuilderPropertiesElement {
  constructor() {
    super();
    // The field, not the setter: a custom element's constructor paints nothing, and the
    // first paint comes with `connectedCallback`.
    this.subjectValue = "root";
  }
}
