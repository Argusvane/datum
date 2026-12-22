// The builder's English for its lazy surfaces sits in area tables, engine/form-engine/builder/**/<area>-texts-en.ts,
// each read through `areaText` (logic/builder-texts.ts) by the surface's own modules, so it loads with that surface
// and not with the builder. The first load (datum-builder.js with its core chunk) must therefore:
//   - carry no area table: no *-texts-en.ts module in the pair's source map;
//   - name no area key: a quoted key of any area table in the pair's text is first-load code asking for a word
//     whose English it does not carry, which it would draw as the key itself.
// The tables for the Header & footer panel, the PDF mode, the Journeys mode's catalog and the canvas's quick add
// ride in the chunk their surface already loads (no fetch of their own), each in exactly that one chunk. The source
// checks read the source tree; the rest reads the build. No budget moves here.

import { existsSync, readdirSync, readFileSync } from "node:fs";
import { dirname, join, relative } from "node:path";
import { fileURLToPath } from "node:url";

const repo = join(dirname(fileURLToPath(import.meta.url)), "..", "..", "..", "..");
const builderSources = join(repo, "engine", "form-engine", "builder");

// Each table that rides in its surface's chunk, and the chunk (vite names it after its entry module).
const RIDES_WITH = {
  "engine/form-engine/builder/chrome/chrome-texts-en.ts": /^datum-builder-builder-chrome-panel-.+\.js$/,
  "engine/form-engine/builder/pdf-designer/pdf-mode-texts-en.ts": /^datum-builder-pdf-builder-mode-.+\.js$/,
  "engine/form-engine/builder/journey-designer/journey-mode-texts-en.ts": /^datum-builder-journey-catalog-.+\.js$/,
  "engine/form-engine/builder/web-component/panels/quick-add-texts-en.ts": /^datum-builder-quick-add-card-.+\.js$/
};

/** Every area table under engine/form-engine/builder/, repo-relative. */
function areaTables(dir = builderSources) {
  return readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const path = join(dir, entry.name);
    if (entry.isDirectory()) {
      return areaTables(path);
    }
    return entry.name.endsWith("-texts-en.ts") ? [relative(repo, path).split("\\").join("/")] : [];
  });
}

/** The keys a table defines: each entry's quoted name at the start of its line. */
function keysOf(table) {
  return [...readFileSync(join(repo, table), "utf8").matchAll(/^\s+"([^"]+)":/gm)].map((match) => match[1]);
}

export default function guard({ dist, entryText, chunksOf, expect, sourcesOf }) {
  const tables = areaTables();
  expect(tables.length > 20, `expected the builder's area tables under ${builderSources}; found ${tables.length}`);
  const firstLoadSources = new Set(sourcesOf("datum-builder.js"));
  const firstLoadText = entryText("datum-builder.js");
  for (const table of tables) {
    expect(
      !firstLoadSources.has(table),
      `datum-builder.js (with its core chunk) carries ${table}; an area table must be reached only from its surface's lazy chunk`
    );
    const named = keysOf(table).filter((key) => firstLoadText.includes(`"${key}"`));
    expect(
      named.length === 0,
      `datum-builder.js (with its core chunk) names ${named.slice(0, 5).join(", ")}${named.length > 5 ? ` and ${named.length - 5} more` : ""} from ${table}: first-load code cannot read an area's words; read them from the surface's own module, or keep them in the core table`
    );
  }
  // A chunk with no modules of its own (the bundler's runtime helper) has no map to read.
  const lazy = chunksOf("datum-builder").filter(
    (name) => name.endsWith(".js") && existsSync(join(dist, `${name}.map`))
  );
  for (const [table, chunk] of Object.entries(RIDES_WITH)) {
    expect(tables.includes(table), `${table} is not among the area tables; update this guard's list`);
    const holding = lazy.filter((name) => sourcesOf(name).includes(table));
    expect(
      holding.length === 1 && chunk.test(holding[0]),
      `${table} should be in exactly one datum-builder-*.js chunk, its surface's (${chunk}); found ${holding.length ? holding.join(", ") : "none"}`
    );
  }
}
