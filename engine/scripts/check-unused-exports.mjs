import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { join, resolve } from "node:path";

/**
 * Refuses a function, class or constant the engine exports and no shipped code names: one that
 * only its own declaration spells, or only tests and docs. A name that only a comment mentions, or
 * that reaches a caller through `export *` alone, counts as unused.
 */
const repoRoot = resolve(process.cwd(), "..");
const checked = /^engine\/form-engine\/.*\.ts$/;
const code = /\.(ts|tsx|mts|js|mjs|cjs)$/;
// This file is left out too: its allow list would count as a use.
const notShipped =
  /(^|\/)(tests?|__tests__|typecheck|fuzz|eval|generated|dist)\/|\.(test|spec)\.|check-unused-exports\.mjs$/;

/** Exports kept although nothing shipped names them, each with why. */
const allowed = new Map([
  ["STATE_HOOKS", "the attributes the binding contract names"],
  ["InMemoryDraftStore", "the draft store of the tests"],
  ["resetAssetCaches", "resets the page's stylesheet caches between tests"],
  ["RemoteDataSourceProvider", "a provider a host builds itself (docs/data-sources.md)"],
  ["StaticDataSourceProvider", "a provider a host builds itself (docs/data-sources.md)"],
  ["readTranslationCatalog", "the reader of a host's translation catalog"],
  ["tooltipView", "the help bubble a binding of one's own draws (docs/binding-authoring.md)"],
  [
    "collectReleaseGateInputs",
    "the release-gate tests of the engine, the QuickJS host and the PDF kernel collect through it"
  ],
  [
    "evaluateReleaseGates",
    "the release-gate tests of the engine, the QuickJS host and the PDF kernel evaluate through it"
  ],
  // The builder's.
  ["resetRemoteImageConfirmations", "forgets the author's agreements between tests"],
  ["resetBuilderFeatureWarnings", "forgets the warnings said between tests"],
  ["clearPanelMemory", "forgets the remembered layout between tests"],
  ["collectReferences", "every reference of a definition, which the reference coverage test reads"],
  ["REFERENCE_KIND_FIELDS", "the schema fields behind each reference kind, which the coverage test reads"],
  ["renamePathsInFormula", "one rename in a formula, which the rename tests go through"],
  ["renameJourneyReferences", "a rename in one journey, which the rename tests go through"],
  ["journeyTreeRenames", "a rename in a whole designer tree, which the rename tests go through"],
  ["journeyOwnRenames", "a rename of a journey's own node in a whole tree, which the rename tests go through"],
  ["journeyReferencesComponent", "whether a journey names a component, which the reference tests go through"],
  ["languagesRows", "the rows of the Languages workspace, which its tests go through"],
  ["missingPrintSlotBindings", "a form's blank print placeholders, which the reference tests go through"],
  ["checkAnswers", "Try it's worded problems, which its tests go through"],
  ["followStepSelection", "the step canvas's selection route, which its tests go through"]
]);

const files = execFileSync("git", ["ls-files", "-z"], { cwd: repoRoot, encoding: "utf8", maxBuffer: 1 << 28 })
  .split("\0")
  .filter((file) => code.test(file) && !notShipped.test(file));

/** How often shipped code spells each identifier. */
const spelled = new Map();
const declared = [];
for (const file of files) {
  let source;
  try {
    source = readFileSync(join(repoRoot, file), "utf8");
  } catch {
    continue; // Deleted in the working tree and not yet committed.
  }
  const bare = source.replace(/\/\*[\s\S]*?\*\//g, " ").replace(/(^|\s)\/\/[^\n]*/g, "$1");
  for (const [name] of bare.matchAll(/[A-Za-z_$][\w$]*/g)) {
    spelled.set(name, (spelled.get(name) ?? 0) + 1);
  }
  if (checked.test(file)) {
    const pattern = /^export (?:async )?(?:abstract )?(?:function\*?|class|const|let) ([A-Za-z_$][\w$]*)/gm;
    for (const [, name] of bare.matchAll(pattern)) {
      declared.push({ file, name });
    }
  }
}

const unused = declared.filter(({ name }) => spelled.get(name) === 1);
const refused = unused.filter(({ name }) => !allowed.has(name));
const stale = [...allowed.keys()].filter((name) => !unused.some((entry) => entry.name === name));

if (refused.length > 0 || stale.length > 0) {
  for (const { file, name } of refused) {
    console.error(`- ${file} exports ${name}, which no shipped code uses: delete it, or move it to the tests that do.`);
  }
  for (const name of stale) {
    console.error(`- ${name} is in the allow list of scripts/check-unused-exports.mjs and no longer needs to be.`);
  }
  process.exit(1);
}

console.log(`Unused exports check passed (${declared.length} exports; ${allowed.size} allowed).`);
