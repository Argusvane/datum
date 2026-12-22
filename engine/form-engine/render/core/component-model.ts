import { ownValue, type FormState } from "../../core/state/form-state.js";
import { kernelEntryKeyParts } from "../../core/state/submittable-fold.js";
import type { ComponentNode } from "../../core/schema/types.js";
import type { FormError } from "../../core/errors/form-error.js";
import { buildAccessibilitySemantics } from "../../core/accessibility/accessibility-semantics.js";
import { workedOutTextOwner } from "../../core/journey/worked-out-text.js";
import { addressOf, resolveText } from "../../core/localization/translations.js";
import {
  BUTTON_COMPONENT_TYPE,
  readButtonAction,
  readButtonSignature,
  readButtonSize,
  readButtonVariant
} from "../../core/schema/button.js";
import { HTML_COMPONENT_TYPE, htmlBlockIdPrefix, sanitizeStaticHtml } from "../../core/schema/static-html.js";
import { IMAGE_COMPONENT_TYPE, readImageConfiguration } from "../../core/schema/image.js";
import {
  FILE_COMPONENT_TYPE,
  readFileAttachments,
  readFileUploadConfiguration
} from "../../core/schema/file-upload.js";
import { readGridColumnCount } from "../../core/schema/grid.js";
import { readLengthLimits } from "../../core/schema/length-limits.js";
import { readControlHints } from "../../core/schema/control-hints.js";
import { readComponentClassNames } from "../../core/schema/component-classes.js";
import type { ComponentOptionState } from "./component-options.js";
import { buildRowKeys, collectionPathOf, createValuePathResolver } from "../../core/tree/data-scope.js";
import { parseComponentPath, stringifyComponentPath } from "../../core/tree/component-path.js";
import { rowsCapOf } from "../../core/schema/data-grid.js";
import { resolveFieldLocking } from "./render-policy.js";
import { isBlockingError, wordComponentErrors } from "./error-wording.js";

import { LAYOUT_CONTAINER_TYPES } from "../../registry/engine-component-types.js";
import { baseTypeOf } from "../../registry/kinds.js";
import { asRecord } from "../../core/util/values.js";
import type {
  ContainerDescriptor,
  LayoutSpec,
  RenderCollectionRows,
  RenderComponentModel,
  RenderModelContext,
  RenderRowScope
} from "./component-model-types.js";

// The model's types, and the context it is built with, are their own module's.
export type {
  ContainerDescriptor,
  LayoutSpec,
  RenderCollectionRows,
  RenderComponentModel,
  RenderFileModel,
  RenderImageModel,
  RenderModelContext,
  RenderNotice,
  RenderRowScope
} from "./component-model-types.js";

/**
 * How many entries a collection holds in the answers: one past the highest entry index any key
 * `collectionPath[n].…` carries. The runtime keeps a key for every field of every row it draws,
 * an empty one included, so a row with nothing typed in yet is still counted. `rowsCap` is the
 * most rows a collection may hold (`FormRuntime.rowsCap`); absent, 500.
 */
export function collectionEntryCount(
  values: Readonly<Record<string, unknown>>,
  collectionPath: string,
  rowsCap?: number
): number {
  const prefix = `${collectionPath}[`;
  let count = 0;
  for (const key of Object.keys(values)) {
    if (!key.startsWith(prefix)) {
      continue;
    }
    const parts = kernelEntryKeyParts(key);
    if (parts !== undefined && parts.collection === collectionPath && parts.index + 1 > count) {
      count = parts.index + 1;
    }
  }
  // A key naming an entry far past the rest is drawn no further than a collection may hold.
  const cap = rowsCapOf(rowsCap);
  return count > cap ? cap : count;
}

/** The id of the line under a worked-out value's copy, which describes its control. */
export function workedOutNoteId(fieldId: string): string {
  return `${fieldId}__worked-out`;
}

export function layoutForNode(node: ComponentNode): LayoutSpec {
  if (!LAYOUT_CONTAINER_TYPES.has(node.type)) {
    return { kind: "stack" };
  }
  // The same reading the grid's column slots come from, so a grid's cells and its tracks
  // never disagree about how many columns there are.
  return { kind: "grid", columns: readGridColumnCount(node.configuration) };
}

