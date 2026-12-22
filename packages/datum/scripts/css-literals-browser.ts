// Proves in Chromium that the build's CSS compaction (scripts/strip-css-literals.ts) keeps every
// rule's meaning: each literal the plugin rewrites is parsed as written and as compacted with
// CSSStyleSheet.replaceSync, and the two cssRules lists must serialise the same.
//
//   npm run css-literals:browser
//
// It reads every module the plugin can rewrite (the engine's source and the packages', themes' and
// plugins' src folders), so it covers every bundle built with the plugin: the form, the builder, the
// PDF bundles and a plugin package's. Each `${…}` is filled twice, once with a name (`h0`, which a
// selector, an at-rule or a property name keeps) and once with `var(--h0)` (which a value keeps as
// written), so the text beside a substitution is compared in either place. Chromium keeps a custom
// property's value, and a value that holds var(), as written, so two differences there are not
// differences: a run of whitespace against one space (CSS reads any run as one), and the whitespace
// beside a comma (no CSS grammar reads it). Strings are compared as written. Exits 1 on any other.
// Needs Playwright's Chromium (`npx playwright install chromium`); $CHROME names another binary.
import { readdirSync, readFileSync } from "node:fs";
import { join, relative } from "node:path";

import { chromium } from "playwright";
import ts from "typescript-api";

import { chromeFromEnvironment, packageRoot } from "./playwright-driver.mjs";
import { cssLiteralsOf, isOwnSource } from "./strip-css-literals.js";

const repo = join(packageRoot, "..", "..");

function modules(dir: string, into: string[] = []): string[] {
  let entries;
  try {
    entries = readdirSync(dir, { withFileTypes: true });
  } catch {
    return into;
  }
  for (const entry of entries) {
    const path = join(dir, entry.name);
    if (entry.isDirectory()) {
      if (entry.name !== "node_modules" && entry.name !== "dist") modules(path, into);
    } else if (isOwnSource(path)) into.push(path);
  }
  return into;
}

/** The names in a folder; none when there is no such folder. */
function listed(dir: string): string[] {
  try {
    return readdirSync(dir);
  } catch {
    return [];
  }
}

const roots = [join(repo, "engine", "form-engine")];
for (const top of ["packages", "themes", "plugins"]) {
  for (const name of listed(join(repo, top))) roots.push(join(repo, top, name, "src"));
}

/** A piece of template text as the program sees it (its escapes read), from the text as written. */
function cooked(raw: string): string {
  if (!raw.includes("\\")) return raw;
  const file = ts.createSourceFile("piece.ts", `\`${raw}\``, ts.ScriptTarget.Latest, false, ts.ScriptKind.TS);
  const statement = file.statements[0];
  if (statement && ts.isExpressionStatement(statement) && ts.isNoSubstitutionTemplateLiteral(statement.expression)) {
    return statement.expression.text;
  }
  throw new Error(`css-literals-browser: cannot read the template text ${JSON.stringify(raw.slice(0, 80))}`);
}

const filled = (pieces: readonly string[], fill: (hole: number) => string): string =>
  pieces.map((piece, index) => (index === 0 ? "" : fill(index - 1)) + cooked(piece)).join("");

interface Pair {
  where: string;
  written: string;
  compacted: string;
}

const pairs: Pair[] = [];
for (const root of roots) {
  for (const path of modules(root)) {
    const code = readFileSync(path, "utf8");
    for (const literal of cssLiteralsOf(code, path)) {
      const written = literal.pieces.map((piece) => piece.raw);
      const where = `${relative(repo, path)}:${literal.line}`;
      for (const fill of [(hole: number) => `h${hole}`, (hole: number) => `var(--h${hole})`]) {
        pairs.push({ where, written: filled(written, fill), compacted: filled(literal.compacted, fill) });
      }
    }
  }
}

const executablePath = chromeFromEnvironment("css-literals-browser");
const browser = await chromium.launch(executablePath ? { executablePath } : {});
try {
  const page = await browser.newPage();
  const results = await page.evaluate((list: Pair[]) => {
    // Outside strings: a run of whitespace as one space, and none beside a comma (see the header).
    const normal = (text: string): string =>
      text.replace(
        /("(?:[^"\\]|\\.)*"|'(?:[^'\\]|\\.)*')|\s*,\s*|\s+/g,
        (all, quoted: string | undefined) => quoted ?? (all.includes(",") ? "," : " ")
      );
    const rules = (text: string): string[] => {
      const sheet = new CSSStyleSheet();
      sheet.replaceSync(text);
      return [...sheet.cssRules].map((rule) => normal(rule.cssText));
    };
    return list.map((pair) => {
      const before = rules(pair.written);
      const after = rules(pair.compacted);
      const first = before.findIndex((rule, index) => rule !== after[index]);
      // What to show for a difference: the first rule that differs, or else the two counts.
      let shownBefore = "";
      let shownAfter = "";
      if (first >= 0) {
        shownBefore = before[first] ?? "";
        shownAfter = after[first] ?? "";
      } else if (before.length !== after.length) {
        shownBefore = `${before.length} rules`;
        shownAfter = `${after.length} rules`;
      }
      return {
        where: pair.where,
        rules: before.length,
        same: before.length === after.length && first < 0,
        before: shownBefore,
        after: shownAfter
      };
    });
  }, pairs);

  const literals = new Map<string, { same: boolean; rules: number }>();
  for (const result of results) {
    const seen = literals.get(result.where) ?? { same: true, rules: 0 };
    literals.set(result.where, { same: seen.same && result.same, rules: Math.max(seen.rules, result.rules) });
    if (!result.same) {
      console.error(`css-literals-browser: ${result.where} reads differently once compacted`);
      console.error(`  as written: ${result.before.slice(0, 300)}`);
      console.error(`  compacted:  ${result.after.slice(0, 300)}`);
    }
  }
  const all = [...literals.values()];
  const equal = all.filter((literal) => literal.same).length;
  const empty = [...literals.entries()].filter(([, literal]) => literal.rules === 0).map(([where]) => where);
  const ruleCount = all.reduce((sum, literal) => sum + literal.rules, 0);
  console.log(
    `css-literals-browser: ${all.length} literals compared, ${equal} read the same (${ruleCount} rules, Chromium ${browser.version()})`
  );
  if (empty.length > 0)
    console.log(`css-literals-browser: no rule parsed on its own (a fragment): ${empty.join(", ")}`);
  if (equal !== all.length) process.exitCode = 1;
} finally {
  await browser.close();
}
