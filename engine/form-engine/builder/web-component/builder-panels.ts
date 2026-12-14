/**
 * The builder's docked panels, as one import: the palette, the canvas, the inspector and the
 * Form panel, the base they extend, and `defineBuilderPanels`, which registers their tags. Each
 * panel lives in a file of its own under `panels/`; this module names them all for the shell,
 * the lazy panels and the hosts that import them from here.
 */
import { canDefineCustomElements } from "../../render/web-component/custom-element-base.js";
import { defineDatumLocaleSelectElement } from "../../render/web-component/locale-select-element.js";
import {
  DATUM_BUILDER_TOOLBAR_TAG,
  DATUM_BUILDER_CANVAS_TAG,
  DATUM_BUILDER_PROPERTIES_TAG,
  DATUM_BUILDER_FORM_PANEL_TAG
} from "./panels/panel-shared.js";
import { DatumBuilderPropertiesElement } from "./panels/inspector-element.js";
import { DatumBuilderFormPanelElement } from "./panels/form-panel-element.js";
import { DatumBuilderCanvasElement } from "./panels/canvas-element.js";
import { DatumBuilderToolbarElement } from "./panels/toolbar-element.js";

export {
  describeUnsavedChanges,
  DATUM_BUILDER_TOOLBAR_TAG,
  DATUM_BUILDER_CANVAS_TAG,
  DATUM_BUILDER_PROPERTIES_TAG,
  DATUM_BUILDER_FORM_PANEL_TAG
} from "./panels/panel-shared.js";
export type { BuilderOpenPanelDetail, FormulaFunctionsSource } from "./panels/panel-shared.js";
export { BuilderPanelElement, PANEL_TITLE_STYLES } from "./panels/panel-element.js";
export { DatumBuilderToolbarElement } from "./panels/toolbar-element.js";
export { DatumBuilderCanvasElement } from "./panels/canvas-element.js";
export type { CanvasTryForm } from "./panels/canvas-element.js";
export { DatumBuilderPropertiesElement } from "./panels/inspector-element.js";
export type { InspectorSubject, FormPanelModeSettings } from "./panels/inspector-element.js";
export { DatumBuilderFormPanelElement } from "./panels/form-panel-element.js";

export type { BuilderTrySubmitDetail } from "../try-it/try-it-types.js";

export function defineBuilderPanels(): void {
  if (!canDefineCustomElements()) {
    return;
  }
  defineDatumLocaleSelectElement();
  if (!customElements.get(DATUM_BUILDER_TOOLBAR_TAG)) {
    customElements.define(DATUM_BUILDER_TOOLBAR_TAG, DatumBuilderToolbarElement);
  }
  if (!customElements.get(DATUM_BUILDER_CANVAS_TAG)) {
    customElements.define(DATUM_BUILDER_CANVAS_TAG, DatumBuilderCanvasElement);
  }
  if (!customElements.get(DATUM_BUILDER_PROPERTIES_TAG)) {
    customElements.define(DATUM_BUILDER_PROPERTIES_TAG, DatumBuilderPropertiesElement);
  }
  if (!customElements.get(DATUM_BUILDER_FORM_PANEL_TAG)) {
    customElements.define(DATUM_BUILDER_FORM_PANEL_TAG, DatumBuilderFormPanelElement);
  }
}
