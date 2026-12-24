// ESLint for the JavaScript and TypeScript of every unit, run from the repository root (`npm run lint`).
//
// The TypeScript sources are linted with type information: typescript-eslint reads each file through the
// nearest tsconfig.json. typescript-eslint drives the TypeScript 6 compiler API, which TypeScript 7 (what
// the units build with) does not have, so the root installs `typescript` 6.0 for the linter alone.
//
// Findings that predate a rule are recorded in eslint-suppressions.json, so a rule can be turned on for
// new code at once and its old findings fixed one change at a time; `npm run lint` fails on any new
// finding and on a suppression that is no longer needed (`npm run lint:prune` drops those).
import js from "@eslint/js";
import lit from "eslint-plugin-lit";
import globals from "globals";
import tseslint from "typescript-eslint";

const TS = ["**/*.ts", "**/*.mts", "**/*.cts"];
const JS = ["**/*.js", "**/*.mjs", "**/*.cjs"];

export default tseslint.config(
  {
    ignores: [
      "**/node_modules/",
      "**/dist/",
      "**/dist-test/",
      "**/coverage/",
      "site/public/demo/",
      "site/docs/.vitepress/cache/",
      "site/docs/.vitepress/dist/",
      "integrations/jvm/**/target/",
      "integrations/fastapi/**/.venv/",
      // What integrations/fastapi/scripts/build-assets.mjs writes (git-ignored).
      "integrations/fastapi/build/",
      "integrations/fastapi/packages/*/src/datum_programs/resources/",
      "integrations/fastapi/packages/*/src/datum_assets_ui/assets/",
      "integrations/fastapi/packages/*/src/datum_assets_pdf/assets/",
      "integrations/fastapi/packages/*/src/datum_fastapi/web/resources/",
      // Program fixtures that hosts load as text: their bytes are the fixture.
      "packages/conformance-suite/src/host-check/fixtures/",
      "packages/form-test/tests/vitest-helper-project/fixtures/",
      "integrations/jvm/**/src/*/resources/",
      // Declarations only the builder models' no-DOM typecheck reads (empty on purpose), in no tsconfig.json.
      "engine/typecheck/"
    ]
  },
  {
    linterOptions: { reportUnusedDisableDirectives: "error" },
    languageOptions: { globals: { ...globals.browser, ...globals.node } }
  },
  js.configs.recommended,
  tseslint.configs.recommended,
  {
    files: TS,
    languageOptions: {
      parserOptions: { projectService: true, tsconfigRootDir: import.meta.dirname }
    },
    rules: {
      // An async call whose promise nobody awaits, catches or hands on, and a promise passed where a plain
      // value or a void callback is expected.
      "@typescript-eslint/no-floating-promises": "error",
      "@typescript-eslint/no-misused-promises": "error",
      // A name that starts with an underscore says it is not read; a property named only to leave it out of
      // the rest (`const { children, ...own } = node`) is not read either.
      "@typescript-eslint/no-unused-vars": [
        "error",
        { argsIgnorePattern: "^_", varsIgnorePattern: "^_", ignoreRestSiblings: true }
      ],
      // A switch over a union that misses one of its members.
      "@typescript-eslint/switch-exhaustiveness-check": [
        "error",
        { considerDefaultExhaustiveForUnions: true, requireDefaultForNonUnion: false }
      ],
      // A condition the types say is always true or always false.
      "@typescript-eslint/no-unnecessary-condition": "error"
    }
  },
  {
    files: JS,
    ...tseslint.configs.disableTypeChecked
  },
  {
    // TypeScript that no tsconfig includes (the vitest configs, a few scripts and test folders): linted
    // without type information.
    files: [
      "**/vitest.config.ts",
      "bindings/gcds/tests/**/*.ts",
      "integrations/**/*.ts",
      "packages/datum/binding-kit/lib/*.d.mts",
      "packages/quickjs-wasm-host/scripts/**/*.ts",
      "site/docs/.vitepress/**/*.ts"
    ],
    ...tseslint.configs.disableTypeChecked,
    languageOptions: { parserOptions: { projectService: false } }
  },
  {
    // The binding kit's viewer page runs beside the kit's own scripts, which define these.
    files: ["packages/datum/binding-kit/page/view.js"],
    languageOptions: { globals: { kit: "readonly", bc: "readonly" } }
  },
  {
    // The shared host glue carries directives for the lint setups of the hosts that vendor it.
    files: ["integrations/shared/glue/**"],
    linterOptions: { reportUnusedDisableDirectives: "off" }
  },
  lit.configs["flat/recommended"],
  {
    rules: {
      // A ternary inside a ternary: name the parts first, or write the branches out.
      "no-nested-ternary": "error"
    }
  }
);
