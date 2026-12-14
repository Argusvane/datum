/**
 * The form's translatable texts as the Languages workspace lists them: every text a component's
 * editor declares, the form's own and the documents' beside it, each with its default and the
 * address its translations are kept at. Kept apart from the controller, which reads the tree,
 * the editors and the map they are listed from.
 */
import type { PropertyEditorField, TranslationCatalog } from "../../core/schema/contracts.js";
import { enginePluralAddresses, engineTexts } from "../languages/engine-texts.js";
import type { ComponentNode } from "../../core/schema/types.js";
import { TABS_COMPONENT_TYPE } from "../../render/core/tab-descriptors.js";
import { isInlineOption } from "../../core/schema/inline-options.js";
import { resolveLocalizedText } from "../../core/localization/localized-text.js";
import {
  addressKey,
  addressOf,
  addressOfPropertyPath,
  isSafeSegment,
  resolveText,
  type FormTranslations,
  type TextAddress
} from "../../core/localization/translations.js";
import { FORM_ROOT_COMPONENT_TYPE } from "../property-editor/inspector-model.js";
import { composePropertyEditor } from "../property-editor/editor-composer.js";
import type { ControllerInternals } from "./controller-internals.js";
import { readPropertyPath } from "../../core/tree/property-path.js";
import { isRecord } from "../../core/util/values.js";
import type { TranslatableText } from "./controller-types.js";
import { chromeTextRows, tabLabelAddress } from "./translation-rules.js";

/**
 * Where the text a component's editor declares at `propertyPath` is translated: the module's own
 * addresses first (`print.note` and a tab's caption are among them), else — for any other
 * nested property of a component it does not name — the property's path under the component's id,
 * which is where the renderer resolves it. Never for the form root, whose texts are the module's
 * to name.
 */
export function addressOfText(node: ComponentNode, propertyPath: string, formRoot: boolean): TextAddress | undefined {
  const known = addressOfPropertyPath(node, propertyPath, formRoot);
  if (known !== undefined || formRoot) {
    return known;
  }
  const segments = propertyPath.split(".");
  const [head] = segments;
  if (
    segments.length < 2 ||
    head === "options" ||
    head === "messages" ||
    head === "chrome" ||
    head === "tabs" ||
    !isSafeSegment(node.id) ||
    !segments.every(isSafeSegment)
  ) {
    return undefined;
  }
  return { kind: "components", owner: node.id, path: segments };
}

/** The texts every field has when its editor declares none of its own (the inspector's defaults), and the form root's. */
export const FIELD_TEXT_FIELDS: PropertyEditorField[] = [
  { id: "label", type: "localized-text", propertyPath: "label", label: "Label" },
  { id: "description", type: "localized-text", propertyPath: "description", label: "Description" }
];

export const ROOT_TEXT_FIELDS: PropertyEditorField[] = [
  { id: "title", type: "localized-text", propertyPath: "title", label: "Form title" },
  { id: "description", type: "localized-text", propertyPath: "description", label: "Description" }
];

/**
 * The default of every text the form words — the tree's and the outside documents' — and of
 * the engine's own words (their English), by {@link addressKey}.
 */
export function defaultsByAddress(controller: ControllerInternals): Map<string, string> {
  const defaults = new Map(allTexts(controller).map((text) => [addressKey(text.address), text.default]));
  for (const text of [...engineTexts(), ...enginePluralAddresses()]) {
    defaults.set(addressKey(text.address), text.default);
  }
  return defaults;
}

/**
 * Every text of the form with its default: the tree's ({@link translatableTexts}) and the
 * journeys' and layouts' (`OutsideDocument.texts`). The list Make default swaps and a
 * translation's `source` is read against.
 */
export function allTexts(
  controller: ControllerInternals
): Array<{ address: TextAddress; default: string; tree?: TranslatableText }> {
  const texts: Array<{ address: TextAddress; default: string; tree?: TranslatableText }> = controller
    .translatableTexts()
    .map((text) => ({ address: text.address, default: text.default, tree: text }));
  const seen = new Set(texts.map((text) => addressKey(text.address)));
  for (const document of controller.outsideDocuments?.() ?? []) {
    for (const text of document.texts()) {
      if (!seen.has(addressKey(text.address))) {
        seen.add(addressKey(text.address));
        texts.push({ address: text.address, default: text.default });
      }
    }
  }
  return texts;
}

