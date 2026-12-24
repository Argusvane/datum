/**
 * The renderer catalogue's answer writes: `set_answers` (scalars, own `@` answers and whole
 * tables) and `edit_rows` (add, remove, move and update rows). Each write journals the writers
 * before it, so an undo gives every value back to whoever wrote it.
 */
import { rowOperationsOf } from "../../core/schema/data-grid.js";
import { collectionPathOf } from "../../core/tree/data-scope.js";
import type { FieldKind } from "../../registry/kinds.js";
import type { FormRuntime } from "../../runtime/browser/form-runtime.js";
import {
  isNestedCollection,
  kindOf,
  holdsFile,
  readsColumn,
  rowView,
  rowsView,
  settleTables,
  type FieldColumn,
  type RefusedCell,
  type RowView,
  type TableWrite
} from "../answers/index.js";
import { ToolRefusal, type AgentTool, type ToolData } from "../tool-types.js";
import { coerceRows, coerceScalar, type Refusal } from "./coerce.js";
import {
  READ_BUDGET_MS,
  ANSWERS_CAP,
  VALUES_ROW_CAP,
  HANDLE_PROPERTY,
  EXPECTED_REVISION,
  EXPECTED_REVISION_SHORT,
  ELSEWHERE_NOTE,
  type Input,
  nonEmpty,
  type Reading,
  pageRefOf,
  elsewhereOf,
  rowsCapOf,
  ownMaxOf,
  type FormToolsShared
} from "./context.js";
import {
  acceptsFreeText,
  ensureMemo,
  fieldModels,
  fieldOf,
  pageContext,
  rowsInfo,
  shownAt,
  tableOf,
  titleOf,
  type Field
} from "./describe.js";
import { displayOf } from "./display.js";
import {
  featureOff,
  fieldInUse,
  noSuchRow,
  notWritable,
  refProblem,
  resolveRef,
  rowsLimit,
  rowsLocked,
  unknownField,
  writeGuard,
  type ResolvedRef
} from "./guards.js";
import type { FormAgentHost } from "./host.js";
import {
  afterRowRemoved,
  deepEqual,
  markRowsAgent,
  record,
  remapCellMarks,
  rowTypedByPerson,
  storedValues,
  tableWritersOf,
  valueAt,
  writersOf,
  type WritersBefore
} from "./journal.js";
import { refuse, badInput, tooLarge, checkSignal } from "./refusals.js";

interface RefusedWrite {
  path: string;
  code: string;
  message: string;
  hint: string;
  details?: Record<string, unknown>;
}

function refusedOf(path: string, refusal: Refusal): RefusedWrite {
  const out: RefusedWrite = { path, code: refusal.code, message: refusal.message, hint: refusal.hint };
  if (refusal.details !== undefined) {
    out.details = refusal.details;
  }
  return out;
}

interface Accepted {
  ref: string;
  resolved: ResolvedRef;
  kind: FieldKind;
  value: unknown;
  matched?: "value" | "label" | "free";
  coerced?: true;
  rows?: Record<string, unknown>[];
}

/** The `note` when a table written with fewer rows dropped one that held an uploaded file. */
const DROPPED_FILE_NOTE =
  "A row that held an uploaded file is gone from the table. Tell the person; undo_agent_changes brings the file back.";

