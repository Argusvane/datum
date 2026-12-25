import type { BuilderTextOptions } from "../../form-engine/builder/logic/builder-texts.js";
import type { AssistantsSettingsView } from "../../form-engine/builder/web-component/panels/assistants-settings.js";
import type { FormulaSettingsView } from "../../form-engine/builder/web-component/panels/formula-settings.js";
import {
  inspectorGroupHtml,
  inspectorTabGroups,
  panelDrawContext,
  type IdentityPanelOptions,
  type ModeSettingsGroupView,
  type PanelGroup,
  type PropertiesPanelOptions
} from "../../form-engine/builder/web-component/shared/properties-panel.js";
import type { RulesTabOptions } from "../../form-engine/builder/web-component/shared/inspector-fields.js";
import type { InspectorEntryTab } from "../../form-engine/builder/property-editor/inspector-index-model.js";
import type { ComponentNode } from "../../form-engine/core/schema/types.js";

/*
 * One group of the inspector's panel, drawn as the panel draws it (its draw context, its tab's
 * groups, each group's markup), for a test that reads that group on its own: the Logic tab, the
 * Style options, or one of the Form panel's own sections.
 */

const FORM_ROOT: ComponentNode = { id: "root", type: "form", configuration: {} };

function groupsHtml(
  tab: InspectorEntryTab,
  options: Partial<PropertiesPanelOptions>,
  pick: (group: PanelGroup) => boolean
): string {
  const context = panelDrawContext(undefined, FORM_ROOT, { tab, idEditable: false, isRoot: true, ...options });
  return inspectorTabGroups(tab, undefined, context)
    .filter(pick)
    .map((group) => inspectorGroupHtml(group, context))
    .join("");
}

/** The sections the author folded, for a section drawn open or not. */
const folded = (id: string, open: boolean): ReadonlySet<string> => new Set(open ? [] : [id]);

/** The Logic tab's rows inside the tab: its line, each rule (or a step's ways), New rule for ways. */
export function rulesTabMarkup(rules: RulesTabOptions): string {
  return groupsHtml("rules", { rules, isRoot: false }, () => true);
}

/** The Style tab's options; nothing when the binding declares none. */
export function styleOptionsMarkup(view: PropertiesPanelOptions["styleOptions"], words?: BuilderTextOptions): string {
  return groupsHtml(
    "style",
    { ...(view ? { styleOptions: view } : {}), words },
    (group) => group.kind === "styleOptions"
  );
}

/** The Form panel's Identity section. */
export function identitySectionMarkup(
  identity: IdentityPanelOptions,
  open: boolean,
  words?: BuilderTextOptions
): string {
  return groupsHtml(
    "properties",
    { identity, words, collapsedSections: folded("identity", open) },
    (group) => group.kind === "formSection" && group.id === "identity"
  );
}

/** A mode's section of the Form panel; nothing without rows. */
export function modeSectionMarkup(group: ModeSettingsGroupView, open: boolean, words?: BuilderTextOptions): string {
  return groupsHtml(
    "properties",
    { modeSettings: [group], words, collapsedSections: folded(`mode-${group.mode}`, open) },
    (drawn) => drawn.kind === "modeSection"
  );
}

/** The Form panel's Formulas section. */
export function formulasSectionMarkup(view: FormulaSettingsView, open: boolean): string {
  return groupsHtml(
    "properties",
    { formulaSettings: view, collapsedSections: folded("formulas", open) },
    (group) => group.kind === "formSection" && group.id === "formulas"
  );
}

/** The Form panel's Browser assistants section. */
export function assistantsSectionMarkup(view: AssistantsSettingsView, open: boolean): string {
  return groupsHtml(
    "properties",
    { assistantsSettings: view, collapsedSections: folded("assistants", open) },
    (group) => group.kind === "formSection" && group.id === "assistants"
  );
}
