/**
 * The shared answers module: field kinds, options,
 * writability and the reading of an answer, shared by the renderer catalogue (`agent/form/`,
 * which words every problem into its renderer's refusal) and the builder's Try it tool (which
 * words them in its own catalogue). Hint-free and tool-name-free, and it imports nothing from
 * `agent/form/` or `agent/builder/`, so the builder bundle can carry it without the renderer
 * catalogue (guard 15). Not exported from the agent barrel; the two catalogues import it by
 * relative path.
 */

export {
  coerceAnswer,
  coerceRowsAnswer,
  readsColumn,
  STRING_VALUE_CAP,
  type CoerceOptions,
  type RowsCoerceOptions
} from "./coerce.js";
export {
  FIELD_PATH_MAX,
  FIELD_PATH_PATTERN,
  budgetTimer,
  indexModels,
  isOwnValueField,
  ownerOfTemplate,
  placeOf,
  rowPathOf,
  suggestionsFor,
  type DrawnFields,
  type RowPath
} from "./fields.js";
export {
  DESCRIPTION_CAP,
  LABEL_CAP,
  isCalculated,
  isNestedCollection,
  kindOf,
  kindOfNode,
  optionsOf,
  unfillableStaticKind,
  type FieldColumn,
  type Option
} from "./kinds.js";
export { OPTIONS_IN_PROBLEM, matchOption, normalizeLabel, type MatchOptions } from "./match.js";
export {
  describeGot,
  echoValue,
  invalidValueProblem,
  type AnswerProblem,
  type AnswerProblemCode,
  type AnswerResult
} from "./problems.js";
export {
  answerView,
  cellStateOf,
  holdsFile,
  rowView,
  rowsView,
  settleTables,
  type CellStates,
  type RefusedCell,
  type Row,
  type RowView,
  type SettledTable,
  type SettledTables,
  type TableShape,
  type TableWrite
} from "./rows.js";
export {
  writabilityOf,
  writabilityOfState,
  type UnfillableKind,
  type WhyNotWritable,
  type Writability,
  type WritabilityPlace,
  type WritableState
} from "./writability.js";