/** Layout descriptor for every container node (has children), keyed by component id. */
export function buildContainerLayouts(root: ComponentNode): Record<string, ContainerDescriptor> {
  // No prototype: a container whose id is `__proto__` is an entry like any other.
  const out = Object.create(null) as Record<string, ContainerDescriptor>;
  const walk = (node: ComponentNode): void => {
    if (!node.children) {
      return;
    }
    out[node.id] = {
      type: node.type,
      layout: layoutForNode(node),
      slotIds: Object.keys(node.children)
    };
    for (const group of Object.values(node.children)) {
      for (const child of group) {
        walk(child);
      }
    }
  };
  walk(root);
  return out;
}

export function flattenComponentTree(root: ComponentNode): ComponentNode[] {
  const nodes: ComponentNode[] = [];

  const walk = (node: ComponentNode): void => {
    nodes.push(node);
    if (!node.children) {
      return;
    }
    for (const group of Object.values(node.children)) {
      for (const child of group) {
        walk(child);
      }
    }
  };

  walk(root);
  return nodes;
}

/** A plain (non-localized) string configuration value; `undefined` when absent or empty. */
function readStringConfiguration(configuration: unknown, key: string): string | undefined {
  const value = asRecord(configuration)[key];
  return typeof value === "string" && value.length > 0 ? value : undefined;
}

function readBooleanConfiguration(configuration: unknown, key: string): boolean {
  return asRecord(configuration)[key] === true;
}

/** Reads a text a component authors: a non-empty string in the form's default language. */
function readTextConfiguration(configuration: unknown, key: string): string | undefined {
  return readStringConfiguration(configuration, key);
}

