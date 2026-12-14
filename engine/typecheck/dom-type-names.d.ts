// The page's types the builder's models may name, read only by tsconfig.builder-models.json, which
// compiles the models with no DOM library. A model holds what the views hand it (the live
// renderer's binding, whose adapters draw into an element; a key the canvas passed on) and passes
// it along: it may name these types, never use them. Each is empty and no global is declared, so
// reading a member of one, or `document`, `window` or any other part of the page, fails there.
interface HTMLElement {}
interface HTMLFormElement {}
interface KeyboardEvent {}
interface Node {}
interface ShadowRoot {}
