// Which drawn row, or which collection-bound container as a whole, an error is shown against:
// the summary, a grid's legend and the first-error focus read these. error-wording.ts
// re-exports every one of them.
import type { FormError } from "../../core/errors/form-error.js";
import { kernelIsEmptyValue } from "../../core/schema/answer-kinds.js";
import { kernelKindBase } from "../../core/schema/component-kinds.js";
import type { ComponentNode } from "../../core/schema/types.js";
import { kernelFoldHoldsOwnAnswer } from "../../core/state/submittable-fold.js";
import { stringifyComponentPath } from "../../core/tree/component-path.js";
import type { RenderCollectionRows, RenderComponentModel } from "./component-model.js";

/**
 * Every model drawn in a row of a collection-bound container, by its value path
 * (`items[1].sku`): what an error raised at an entry's key is shown against, in the summary
 * ("Row 2: Quantity") and when focus goes to it.
 */
export function rowModelsByValuePath(output: {
  readonly components: readonly RenderComponentModel[];
}): Map<string, RenderComponentModel> {
  const out = new Map<string, RenderComponentModel>();
  const visit = (rows: RenderCollectionRows): void => {
    for (const entry of rows.entries) {
      for (const model of entry) {
        if (!out.has(model.valuePath)) {
          out.set(model.valuePath, model);
        }
        if (model.rows !== undefined) {
          visit(model.rows);
        }
      }
    }
  };
  for (const model of output.components) {
    if (model.rows !== undefined) {
      visit(model.rows);
    }
  }
  return out;
}

/** The row-drawn model an error belongs to: the one at the error's path, when it is an entry's key. */
export function rowModelOfError(
  rowModels: ReadonlyMap<string, RenderComponentModel>,
  error: FormError
): RenderComponentModel | undefined {
  if (rowModels.size === 0 || error.path === undefined) {
    return undefined;
  }
  const model = rowModels.get(stringifyComponentPath(error.path));
  return model !== undefined && model.id === error.componentId ? model : undefined;
}

/**
 * The collection-bound container a cell error belongs to as a whole: an
 * error on a field of a grid's row template that no drawn row owns — raised at an index-free
 * path (`orders.pick`, `option.notAllowed` naming the refused cells in `parameters.keys`), or
 * at an entry the form does not draw. It is drawn under the grid's legend, and the summary and
 * the first-error focus go to the grid. `undefined` for an error a row owns, for the grid's own
 * and for any field outside a grid.
 */
export function gridOfCellError(
  componentsById: ReadonlyMap<string, RenderComponentModel>,
  rowModels: ReadonlyMap<string, RenderComponentModel>,
  error: FormError
): RenderComponentModel | undefined {
  if (error.componentId === undefined || rowModelOfError(rowModels, error) !== undefined) {
    return undefined;
  }
  const model = componentsById.get(error.componentId);
  if (model === undefined || model.rows !== undefined) {
    return undefined;
  }
  for (let id = model.parentId; id !== undefined;) {
    const parent = componentsById.get(id);
    if (parent === undefined) {
      return undefined;
    }
    if (parent.rows !== undefined) {
      return parent;
    }
    id = parent.parentId;
  }
  return undefined;
}

/**
 * Where a grid's too-few-rows error (`rows.min`) sends the person: the value path of the first
 * control that can take focus (shown, not disabled) in the first drawn row that is not filled,
 * a row none of whose cells holds an answer `required` would accept, as validation counts the
 * rows (`kernelIsEmptyValue`, each cell by its type through the definition's `kinds` map; a
 * grid nested in the row keeps its own rows and is no cell of this one). A row with no such
 * control is passed over for the next. `undefined` when every drawn row is filled, or none is
 * drawn: the error is then answered by adding a row.
 */
export function unfilledRowTargetOf(grid: RenderComponentModel, kinds?: unknown): string | undefined {
  if (grid.rows === undefined) {
    return undefined;
  }
  const cells = new Set<string>();
  const collect = (node: ComponentNode): void => {
    for (const child of Object.values(node.children ?? {}).flat()) {
      if (child.collection === undefined && kernelKindBase(child.type, kinds) !== "dataGrid") {
        if (kernelFoldHoldsOwnAnswer(child)) {
          cells.add(child.id);
        }
        collect(child);
      }
    }
  };
  collect(grid.node);
  for (const entry of grid.rows.entries) {
    const row = entry.filter((model) => cells.has(model.id));
    if (row.some((model) => !kernelIsEmptyValue(model.value, model.type, kinds))) {
      continue;
    }
    const control = row.find((model) => model.visible && !model.disabled);
    if (control !== undefined) {
      return control.valuePath;
    }
  }
  return undefined;
}
