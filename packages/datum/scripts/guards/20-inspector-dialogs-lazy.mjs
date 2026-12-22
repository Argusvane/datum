// The inspector's dialogs (the options and messages editor and the larger text editor, with their
// markup, rules and words: engine/form-engine/builder/web-component/panels/inspector-dialogs.ts) are
// a lazy chunk, loaded the first time one is opened, like the Move to UI (guard 13). An author who
// never opens one should not pay for them, so `data-options-dialog` (an attribute only their markup
// writes) must be absent from the entry datum-builder.js and its core chunk, and present in exactly
// one datum-builder-*.js chunk. Exercised by the final build only; no budget moves here.

const SENTINEL = "data-options-dialog";

export default function guard({ entryText, read, chunksOf, expect }) {
  const entry = entryText("datum-builder.js");
  expect(
    !entry.includes(SENTINEL),
    `datum-builder.js (with its core chunk) carries the inspector's dialogs (${SENTINEL}); inspector-dialogs.ts must be reached by dynamic import alone`
  );
  const holding = chunksOf("datum-builder").filter((name) => name.endsWith(".js") && read(name).includes(SENTINEL));
  expect(
    holding.length === 1,
    `exactly one datum-builder-*.js chunk should carry the inspector's dialogs (${SENTINEL}); found ${holding.length}${holding.length ? ` (${holding.join(", ")})` : ""}`
  );
}
