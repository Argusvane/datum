// Bundles the suite into plain ESM Node can run with no TypeScript toolchain:
// dist/index.mjs holds everything (the public API and the command line); dist/cli.mjs is a three-line
// entry that calls it. dist/host-check.mjs is the second command, datum-host-check (src/host-check/main.ts,
// settings in scripts/host-check-bundle.mjs). The engine and the QuickJS singlefile WASM are inlined, so the bundle needs
// no node_modules. One bundle, not two entries: the engine's root pulls in the whole builder, and
// every entry would carry its own copy (2.5 MB each), while splitting makes a chunk per lazy import.
//
// Settings that matter, and why:
//  - no minify, no keepNames: the bundle must not inject `__name` helpers into functions the
//    sandbox program splices as source (`buildSandboxProgram` uses Function.prototype.toString).
//    The CLI never builds a program (it takes --program <file>), but an unminified bundle keeps
//    that guarantee even for a caller of the API.
//  - ignoreAnnotations: the engine package says "sideEffects": false, and esbuild then drops the
//    lazy `init_*()` calls of the engine's import cycles, leaving classes such as JsonWasmAbi
//    undefined at run time when the CLI is bundled.
//  - a createRequire banner for the few CommonJS `require` calls in the QuickJS loader.
import { build } from "esbuild";
import { mkdirSync, readFileSync, readdirSync, renameSync, rmSync, statSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

import { HOST_CHECK_SIZE_BUDGET_BYTES, hostCheckBuildOptions } from "./host-check-bundle.mjs";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const dist = join(root, "dist");

// The size budget holds the suite's code, not its layout: dist/index.mjs is measured as esbuild minifies
// it (the same entry and settings, minify on, built in memory and never shipped). The shipped bundle
// stays unminified for the reason above, so its bytes also count comments, the module paths esbuild
// writes above each module (longer in a checkout whose node_modules links to another) and the lazy-init
// shell around every module, none of which is code a consumer runs; minified, those are gone and what
// grows the number is code, such as a dependency pulled in by accident. Measured 2,245,334 bytes; the
// budget is that plus about 32 KB of headroom, rounded up to the next 10,000. Raise it on purpose,
// with the measurement and the reason.
// Raised to 2,290,000 for the validation program's third round of decisions (calculation loops caught at
// open, a calculation reading a key no component owns refused, the server's own lock code, rows past the
// row cap left uncounted, the options a host draws) and their vectors CTX-09, CTX-10, DEF-18 and OPT-15:
// measured 2,284,474 bytes.
// Raised to 2,300,000 when the builder's Journeys mode, PDF mode and the journey diagnostics were split
// into modules (#259, #260, #261): the extra module boundaries cost 1,470 bytes minified over the
// 2,288,998 measured before them, with no new code or dependency. Measured 2,290,431 bytes.
// Raised to 2,340,000 for the builder's inspector work (its filter across every tab, "Show set only"): the
// suite reaches the engine through its one entry, which carries the builder's stylesheet and words (about
// 61 KB and 67 KB of this bundle), so styles and words added to the builder's panels grow it with no new
// code or dependency of the suite's. Measured 2,298,716 bytes before "Show set only" and 2,301,687 with
// it; the budget is that plus about 32 KB of headroom, as at first.
const SIZE_BUDGET_BYTES = 2_340_000;

// Built beside the final files and renamed over them (a rename replaces atomically), so a test or a
// pack running at the same moment never finds dist/index.mjs missing.
const staging = join(dist, ".build");
rmSync(join(dist, "chunks"), { recursive: true, force: true });
rmSync(staging, { recursive: true, force: true });
mkdirSync(staging, { recursive: true });

const suiteOptions = {
  absWorkingDir: root,
  entryPoints: { index: "src/index.ts" },
  outdir: "dist/.build",
  outExtension: { ".js": ".mjs" },
  bundle: true,
  platform: "node",
  format: "esm",
  target: "node22",
  minify: false,
  keepNames: false,
  ignoreAnnotations: true,
  // The worker host's thread body is a file beside its package: a single-file bundle cannot carry it, so the
  // program runner reaches it only where the repository is installed and skips the worker rows otherwise.
  external: ["@argusvane/datum-quickjs-wasm-host/worker"],
  metafile: true,
  logLevel: "warning",
  banner: {
    js: "import { createRequire as __datumCreateRequire } from 'node:module'; const require = __datumCreateRequire(import.meta.url);"
  }
};
await build(suiteOptions);
renameSync(join(staging, "index.mjs"), join(dist, "index.mjs"));
rmSync(staging, { recursive: true, force: true });
writeFileSync(
  join(dist, "cli.mjs.new"),
  [
    "// The command line: dist/index.mjs holds the suite (scripts/build-cli.mjs).",
    'import { runCli } from "./index.mjs";',
    "process.exitCode = await runCli(process.argv.slice(2));",
    ""
  ].join("\n")
);

renameSync(join(dist, "cli.mjs.new"), join(dist, "cli.mjs"));

// The second command, datum-host-check (the host conformance kit, src/host-check): a bundle of its own,
// so neither command carries the other's code. Same staging-and-rename as the suite's bundle.
mkdirSync(staging, { recursive: true });
await build(hostCheckBuildOptions(root, "dist/.build/host-check.mjs"));
renameSync(join(staging, "host-check.mjs"), join(dist, "host-check.mjs"));
rmSync(staging, { recursive: true, force: true });

// The measured build (see SIZE_BUDGET_BYTES): the same bundle minified, in memory, after the shipped files are
// renamed into place, so it never widens the window in which a parallel build could clear the staging folder.
const measured = await build({ ...suiteOptions, minify: true, metafile: false, write: false });
const minifiedBytes = measured.outputFiles.find((file) => file.path.endsWith("index.mjs")).contents.length;

// Two budgets: the security suite's code (index.mjs minified, above) and the host check's bundle as shipped.
const HOST_CHECK_FILE = join(dist, "host-check.mjs");
let total = 0;
const files = [];
function walk(dir) {
  for (const entry of readdirSync(dir)) {
    const path = join(dir, entry);
    if (statSync(path).isDirectory()) {
      if (entry !== "types") walk(path);
    } else if (path.endsWith(".mjs")) {
      files.push(path);
      if (path !== HOST_CHECK_FILE) total += statSync(path).size;
    }
  }
}
walk(dist);

const problems = [];
for (const path of files) {
  const text = readFileSync(path, "utf8");
  if (/\b__name\(/.test(text)) problems.push(`${path} contains an injected __name helper`);
}
if (minifiedBytes > SIZE_BUDGET_BYTES)
  problems.push(
    `dist/index.mjs is ${minifiedBytes} bytes minified, over its ${SIZE_BUDGET_BYTES} budget (code has grown: a dependency pulled in, or a deliberate raise is due)`
  );
const hostCheckBytes = statSync(HOST_CHECK_FILE).size;
if (hostCheckBytes > HOST_CHECK_SIZE_BUDGET_BYTES)
  problems.push(`dist/host-check.mjs is ${hostCheckBytes} bytes, over its ${HOST_CHECK_SIZE_BUDGET_BYTES} budget`);
writeFileSync(
  join(dist, "bundle-size.txt"),
  `${files.map((path) => `${path.slice(root.length + 1)} ${statSync(path).size}`).join("\n")}\ntotal ${total}\nindex.mjs minified ${minifiedBytes}\nhost-check ${hostCheckBytes}\n`
);
if (problems.length > 0) {
  console.error(`build-cli: ${problems.join("; ")}`);
  process.exit(1);
}
console.log(
  `build-cli: ${files.length} files, ${total} bytes as shipped; index.mjs ${minifiedBytes} bytes minified (budget ${SIZE_BUDGET_BYTES}); host-check.mjs ${hostCheckBytes} bytes (budget ${HOST_CHECK_SIZE_BUDGET_BYTES})`
);