export function textsOf(
  controller: ControllerInternals,
  root: ComponentNode,
  isForm: boolean,
  options: { group?: string | undefined; groupLabel?: string | undefined },
  labelSources: {
    translations: FormTranslations | undefined;
    catalog: TranslationCatalog | undefined;
  } = controller.labelSources()
): TranslatableText[] {
  const words = controller.builderWords();
  const sources = labelSources;
  const texts: TranslatableText[] = [];
  const visit = (node: ComponentNode): void => {
    const config = isRecord(node.configuration) ? node.configuration : {};
    const formRoot = isForm && node.id === root.id;
    const ownDefault = config[formRoot ? "title" : "label"];
    const own =
      typeof ownDefault === "string" && ownDefault.length > 0
        ? resolveText(
            ownDefault,
            formRoot ? addressOf.form("title") : addressOf.component(node.id, "label"),
            controller.locale,
            sources
          )
        : "";
    const ownLabel = (): string => {
      if (own.length > 0) {
        return own;
      }
      return formRoot ? words.text("controller.formLabel") : node.id;
    };
    const componentLabel = options.groupLabel ?? ownLabel();
    const componentId = options.group ?? node.id;
    const listed = new Set<string>();
    const add = (
      propertyPath: string,
      label: string,
      address: TextAddress | undefined,
      def: string,
      section?: string,
      owner = componentId,
      ownerLabel = componentLabel
    ): void => {
      if (!address || listed.has(`${owner}\u0000${propertyPath}`)) {
        return;
      }
      listed.add(`${owner}\u0000${propertyPath}`);
      texts.push({
        componentId: owner,
        componentLabel: ownerLabel,
        propertyPath,
        label,
        default: def,
        address,
        ...(section !== undefined ? { section } : {})
      });
    };
    // The texts the component's editor declares as translatable strings (`localized-text`),
    // whether or not the author has typed them yet: the composed editor's own fields, else the
    // ones every field (or the form root) has. Listed whether or not a condition shows them now.
    const composed = composePropertyEditor(
      controller.capabilitiesFor(node.type),
      { component: node },
      controller.componentEditorFor(node.type)
    );
    if (composed) {
      const sectionOf = new Map<string, string | undefined>();
      for (const section of composed.sections) {
        const title = resolveLocalizedText(section.title, controller.locale);
        for (const id of section.fieldIds) {
          sectionOf.set(id, title);
        }
      }
      let declared = composed.fields;
      if (composed.fields.length === 0) {
        declared = node.type === FORM_ROOT_COMPONENT_TYPE ? ROOT_TEXT_FIELDS : FIELD_TEXT_FIELDS;
      }
      for (const field of declared) {
        if (field.type !== "localized-text") {
          continue;
        }
        const stored = readPropertyPath(config, field.propertyPath);
        add(
          field.propertyPath,
          resolveLocalizedText(field.label, controller.locale) ?? field.propertyPath,
          addressOfText(node, field.propertyPath, formRoot),
          typeof stored === "string" ? stored : "",
          sectionOf.get(field.id)
        );
      }
    }
    // A tabs container's captions are named by the tab's own id (never its place), and past the
    // ones its editor declares are still resolved by the renderer (the live renderer's container features).
    if (node.type === TABS_COMPONENT_TYPE) {
      const tabs = Array.isArray(config.tabs) ? config.tabs : [];
      tabs.forEach((tab: unknown, index) => {
        const id = isRecord(tab) ? tab.id : undefined;
        if (typeof id !== "string" || id.length === 0) {
          return;
        }
        const caption = (tab as { label?: unknown }).label;
        add(
          `tabs.${index}.label`,
          words.text("controller.tabLabel", { n: index + 1 }),
          tabLabelAddress(node.id, id),
          typeof caption === "string" ? caption : ""
        );
      });
    }
    // The validation messages the form or the component words, by their code.
    if (isRecord(config.messages)) {
      for (const [code, value] of Object.entries(config.messages)) {
        if (code.trim().length === 0 || typeof value !== "string") {
          continue;
        }
        const propertyPath = `messages.${code}`;
        add(
          propertyPath,
          words.text("controller.messageLabel", { code }),
          addressOfPropertyPath(node, propertyPath, formRoot),
          value
        );
      }
    }
    // Inline options (a label always, a description when the option has one), by their value.
    if (!formRoot && Array.isArray(config.options)) {
      config.options.forEach((option: unknown, index) => {
        if (!isInlineOption(option)) {
          return;
        }
        const quoted = `“${option.value}”`;
        add(
          `options.${index}.label`,
          quoted,
          addressOfPropertyPath(node, `options.${index}.label`, false),
          // `isInlineOption` lets through an option with no label.
          (option.label as string | undefined) ?? ""
        );
        if (option.description !== undefined) {
          add(
            `options.${index}.description`,
            `${quoted} · description`,
            addressOfPropertyPath(node, `options.${index}.description`, false),
            option.description
          );
        }
      });
    }
    // The printed form's running header and footer slots: the ones the author wrote, each a
    // template whose translation keeps its placeholders. A slot left to its default has no
    // words of the author's to translate.
    if (formRoot && isRecord(config.print)) {
      for (const band of ["header", "footer"] as const) {
        const slots = (config.print as Record<string, unknown>)[band];
        for (const slot of ["start", "end"] as const) {
          const text = isRecord(slots) ? (slots as Record<string, unknown>)[slot] : undefined;
          if (typeof text === "string" && text.length > 0) {
            const key =
              `controller.print${band === "header" ? "Header" : "Footer"}${slot === "start" ? "Start" : "End"}` as const;
            add(`print.${band}.${slot}`, words.text(key), addressOf.printSlot(band, slot), text);
          }
        }
      }
    }
    // The form's header and footer parts, by their id; listed under the form.
    if (formRoot) {
      for (const row of chromeTextRows(config)) {
        add(
          row.propertyPath,
          `“${row.partId}” · ${row.property}`,
          addressOf.chrome(row.partId, row.property),
          row.text
        );
      }
    }
    for (const group of Object.values(node.children ?? {})) {
      for (const child of group) {
        visit(child);
      }
    }
  };
  visit(root);
  return texts;
}
