/**
 * The context a validation run hands its stages and hooks: the form values as they stand, what
 * the submission leaves out of them, the requiredness and the Validate rules from the same
 * recompute, the data grids' bounds, and what the controls know beyond the values. Browser-only
 * where it says so: the sandbox works its own out.
 */
import type { FormDefinition } from "../../../core/schema/types.js";
import type { FormState } from "../../../core/state/form-state.js";
import type { CollectionRuntime } from "../collection-runtime.js";
import type { RuntimeOrchestrator } from "../runtime-orchestrator.js";
import type { TranslationCatalog, ValidationContext } from "../../../core/schema/contracts.js";
import type { FieldConstraintsContext } from "../../../validation/core/field-constraints.js";
import type { FieldInputState } from "../../../core/schema/answer-kinds.js";
import { isRecord } from "../../../core/util/values.js";
import { entryKeyOf } from "../answer-shapes.js";

/** What {@link ValidationContexts} reads of the runtime it serves. */
export interface ValidationContextsHost {
  form: FormDefinition;
  orchestrator: RuntimeOrchestrator;
  collectionRuntime: CollectionRuntime;
  rowsCapValue: number;
  rowsCapGiven: boolean;
  inputStates: ReadonlyMap<string, FieldInputState>;
  /** The host's translation catalog as it stands (`setTranslationCatalog` replaces it). */
  translationCatalog: () => TranslationCatalog | undefined;
}

/** The validation contexts of one runtime. */
export class ValidationContexts {
  private readonly host: ValidationContextsHost;

  constructor(host: ValidationContextsHost) {
    this.host = host;
  }

  /** The context a validation run hands its stages and hooks: the answers as they stand in `state`. */
  public of(state: FormState): FieldConstraintsContext {
    const catalog = this.host.translationCatalog();
    return {
      formId: this.host.form.id,
      // Form values only: no stage and no hook is handed a presentation's own answer.
      values: this.host.orchestrator.formValues(state.values),
      // What of them the submission leaves out: the stage judges a field by what a server is
      // sent, so a hidden answer left out is held to no limit and is missing where required.
      ...this.unsentContext(this.host.orchestrator.formValues(state.values)),
      locale: state.locale,
      // The definition's translations: the field-constraints stage words a pattern's
      // own message from them, as the kernel does from the run context, and from the host's
      // catalog too, which wins over the map under the same tag.
      ...(this.host.form.translations !== undefined ? { translations: this.host.form.translations } : {}),
      ...(isRecord(catalog) ? { catalog } : {}),
      // The definition's `kinds` map: the field-constraints stage reads a plugin's or a binding's
      // type as its base engine type, as the kernel does from the run context.
      ...(this.host.form.kinds !== undefined ? { kinds: this.host.form.kinds } : {}),
      // Required OR Required when, from the same recompute: the field-constraints
      // stage holds a field to its `requiredWhen` as the kernel does. Never sent to the sandbox.
      requiredComponents: Object.fromEntries(this.host.orchestrator.requiredComponents()),
      // Each row's own requiredness of a cell whose requiredWhen is read per entry, by its key:
      // what the stage holds that row's cell to in place of the column's.
      requiredRowPaths: this.host.orchestrator.rowRequiredPaths(),
      // The fields whose Validate rule does not hold, from the same recompute: the
      // stage refuses their answers with `rule` as the kernel does. Never sent to the sandbox.
      invalidComponents: this.host.orchestrator.invalidComponents(),
      // Each row's cells whose Validate rule does not hold for that row, by key: the stage
      // refuses that row's answer with `rule`, as the kernel does.
      invalidRowPaths: this.host.orchestrator.rowInvalidPaths(),
      // Each data grid's row-count bounds with its formulas laid over them, from the same
      // recompute: the stage counts the rows against these. Never sent to the sandbox,
      // which works the formulas out itself; absent on a form without a grid.
      ...this.gridBoundsContext(),
      // What the controls know beyond the values. Browser-only, like the above.
      ...this.inputStatesContext()
    };
  }

  /**
   * The data grids' bounds as a context's `dataGridRowBounds`, or nothing on a form without a
   * grid; and the host's row cap as its `rowsCap`, when the host set one.
   */
  private gridBoundsContext(): Pick<FieldConstraintsContext, "dataGridRowBounds" | "rowsCap"> {
    const bounds = this.host.orchestrator.dataGridRowBounds();
    return {
      ...(Object.keys(bounds).length > 0 ? { dataGridRowBounds: bounds } : {}),
      ...(this.host.rowsCapGiven ? { rowsCap: this.host.rowsCapValue } : {})
    };
  }

  /**
   * What the submission leaves out of `values`, as of the last recompute, for the stage's
   * `unsentPaths` and `rowsPosted`: each held answer the fold does not submit, and for a
   * collection that does not submit (hidden and excluded, or cleared) how many rows are posted
   * all the same, as `CollectionRows.withRowsWhole` posts them. Nothing where every answer is sent.
   */
  private unsentContext(
    values: Readonly<Record<string, unknown>>
  ): Pick<FieldConstraintsContext, "unsentPaths" | "rowsPosted"> {
    let unsent: Record<string, true> | undefined;
    for (const key of Object.keys(values)) {
      if (values[key] !== undefined && !this.host.orchestrator.submits(key)) {
        unsent ??= Object.create(null) as Record<string, true>;
        unsent[key] = true;
      }
    }
    let posted: Record<string, number> | undefined;
    for (const [collectionPath, entry] of this.host.collectionRuntime.collections) {
      const state = this.host.orchestrator.effectiveStates().get(entry.componentId);
      if (state === undefined || (state.submitValue && !state.clearValue)) {
        continue;
      }
      let count = 0;
      for (const key of Object.keys(values)) {
        const at = entryKeyOf(key, collectionPath, this.host.rowsCapValue);
        if (at !== undefined && at.index + 1 > count && this.host.orchestrator.submits(key)) {
          count = at.index + 1;
        }
      }
      posted ??= Object.create(null) as Record<string, number>;
      posted[collectionPath] = count;
    }
    return {
      ...(unsent !== undefined ? { unsentPaths: unsent } : {}),
      ...(posted !== undefined ? { rowsPosted: posted } : {})
    };
  }

  /** The recorded input states as a context's `inputStates`, or nothing when there are none. */
  public inputStatesContext(): Pick<ValidationContext, "inputStates"> {
    return this.host.inputStates.size > 0 ? { inputStates: Object.fromEntries(this.host.inputStates) } : {};
  }
}