/** set_answers and edit_rows, in catalogue order. */
export function writeTools(shared: FormToolsShared): AgentTool<Input, FormAgentHost>[] {
  const { host, read, writing, dryRun, afterWrite, noteAutosave } = shared;

  /** The columns whose choices come from a data source the page lets no assistant read: never written, as a single cell is not. */
  const closedColumns = (columns: readonly FieldColumn[], memo: Reading["memo"]): Set<string> =>
    new Set(
      host.allows("data-sources")
        ? []
        : columns
            .filter((column) => memo.modelById.get(column.id)?.optionState.sourceId !== undefined)
            .map((column) => column.key)
    );

  /**
   * Marks as the agent's what the form filled in itself in a row the agent just wrote: a default or
   * a calculation in a cell that held nothing in `before` and that no one is known to have given.
   * Returns the cells it marked.
   */
  const markFilled = (
    runtime: FormRuntime,
    collection: string,
    index: number,
    before: Record<string, unknown>
  ): string[] => {
    const { lastWriter } = shared.store;
    const filled: string[] = [];
    for (const [key, value] of Object.entries(runtime.rows(collection)[index] ?? {})) {
      const path = `${collection}[${index}].${key}`;
      if (nonEmpty(value) && !nonEmpty(before[path]) && !lastWriter.has(path)) {
        lastWriter.set(path, "agent");
        filled.push(path);
      }
    }
    return filled;
  };

  /** A cell of a row that may not be written, in the words of a write of that cell alone. */
  const refusedCell = ({ path, writability }: RefusedCell): RefusedWrite =>
    refusedOf(
      path,
      writability.why === undefined
        ? featureOff("data-sources")
        : notWritable(path, writability.why, writability.unfillableKind)
    );

  const nothingWritten = (refused: RefusedWrite[], moreRefused = 0): never => {
    throw new ToolRefusal(
      "nothing-written",
      "Every field was refused; nothing was written.",
      "See each refusal's hint.",
      moreRefused > 0 ? { refused, moreRefused } : { refused }
    );
  };

  const setAnswers: AgentTool<Input, FormAgentHost> = {
    name: "set_answers",
    title: "Fill in fields",
    description:
      "Fill one or more fields in one go: `answers` maps each field `path` (from describe_form) to its value. Text as strings, numbers as numbers, dates as YYYY-MM-DD, yes/no as true/false, a choice by its option value or exact label, multi-choice as an array, a whole table as an array of row objects, where a column you may not write keeps what that row number held; null clears a field. Fields that belong to a journey page's own presentation (paths starting with @, listed by describe_form) are written the same way. Fields that cannot be written are refused one by one while the others are written. Returns what was written or refused and why, the problems now on those fields, and fields the form revealed or made required. Never moves the person to another page or step.",
    annotations: {},
    inputSchema: {
      type: "object",
      properties: {
        ...HANDLE_PROPERTY,
        answers: {
          type: "object",
          description:
            'Field path (or id) to value. Example: {"traveller": "Maria Lopez", "trip.start": "2026-10-02", "advance": false, "items": [{"date": "2026-10-02", "category": "meal", "amount": 18.5}]}. Row cells are written as items[0].amount and the row must exist. At most 200 fields per call.'
        },
        expectedRevision: EXPECTED_REVISION
      },
      required: ["answers"]
    },
    async execute(input, ctx) {
      const answers = input.answers as Record<string, unknown>;
      const entries = Object.entries(answers);
      if (entries.length > ANSWERS_CAP) {
        tooLarge("answers", ANSWERS_CAP, entries.length);
      }
      const reading = await read(ctx);
      const { runtime, memo, pages } = reading;
      const focused = ctx.session === undefined ? host.focusedValuePath() : undefined;
      const refused: RefusedWrite[] = [];
      const accepted = new Map<string, Accepted>();
      const tables = new Map<string, TableWrite>();
      for (const [ref, raw] of entries) {
        const problem = refProblem(ref);
        if (problem !== undefined) {
          refused.push(
            refusedOf(ref, {
              code: "bad-input",
              message: `'${ref}' is not a field path.`,
              hint: "Fix the arguments listed in details.problems; the tool's inputSchema says what each takes.",
              details: { problems: [{ key: `answers.${ref}`, expected: problem }] }
            })
          );
          continue;
        }
        const resolved = resolveRef(ref, memo, runtime);
        if (resolved === undefined) {
          refused.push(refusedOf(ref, unknownField(ref, memo)));
          continue;
        }
        // A presentation's own field (an `@` path) goes through the same guards: written
        // on the page shown, `not-writable { presentation }` on another page.
        const guard = writeGuard(resolved, memo, runtime, { focused, dataSourcesAllowed: host.allows("data-sources") });
        if (guard !== undefined) {
          refused.push(refusedOf(resolved.path, guard));
          continue;
        }
        const kind = kindOf(resolved.model, memo.kinds);
        if (kind === "collection") {
          const collection = collectionPathOf(resolved.model.node) ?? resolved.model.valuePath;
          const table = tableOf(resolved.model, memo);
          const { columns } = table;
          const closed = closedColumns(columns, memo);
          const rows = coerceRows(raw, resolved.path, columns, (column) => memo.modelById.get(column.id), {
            locale: reading.locale,
            acceptsFreeText: (column) => {
              const template = memo.modelById.get(column.id);
              return template !== undefined && acceptsFreeText(template.node);
            },
            closed
          });
          if ("refusal" in rows) {
            refused.push(refusedOf(resolved.path, rows.refusal));
            continue;
          }
          const list = (rows as { rows: Record<string, unknown>[] }).rows;
          const operations = rowOperationsOf(resolved.model.node);
          const have = reading.fields.rowsOf(collection).length;
          if ((list.length > have && !operations.add) || (list.length < have && !operations.remove)) {
            refused.push(refusedOf(resolved.path, rowsLocked(collection, "replace")));
            continue;
          }
          const cap = rowsCapOf(reading, resolved.model);
          if (list.length > cap.max || list.length < cap.min) {
            refused.push(
              refusedOf(
                resolved.path,
                rowsLimit(
                  collection,
                  cap.min,
                  list.length > cap.max ? cap.max : ownMaxOf(reading, resolved.model),
                  have,
                  list.length
                )
              )
            );
            continue;
          }
          accepted.set(collection, { ref, resolved, kind, value: list, rows: list });
          tables.set(collection, {
            table,
            models: memo.modelById,
            before: reading.fields.rowsOf(collection),
            from: 0,
            rows: list,
            closed
          });
          continue;
        }
        const read_ = coerceScalar(resolved.model, kind, raw, resolved.path, {
          locale: reading.locale,
          acceptsFreeText: acceptsFreeText(resolved.model.node)
        });
        if (!read_.ok) {
          refused.push(refusedOf(resolved.path, read_.refusal));
          continue;
        }
        const item: Accepted = { ref, resolved, kind, value: read_.value };
        if (read_.matched !== undefined) {
          item.matched = read_.matched;
        }
        if (read_.coerced) {
          item.coerced = true;
        }
        accepted.set(resolved.path, item);
      }
      if (accepted.size === 0) {
        nothingWritten(refused);
      }
      checkSignal(ctx);
      // Every stored answer, own `@` keys included (`formValues()` strips them), and the
      // last-writer marks as they stand before the write (`writersBefore`).
      const valuesBefore = storedValues(runtime);
      const marksBefore = new Map(shared.store.lastWriter);
      const statesBefore = runtime.effectiveStatesMap();
      const requiredBefore = runtime.requiredMap();
      const pageBefore = runtime.journeyView()?.pageId;
      const stepBefore = reading.state.navigation.currentStepId;
      const rowsBefore = new Map<string, Record<string, unknown>[]>();
      // The rows as a result shows them, read before the write: a cell is judged by the row it was in.
      const previousRows = new Map<string, ReturnType<typeof rowsView>>();
      const batch: Record<string, unknown> = {};
      for (const [path, item] of accepted) {
        batch[path] = item.value;
      }
      const settled = settleTables({
        stored: valuesBefore,
        batch: new Map(Object.entries(batch)),
        tables: [...tables.values()],
        trial: (values) => runtime.trialStates(values)
      });
      refused.push(...settled.refused.map(refusedCell));
      // A table every value of which was refused stands as it was: nothing of it is written, journaled or announced.
      for (const [path, { refusedWhole }] of settled.tables) {
        if (refusedWhole) {
          accepted.delete(path);
          tables.delete(path);
          delete batch[path];
        }
      }
      if (accepted.size === 0) {
        nothingWritten(refused, settled.moreRefused);
      }
      for (const [path, { table, before }] of tables) {
        batch[path] = settled.tables.get(path)?.rows;
        rowsBefore.set(path, [...before]);
        previousRows.set(path, rowsView(before, table, runtime));
      }
      const failed = writing(() => runtime.setValues(batch));
      for (const failure of failed) {
        const item = accepted.get(failure.path);
        accepted.delete(failure.path);
        const message = failure.error instanceof Error ? failure.error.message : String(failure.error);
        refused.push(
          refusedOf(failure.path, {
            code: "invalid-value",
            message: `The form refused the value for '${failure.path}': ${message}`,
            hint: `Pass ${item?.kind === "collection" ? "an array of row objects" : "a value the field accepts"} for \`${failure.path}\`.`,
            details: {
              path: failure.path,
              kind: item?.kind ?? "text",
              expected: item?.kind === "collection" ? "an array of row objects" : "a value the field accepts",
              got: message
            }
          })
        );
      }
      if (accepted.size === 0) {
        nothingWritten(refused, settled.moreRefused);
      }
      // The journal: scalars in one values entry, each table in its own rows-replaced entry,
      // each with the writers its paths had before the write.
      const call = shared.store.journal.nextCall;
      shared.store.journal.nextCall += 1;
      const before: Record<string, unknown> = {};
      const after: Record<string, unknown> = {};
      const filled: string[] = [];
      const valuesAfter = storedValues(runtime);
      for (const [path, item] of accepted) {
        if (item.rows !== undefined) {
          const after = runtime.rows(path);
          const { kept = [], defaults } = settled.tables.get(path) ?? {};
          record(shared.store.journal, {
            call,
            at: Date.now(),
            ...(ctx.session !== undefined ? { session: ctx.session.id } : {}),
            kind: "rows-replaced",
            tool: "set_answers",
            collection: path,
            before: rowsBefore.get(path) ?? [],
            after,
            ...(kept.length > 0 ? { kept } : {}),
            writersBefore: tableWritersOf(marksBefore, path)
          });
          markRowsAgent(shared.store.lastWriter, path, after, kept, marksBefore, defaults);
          continue;
        }
        before[path] = valueAt(runtime, path, valuesBefore);
        after[path] = valueAt(runtime, path, valuesAfter);
        const { row } = item.resolved;
        if (row !== undefined) {
          filled.push(...markFilled(runtime, row.collection, row.index, valuesBefore));
        }
      }
      // Worked-out values: a presentation's `journey-value` writes the form
      // field it works out from its page's own fields in place, with no change event of its own
      // (journey-presentation-overlay.ts), so each target fed by an own field written here is
      // compared before and after. One that moved is reported, marked the agent's (provenance
      // the one exception to the per-path marks: a direct copy of the agent's input) and journaled with the own field,
      // so an undo restores both together.
      const workedOut: Array<{ path: string; from: string; value: unknown }> = [];
      const presentationIndex = runtime.presentationIndex();
      const ownWritten = [...accepted.values()].filter(
        (item) => item.rows === undefined && item.resolved.path.startsWith("@")
      );
      if (presentationIndex !== undefined && ownWritten.length > 0) {
        for (const mapping of presentationIndex.workedOut) {
          const sources = ownWritten.filter((item) => mapping.sourceIds.includes(item.resolved.id));
          const target = mapping.targetPath;
          if (sources.length === 0 || accepted.has(target) || Object.prototype.hasOwnProperty.call(after, target)) {
            continue;
          }
          const was = valueAt(runtime, target, valuesBefore);
          const now = valueAt(runtime, target, valuesAfter);
          if (deepEqual(was, now)) {
            continue;
          }
          before[target] = was;
          after[target] = now;
          shared.store.lastWriter.set(target, "agent");
          workedOut.push({ path: target, from: (sources[sources.length - 1] as Accepted).resolved.path, value: now });
        }
      }
      if (Object.keys(after).length > 0) {
        record(shared.store.journal, {
          call,
          at: Date.now(),
          ...(ctx.session !== undefined ? { session: ctx.session.id } : {}),
          kind: "values",
          tool: "set_answers",
          before,
          after,
          writersBefore: writersOf(marksBefore, Object.keys(after)),
          ...(filled.length > 0 ? { filledBefore: writersOf(marksBefore, filled) } : {})
        });
      }
      // The fold ran inside setValues: the maps after are fresh.
      const statesAfter = runtime.effectiveStatesMap();
      const requiredAfter = runtime.requiredMap();
      const fresh = await ensureMemo(shared.store.memo, host, runtime, ctx.revision(), READ_BUDGET_MS);
      const freshReading: Reading = { ...reading, memo: fresh, fields: { ...reading.fields, memo: fresh } };
      const revealed: Field[] = [];
      const nowRequired: string[] = [];
      const nowHidden: string[] = [];
      for (const model of fieldModels(fresh)) {
        const was = statesBefore.get(model.id);
        const is = statesAfter.get(model.id);
        if (was !== undefined && is !== undefined && !was.visible && is.visible) {
          revealed.push(fieldOf(model, freshReading.fields, { detail: "outline", withValues: false }));
        }
        if (was !== undefined && is !== undefined && was.visible && !is.visible) {
          nowHidden.push(model.valuePath);
        }
        if (requiredBefore.get(model.id) !== true && requiredAfter.get(model.id) === true) {
          nowRequired.push(model.valuePath);
        }
      }
      const written: Array<Record<string, unknown>> = [];
      const touchedIds = new Set<string>();
      const touchedPaths = new Set<string>();
      for (const [path, item] of accepted) {
        const model = fresh.modelByPath.get(path) ?? item.resolved.model;
        const id = item.resolved.row !== undefined ? item.resolved.row.ownerId : item.resolved.id;
        touchedIds.add(id);
        if (item.resolved.row !== undefined) {
          touchedIds.add(item.resolved.id);
        }
        touchedPaths.add(path);
        const table = tables.get(path)?.table;
        const now = table !== undefined ? rowsView(runtime.rows(path), table, runtime) : undefined;
        const was = previousRows.get(path);
        const stored = now !== undefined ? now.rows : valueAt(runtime, path, valuesAfter);
        const previous = was !== undefined ? was.rows : valueAt(runtime, path, valuesBefore);
        const entry: Record<string, unknown> = {
          path,
          id: item.resolved.id,
          value: stored === undefined ? null : stored,
          previous: previous === undefined ? null : previous,
          display: displayOf(model, item.kind, stored, reading.locale, reading.texts)
        };
        if (item.matched !== undefined) {
          entry.matched = item.matched;
        }
        if (item.coerced) {
          entry.coerced = true;
        }
        if (item.rows !== undefined) {
          entry.rows = { replaced: item.rows.length };
          const withheld = [...new Set([...(was?.withheld ?? []), ...(now?.withheld ?? [])])];
          if (withheld.length > 0) {
            entry.withheld = withheld;
          }
        }
        written.push(entry);
      }
      const errors = await dryRun(ctx, freshReading, touchedIds, touchedPaths);
      const pageAfter = runtime.journeyView()?.pageId;
      const stepAfter = runtime.state().navigation.currentStepId;
      const freshPages = pageContext(runtime, fresh, runtime.state(), reading.locale);
      const page: Record<string, unknown> = {
        ...(freshPages.current ??
          pageRefOf(pages) ?? { id: runtime.formRoot().id, title: titleOf(runtime, fresh, reading.locale) }),
        changed: pageAfter !== pageBefore || stepAfter !== stepBefore
      };
      const elsewhere = elsewhereOf(
        { ...freshReading, pages: freshPages },
        written.map((entry) => ({ path: entry.path as string, id: entry.id as string }))
      );
      const count = written.length;
      await afterWrite(
        ctx,
        { ...freshReading, pages: freshPages },
        [...touchedIds],
        reading.texts.plural("agentFilled", count, { count })
      );
      const result: ToolData = { written, refused, errors, revealed, nowRequired, nowHidden, page, undoable: true };
      if (settled.moreRefused > 0) {
        result.moreRefused = settled.moreRefused;
      }
      if (workedOut.length > 0) {
        result.workedOut = workedOut.map(({ path, from, value }) => {
          if (shownAt(path, runtime, fresh) !== true) {
            return { path, from, hidden: true };
          }
          const model = fresh.modelByPath.get(path);
          let display = "";
          if (model !== undefined) {
            display = displayOf(model, kindOf(model, fresh.kinds), value, reading.locale, reading.texts);
          } else if (value !== undefined && value !== null) {
            display = String(value);
          }
          return { path, display, from };
        });
      }
      if (elsewhere.length > 0) {
        result.elsewhere = elsewhere;
        result.note = [ELSEWHERE_NOTE];
      }
      if (
        [...tables].some(([path, { before, rows }]) => accepted.has(path) && before.slice(rows.length).some(holdsFile))
      ) {
        result.note = [...((result.note as string[] | undefined) ?? []), DROPPED_FILE_NOTE];
      }
      noteAutosave(result);
      return result;
    }
  };

  const editRows: AgentTool<Input, FormAgentHost> = {
    name: "edit_rows",
    title: "Add or remove table rows",
    description:
      "Add rows to, or remove one row from, a table or repeating section (a field of kind 'collection' in describe_form). action 'add' appends `count` rows (default 1), the first optionally filled from `values` keyed by column; action 'remove' deletes the row at `index` (0-based) and refuses a row the person typed in unless `force` is true. To rewrite a whole table at once, pass an array of row objects to set_answers instead.",
    annotations: {},
    inputSchema: {
      type: "object",
      properties: {
        ...HANDLE_PROPERTY,
        collection: { type: "string", description: "The table's path or id from describe_form (kind 'collection')." },
        action: {
          type: "string",
          enum: ["add", "remove"],
          description: "'add' appends rows; 'remove' deletes the row at `index`."
        },
        values: {
          type: "object",
          description:
            "For 'add': column key to value for the first new row, same value rules as set_answers. Missing columns, and any you may not write, stay empty."
        },
        count: {
          type: "integer",
          minimum: 1,
          maximum: 50,
          description: "For 'add': how many rows to append (default 1); `values` fills the first."
        },
        index: { type: "integer", minimum: 0, description: "For 'remove': the 0-based row to delete." },
        force: {
          type: "boolean",
          description: "For 'remove': also remove a row that holds values the person typed. Only after they agreed."
        },
        expectedRevision: EXPECTED_REVISION_SHORT
      },
      required: ["collection", "action"]
    },
    async execute(input, ctx) {
      const action = input.action as "add" | "remove";
      const problems: Array<{ key: string; expected: string }> = [];
      const refProblem_ = refProblem(input.collection);
      if (refProblem_ !== undefined) {
        problems.push({ key: "collection", expected: refProblem_ });
      }
      if (action === "remove" && input.index === undefined) {
        problems.push({ key: "index", expected: "required for action 'remove'" });
      }
      if (action === "add" && (input.index !== undefined || input.force !== undefined)) {
        problems.push({ key: input.index !== undefined ? "index" : "force", expected: "left out for action 'add'" });
      }
      if (action === "remove" && (input.values !== undefined || input.count !== undefined)) {
        problems.push({
          key: input.values !== undefined ? "values" : "count",
          expected: "left out for action 'remove'"
        });
      }
      if (problems.length > 0) {
        badInput(problems);
      }
      const values = (input.values as Record<string, unknown> | undefined) ?? {};
      if (Object.keys(values).length > VALUES_ROW_CAP) {
        tooLarge("values", VALUES_ROW_CAP, Object.keys(values).length);
      }
      const reading = await read(ctx);
      const { runtime, memo } = reading;
      const ref = input.collection as string;
      const resolved = resolveRef(ref, memo, runtime);
      if (resolved === undefined) {
        refuse(unknownField(ref, memo));
      }
      const model =
        resolved.row !== undefined ? (memo.modelById.get(resolved.row.ownerId) ?? resolved.model) : resolved.model;
      const kind = kindOf(model, memo.kinds);
      if (kind !== "collection") {
        throw new ToolRefusal(
          "not-a-table",
          `The field '${resolved.path}' is not a table.`,
          "edit_rows takes a field of kind 'collection'; write this field with set_answers.",
          {
            path: resolved.path,
            kind
          }
        );
      }
      const collection = collectionPathOf(model.node) ?? model.valuePath;
      if (isNestedCollection(model)) {
        refuse(notWritable(collection, "unfillable", "nested-rows"));
      }
      const effective = runtime.effectiveState(model.id);
      if (effective?.visible === false || !model.visible) {
        refuse(notWritable(collection, "hidden"));
      }
      if (effective?.disabled === true || model.disabled) {
        refuse(notWritable(collection, "disabled"));
      }
      if (effective?.readonly === true || model.readOnly) {
        refuse(notWritable(collection, "readonly"));
      }
      const focused = ctx.session === undefined ? host.focusedValuePath() : undefined;
      if (focused !== undefined && focused.startsWith(`${collection}[`)) {
        refuse(fieldInUse(focused));
      }
      const operations = rowOperationsOf(model.node);
      const cap = rowsCapOf(reading, model);
      const rows = runtime.rows(collection);
      const table = tableOf(model, memo);
      const { columns } = table;
      const label = model.label;
      const call = shared.store.journal.nextCall;
      shared.store.journal.nextCall += 1;
      checkSignal(ctx);
      const sessionKey = ctx.session !== undefined ? { session: ctx.session.id } : {};
      let indexes: number[];
      const result: ToolData = { collection: { path: collection, id: model.id, label }, action };
      if (action === "add") {
        const count = (input.count as number | undefined) ?? 1;
        if (!operations.add) {
          refuse(rowsLocked(collection, "add"));
        }
        if (rows.length + count > cap.max) {
          refuse(rowsLimit(collection, cap.min, cap.max, rows.length, rows.length + count));
        }
        const given: Record<string, unknown> = {};
        const refusedValues: RefusedWrite[] = [];
        const closed = closedColumns(columns, memo);
        for (const column of columns) {
          if (!Object.prototype.hasOwnProperty.call(values, column.key)) {
            continue;
          }
          const template = memo.modelById.get(column.id);
          const cellPath = `${collection}[${rows.length}].${column.key}`;
          if (template === undefined || !readsColumn(column) || closed.has(column.key)) {
            given[column.key] = values[column.key];
            continue;
          }
          const read_ = coerceScalar(template, column.kind, values[column.key], cellPath, {
            locale: reading.locale,
            acceptsFreeText: acceptsFreeText(template.node)
          });
          if (!read_.ok) {
            refusedValues.push(refusedOf(cellPath, read_.refusal));
            continue;
          }
          given[column.key] = read_.value;
        }
        for (const key of Object.keys(values)) {
          if (!columns.some((column) => column.key === key)) {
            refusedValues.push(refusedOf(`${collection}[${rows.length}].${key}`, unknownField(key, memo)));
          }
        }
        const added = settleTables({
          stored: storedValues(runtime),
          batch: new Map([[collection, undefined]]),
          tables: [
            {
              table,
              models: memo.modelById,
              before: rows,
              from: rows.length,
              rows: [given, ...Array.from({ length: count - 1 }, () => ({}))],
              closed
            }
          ],
          trial: (values) => runtime.trialStates(values)
        });
        const first = added.tables.get(collection)?.rows[rows.length] ?? {};
        refusedValues.push(...added.refused.map(refusedCell));
        const writersBefore = writersOf(shared.store.lastWriter, [collection]);
        try {
          indexes = writing(() =>
            count === 1
              ? [runtime.addRow(collection, first)]
              : runtime.addRows(collection, [first, ...Array.from({ length: count - 1 }, () => ({}))])
          );
        } catch (error) {
          const message = error instanceof Error ? error.message : String(error);
          if (message.includes("holds the most rows")) {
            refuse(rowsLimit(collection, cap.min, cap.max, rows.length, rows.length + count));
          }
          if (message.includes("does not allow adding")) {
            refuse(rowsLocked(collection, "add"));
          }
          throw error;
        }
        record(shared.store.journal, {
          call,
          at: Date.now(),
          ...sessionKey,
          kind: "rows-added",
          collection,
          indexes,
          writersBefore
        });
        // The runtime reports a row added as one change at the collection path: its cells are marked here.
        for (const index of indexes) {
          markFilled(runtime, collection, index, {});
        }
        result.indexes = indexes;
        result.rowPaths = indexes.map((index) =>
          Object.fromEntries(columns.map((column) => [column.key, `${collection}[${index}].${column.key}`]))
        );
        if (refusedValues.length > 0) {
          result.refusedValues = refusedValues;
        }
      } else {
        const index = input.index as number;
        if (index >= rows.length) {
          refuse(noSuchRow(collection, index, rows.length));
        }
        if (!operations.remove) {
          refuse(rowsLocked(collection, "remove"));
        }
        if (rows.length - 1 < cap.min) {
          refuse(rowsLimit(collection, cap.min, ownMaxOf(reading, model), rows.length, rows.length - 1));
        }
        const row = rows[index] as Record<string, unknown>;
        // The person's entries (`person-data`): every non-empty cell the catalogue did not
        // mark as its own, so an unmarked cell (a draft, a prefill, a reshape) is theirs.
        const typed = rowTypedByPerson(shared.store.lastWriter, collection, index, row)
          ? Object.entries(row)
              .filter(
                ([key, value]) =>
                  nonEmpty(value) && shared.store.lastWriter.get(`${collection}[${index}].${key}`) !== "agent"
              )
              .map(([key]) => `${collection}[${index}].${key}`)
          : [];
        if (typed.length > 0 && input.force !== true) {
          throw new ToolRefusal(
            "person-data",
            `Row ${index} of '${label}' holds entries the person typed.`,
            "Removing the person's own entries needs their say; ask them, then pass force: true.",
            {
              collection,
              index,
              paths: typed
            }
          );
        }
        // The row as a result shows it, judged while it is still the row at `index`.
        const removed: RowView = rowView(row, index, table, runtime);
        // The removed row's cell marks and the table's own, for the undo to give back.
        const rowPrefix = `${collection}[${index}].`;
        const writersBefore: WritersBefore = writersOf(shared.store.lastWriter, [collection]);
        for (const [path, by] of shared.store.lastWriter) {
          if (path.startsWith(rowPrefix)) {
            writersBefore[path] = by;
          }
        }
        try {
          writing(() => runtime.removeRow(collection, index));
        } catch (error) {
          const message = error instanceof Error ? error.message : String(error);
          if (message.includes("does not allow removing")) {
            refuse(rowsLocked(collection, "remove"));
          }
          throw error;
        }
        // The rows above moved down by one: their cells' marks follow them (the bus handler leaves
        // the marks of the agent's own remove alone).
        remapCellMarks(shared.store.lastWriter, collection, afterRowRemoved(index));
        record(shared.store.journal, {
          call,
          at: Date.now(),
          ...sessionKey,
          kind: "row-removed",
          collection,
          index,
          values: row,
          writersBefore
        });
        indexes = [index];
        result.indexes = indexes;
        result.removed = removed.values;
        if (removed.withheld.length > 0) {
          result.withheld = removed.withheld;
        }
      }
      const fresh = await ensureMemo(shared.store.memo, host, runtime, ctx.revision(), READ_BUDGET_MS);
      const freshReading: Reading = {
        ...reading,
        memo: fresh,
        fields: {
          ...reading.fields,
          memo: fresh,
          rowsOf: (path) => runtime.rows(path),
          bounds: runtime.dataGridRowBounds()
        }
      };
      const freshModel = fresh.modelById.get(model.id) ?? model;
      const info = rowsInfo(freshModel, freshReading.fields, false);
      result.rows = { count: info.count, min: info.min, max: info.max, canAdd: info.canAdd, canRemove: info.canRemove };
      const touchedPaths = new Set(indexes.map((index) => `${collection}[${index}]`));
      touchedPaths.add(collection);
      result.errors = await dryRun(ctx, freshReading, new Set([model.id]), touchedPaths);
      const freshPages = pageContext(runtime, fresh, runtime.state(), reading.locale);
      const text =
        action === "add"
          ? reading.texts.plural("agentRowsAdded", indexes.length, { count: indexes.length, label })
          : reading.texts("agentRowRemoved", { label });
      const onPage = await afterWrite(ctx, { ...freshReading, pages: freshPages }, [model.id], text);
      if (onPage.length === 0) {
        const where = freshPages.pageOf(model.id);
        const elsewhere: Record<string, string> = {};
        if (where !== undefined) {
          elsewhere[freshPages.structure === "steps" ? "step" : "page"] = where;
        }
        result.elsewhere = elsewhere;
      }
      result.undoable = true;
      noteAutosave(result);
      return result;
    }
  };

  return [setAnswers, editRows];
}
