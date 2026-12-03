/**
 * The binding contract: what a binding hands the live renderer (`mount.ts`) and what the
 * renderer hands each adapter. A binding draws leaf markup only, in its design system's own
 * vocabulary; everything Datum owns (the answers, the rules, validation and its wording, focus,
 * the state hooks, read-only and disabled, rows, tabs, pages) stays the renderer's.
 *
 * - A binding module exports `createBinding(lit, datum)` ({@link BindingFactory}); the host passes
 *   the renderer's one lit namespace (`lit.ts`), so a binding never imports lit by specifier and
 *   needs it only as a type, and the Datum binding, so a binding wraps or patches one of Datum's
 *   adapters rather than copying it.
 * - Adapters are looked up by component type with the chain binding[type] -> binding[base] ->
 *   datum[type] -> datum[base] ({@link resolveAdapter}): `base` is the engine type the
 *   definition's `kinds` map reads a design system's own type as (`registry/kinds.ts`). Each
 *   adapter says which node it draws (`kind`), so a field adapter is never asked to draw a
 *   container under the same type.
 * - Capabilities are data: per drawing capability (`registry/capabilities/drawing-capabilities.ts`)
 *   an adapter answers `drawn`, `degraded` or `none` (unanswered is `none`), plus behaviour flags
 *   saying who runs the keys and who counts characters. The renderer reads every answer: a field's
 *   and a container's capability answered `none` and used is recorded in `unsupported()`.
 * - A binding's own tier-2 types and the engine type each reads as (`LiveBinding.kinds`) stand
 *   under the definition's `kinds` map in the drawing; a form that uses one without the
 *   definition's entry is drawn as the base and reported, since only the definition's map reaches
 *   validation and the server.
 * - Adapters receive pre-worded state: blocking errors only in `errors`, warnings and info as
 *   `notices`, ids that exist in `describedBy`, the form's words in `words`. No adapter words
 *   anything, assembles an IDREF (unless its component writes the ids itself, `idsWrittenBy`)
 *   or writes a state hook ({@link STATE_HOOKS}).
 * - Lifecycle per field: select -> render (template) -> after (every draw) -> ready (new fields,
 *   budgeted) -> connect (returns its cleanup, run when the field leaves or the form unmounts).
 *
 * Types and pure functions only: nothing here draws, and nothing reaches lit at run time.
 *
 * The contract's parts live in modules beside this one, each re-exported here so every import
 * of the contract keeps working: the field states and events (`contract-state.ts`), the adapters
 * and the container states (`contract-adapters.ts`), the form-level hooks
 * (`contract-form-hooks.ts`), the binding and its files (`contract-binding.ts`), the lookup and
 * the other pure functions (`contract-lookup.ts`) and the DOM contract (`contract-dom.ts`).
 */
export * from "./contract-state.js";
export * from "./contract-adapters.js";
export * from "./contract-form-hooks.js";
export * from "./contract-binding.js";
export * from "./contract-lookup.js";
export * from "./contract-dom.js";