export function buildComponentModels(
  root: ComponentNode,
  state: Omit<FormState, "validation"> & Partial<Pick<FormState, "validation">>,
  optionStates: Record<string, ComponentOptionState>,
  context: RenderModelContext
): RenderComponentModel[] {
  const models: RenderComponentModel[] = [];
  const valuePathFor = createValuePathResolver(root);
  const rowKeys = buildRowKeys(root);

  /**
   * Each component's errors by the entry key they were raised at (`<id>\0items[3].name`), in the
   * order the component's list holds them: grouped once, on the first row asking, rather than
   * filtered from the whole list for every row.
   */
  let errorsByEntry: Map<string, FormError[]> | undefined;
  const errorsAtEntry = (componentId: string, valuePath: string): FormError[] => {
    if (errorsByEntry === undefined) {
      errorsByEntry = new Map();
      for (const [id, list] of context.errorsByComponent ?? []) {
        for (const error of list) {
          if (error.path === undefined) {
            continue;
          }
          const key = `${id}\u0000${stringifyComponentPath(error.path)}`;
          const at = errorsByEntry.get(key);
          if (at === undefined) {
            errorsByEntry.set(key, [error]);
          } else {
            at.push(error);
          }
        }
      }
    }
    return [...(errorsByEntry.get(`${componentId}\u0000${valuePath}`) ?? [])];
  };

  /**
   * Where a model drawn in a row keeps its answer and its ids: the entry's value
   * path, the instance path its accessibility ids are suffixed with, and the row.
   */
  interface RowInstance {
    valuePath: string;
    idPath: string;
    row: RenderRowScope;
  }

  const buildOne = (
    node: ComponentNode,
    parentId: string | undefined,
    slotId: string | undefined,
    depth: number,
    containerPath: string[],
    instance?: RowInstance
  ): RenderComponentModel => {
    // In a row: the node's state in that entry where its rules are read per entry.
    const entry = instance !== undefined ? `${instance.row.collectionPath}[${instance.row.index}]` : undefined;
    const effective =
      (entry !== undefined ? context.rowStateOf?.(entry, node.id) : undefined) ?? context.effectiveStates?.get(node.id);
    const configReadOnly = readBooleanConfiguration(node.configuration, "readOnly");
    const configDisabled = readBooleanConfiguration(node.configuration, "disabled");
    const configHidden = readBooleanConfiguration(node.configuration, "hidden");

    const visible = effective ? effective.visible : !configHidden;
    // A worked-out value's copy takes the form field's state, but is never a control
    // the person can change: the browser works its value out.
    const workedOut = context.workedOutComponents?.has(node.id) === true;
    const { readOnly, disabled, lockedByMode } = resolveFieldLocking({
      readOnlyByMode: context.readOnlyByMode,
      workedOut,
      effective,
      configured: { readOnly: configReadOnly, disabled: configDisabled }
    });
    // Required OR Required when: the runtime's map already ORs the tick in, and a
    // map that leaves a component out (a test's, a host's) still shows its tick.
    const inRow = entry !== undefined ? context.rowRequiredOf?.(entry, node.id) : undefined;
    const required =
      (inRow ?? context.requiredByComponent?.get(node.id)) === true ||
      readBooleanConfiguration(node.configuration, "required");
    // In a row, only the errors raised at that entry's key are the control's.
    const errors =
      instance === undefined
        ? [...(context.errorsByComponent?.get(node.id) ?? [])]
        : errorsAtEntry(node.id, instance.valuePath);
    const locale = context.locale ?? "en";
    // A component's texts are strings in the form's default language; the map and the host's
    // catalog word them for the locale at `components › <id> › <property>`.
    const sources = { translations: context.translations, catalog: context.translationCatalog };
    const text = (property: string): string | undefined => {
      const authored = readTextConfiguration(node.configuration, property);
      return authored === undefined
        ? undefined
        : resolveText(authored, addressOf.component(workedOutTextOwner(node, property), property), locale, sources);
    };
    const description = text("description");
    const layout = layoutForNode(node);

    const tooltip = text("tooltip");

    const base = baseTypeOf(node.type, context.kinds);
    const lengths = readLengthLimits(node.configuration);
    // A counted field describes its limit to the control beside its description.
    const characterCount = lengths.characterCount === true && (base === "text" || base === "textarea");

    const accessibility = buildAccessibilitySemantics({
      componentId: node.id,
      // A row's control carries its entry's path in its ids, so they are unique per row and
      // the same on every repaint.
      ...(instance !== undefined ? { path: parseComponentPath(instance.idPath) } : {}),
      required,
      readonly: readOnly,
      disabled,
      errors,
      hasDescription: description !== undefined,
      hasCount: characterCount,
      ...(context.accessibilityOptions ? { options: context.accessibilityOptions } : {})
    });
    if (workedOut) {
      // The line saying the value is worked out describes the control, after its own help.
      accessibility.ariaDescribedBy.splice(
        accessibility.descriptionId !== undefined ? 1 : 0,
        0,
        workedOutNoteId(accessibility.fieldId)
      );
    }

    const valuePath = instance?.valuePath ?? context.valuePathOverrides?.get(node.id) ?? valuePathFor(node.id);
    const rowKey = rowKeys.get(node.id);

    return {
      id: node.id,
      type: node.type,
      valuePath,
      ...(rowKey !== undefined ? { rowKey } : {}),
      node,
      label: text("label") ?? node.id,
      description,
      placeholder: text("placeholder"),
      tooltip,
      prefix: text("prefix"),
      suffix: text("suffix"),
      pattern: readStringConfiguration(node.configuration, "pattern"),
      minLength: lengths.minLength,
      maxLength: lengths.maxLength,
      characterCount,
      ...readControlHints(node.configuration),
      classNames: readComponentClassNames(node.configuration),
      hideLabel: readBooleanConfiguration(node.configuration, "hideLabel"),
      value: ownValue(state.values, valuePath),
      // `?.` on `validation` too: a state a test or a designer builds by hand may leave it out.
      ...(state.validation?.pending?.has(valuePath) === true ? { pending: true as const } : {}),
      visible,
      disabled,
      readOnly,
      lockedByMode,
      errors,
      blockingErrors: errors.filter(isBlockingError),
      // Worded once the whole list is built (`wordComponentErrors`): a catalog layers down the parent chain.
      errorMessages: [],
      notices: [],
      accessibility,
      optionState: optionStates[node.id] ?? {
        componentId: node.id,
        status: "not-applicable",
        items: []
      },
      parentId,
      slotId,
      depth,
      containerPath: [...containerPath],
      layout,
      isLayoutContainer: layout.kind !== "stack",
      buttonAction: node.type === BUTTON_COMPONENT_TYPE ? readButtonAction(node.configuration) : undefined,
      buttonVariant: node.type === BUTTON_COMPONENT_TYPE ? readButtonVariant(node.configuration) : undefined,
      buttonSize: node.type === BUTTON_COMPONENT_TYPE ? readButtonSize(node.configuration) : undefined,
      buttonSignature: node.type === BUTTON_COMPONENT_TYPE ? readButtonSignature(node.configuration) : undefined,
      staticHtml:
        node.type === HTML_COMPONENT_TYPE
          ? // The instance's id (a row's path in it), so each row of a repeating section mints its own ids.
            sanitizeStaticHtml(text("content") ?? "", { idPrefix: htmlBlockIdPrefix(accessibility.fieldId) })
          : undefined,
      image:
        node.type === IMAGE_COMPONENT_TYPE
          ? {
              ...readImageConfiguration(node.configuration),
              alt: text("alt") ?? ""
            }
          : undefined,
      file:
        base === FILE_COMPONENT_TYPE
          ? {
              ...readFileUploadConfiguration(node.configuration),
              attachments: readFileAttachments(ownValue(state.values, valuePath))
            }
          : undefined,
      ...(workedOut ? { workedOut: true } : {}),
      ...(instance !== undefined ? { row: instance.row } : {})
    };
  };

  /**
   * A collection-bound container's rows: its children drawn once per entry the
   * answers hold, each at `collectionPath[i].<row key>`, its ids suffixed by that entry path.
   */
  const buildRows = (
    owner: ComponentNode,
    collectionPath: string,
    depth: number,
    containerPath: string[]
  ): RenderCollectionRows => {
    const count = collectionEntryCount(state.values, collectionPath, context.rowsCap);
    const entries: RenderComponentModel[][] = [];
    for (let index = 0; index < count; index += 1) {
      const entryKey = context.entryKeys?.get(collectionPath)?.[index];
      const row: RenderRowScope = {
        collectionPath,
        index,
        ownerId: owner.id,
        ...(entryKey !== undefined ? { rowKey: entryKey } : {})
      };
      const out: RenderComponentModel[] = [];
      const entryPath = `${collectionPath}[${index}]`;
      const walkRow = (
        node: ComponentNode,
        parentId: string,
        slotId: string,
        nodeDepth: number,
        path: string[]
      ): void => {
        const rowKey = rowKeys.get(node.id);
        const valuePath =
          rowKey !== undefined
            ? `${entryPath}.${rowKey}`
            : (context.valuePathOverrides?.get(node.id) ?? valuePathFor(node.id));
        const model = buildOne(node, parentId, slotId, nodeDepth, path, {
          valuePath,
          idPath: rowKey !== undefined ? valuePath : `${entryPath}.${node.id}`,
          row
        });
        out.push(model);
        if (!node.children) {
          return;
        }
        // A collection-bound container inside a row is drawn as a plain group of that row, its
        // binding ignored: its entries would otherwise be one list shared
        // by every row of the outer one. Nested repeating structures are not supported; the
        // builder's grid slot refuses them.
        const childPath = LAYOUT_CONTAINER_TYPES.has(node.type) ? [...path, node.id] : path;
        for (const [childSlotId, group] of Object.entries(node.children)) {
          for (const child of group) {
            walkRow(child, node.id, childSlotId, nodeDepth + 1, childPath);
          }
        }
      };
      for (const [childSlotId, group] of Object.entries(owner.children ?? {})) {
        for (const child of group) {
          walkRow(child, owner.id, childSlotId, depth + 1, containerPath);
        }
      }
      entries.push(out);
    }
    return { collectionPath, entries };
  };

  const walk = (
    node: ComponentNode,
    parentId: string | undefined,
    slotId: string | undefined,
    depth: number,
    containerPath: string[],
    inCollection: boolean
  ): void => {
    const model = buildOne(node, parentId, slotId, depth, containerPath);
    models.push(model);
    if (!node.children) {
      return;
    }
    const childContainerPath = LAYOUT_CONTAINER_TYPES.has(node.type) ? [...containerPath, node.id] : containerPath;
    // A collection-bound container below the root: its rows beside its template. One
    // inside another's template is a plain group of the outer row, so it has none.
    const collectionPath = parentId !== undefined && !inCollection ? collectionPathOf(node) : undefined;
    if (collectionPath !== undefined) {
      model.rows = buildRows(node, collectionPath, depth, childContainerPath);
    }
    for (const [childSlotId, group] of Object.entries(node.children)) {
      for (const child of group) {
        walk(child, node.id, childSlotId, depth + 1, childContainerPath, inCollection || collectionPath !== undefined);
      }
    }
  };

  walk(root, undefined, undefined, 0, [], false);
  wordComponentErrors(models, {
    ...context.wording,
    locale: context.locale ?? "en",
    translations: context.translations,
    translationCatalog: context.translationCatalog
  });
  return models;
}
