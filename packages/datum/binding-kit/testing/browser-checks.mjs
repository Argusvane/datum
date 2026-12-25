// What a binding's own browser checks start from: the binding built from source, headless Chromium
// over the conformance suite's host page and driver, and the design-system files its
// binding-check.json lists. A script in the package's tests/ (datumBinding.checks) keeps its cases only:
//
//   const { open, check, assert, close, finish } = await browserChecks(import.meta.url, "govuk checks");
//   try { await check("...", async () => { const c = await open(); ... }); } finally { await close(); }
//   finish();
//
// Options every such script takes: --port <n> (default: the first free port of the kit's range) and
// --shots <dir> (pictures of the checks that take one).
import { mkdirSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { buildRun, openCase, startBrowser } from "@argusvane/datum-conformance-suite/binding-check";
import { loadBindingPackage, renderAssets } from "../lib/binding-package.mjs";
import { pickPort } from "../lib/ports.mjs";
import { assert, createResults, eq } from "./results.mjs";

const PAGE_HOST = join(dirname(fileURLToPath(import.meta.url)), "page-host.ts");

/**
 * Builds the binding whose tests/ folder holds the script at `scriptUrl` and starts the browser.
 *   extraBuilds  more binding modules to serve (paths from the script's folder), for `open({ build })`
 *   pageHost     builds page-host.ts beside the binding, for `openProbe`; its plugin is the module's `<id>Plugin`
 */
export async function browserChecks(scriptUrl, name, { extraBuilds = [], pageHost = false } = {}) {
  const here = dirname(fileURLToPath(scriptUrl));
  const pkg = loadBindingPackage(resolve(here, ".."));
  const assets = renderAssets(pkg.assets);
  const option = (flag) => {
    const at = process.argv.indexOf(flag);
    return at < 0 ? undefined : process.argv[at + 1];
  };
  const shots = option("--shots");
  if (shots) mkdirSync(shots, { recursive: true });

  const stem = name.replace(/ /g, "-");
  const built = await buildRun({
    binding: pkg.entry,
    name: stem,
    extraEntries: pageHost ? { probe: PAGE_HOST } : {}
  });
  const others = [];
  for (const path of extraBuilds) others.push(await buildRun({ binding: join(here, path), name: `${stem}-extra` }));
  const browser = await startBrowser({
    port: option("--port") ? Number(option("--port")) : await pickPort(),
    roots: [pkg.dir],
    builds: [built, ...others]
  });
  const results = createResults(name);

  /** A page with the binding under test loaded into the suite's `window.bc`. */
  const open = ({ build = built, ...extra } = {}) =>
    openCase(browser, {
      hostUrl: build.hostUrl,
      bindingUrl: build.bindingUrl,
      assets,
      bodyClass: pkg.assets.bodyClass,
      ...extra
    });

  /** A page whose `mount` draws a form through page-host.ts (`window.__probe`), waiting `settle` ms after it. */
  async function openProbe({ settle = 0 } = {}) {
    const page = await browser.open("/binding-check.html");
    await page.waitForFunction("window.bindingCheckReady === true", undefined, { timeout: 30000 });
    await page.evaluate(
      `(async () => { window.__host = await import(${JSON.stringify(built.urlOf("probe"))}); window.__binding = (await import(${JSON.stringify(built.bindingUrl)})); })()`
    );
    const sleep = (ms) => new Promise((done) => setTimeout(done, ms));
    return {
      page,
      ev: (expr) => page.evaluate(expr),
      sleep,
      async mount(options) {
        const payload = JSON.stringify({ ...options, assets });
        await page.evaluate(
          `(async () => { const o = ${payload}; o.binding = window.__binding.createBinding(window.__host.lit, window.__host.datum); o.plugin = window.__binding[${JSON.stringify(`${pkg.id}Plugin`)}]; await window.__host.mountProbe(o); })()`
        );
        await sleep(settle);
      },
      async validate() {
        await page.evaluate(`__probe.runtime.validate().then(() => __probe.form.updated())`);
        await sleep(700);
      },
      close: () => page.close()
    };
  }

  return {
    assets,
    builds: [built, ...others],
    shots,
    open,
    mountDefinition: (c, definition, options = {}) =>
      c.page.evaluate(`bc.mount(${JSON.stringify({ definition, ...options })})`),
    /** The picture of a page, written with --shots only. */
    async shot(c, file) {
      if (shots) writeFileSync(join(shots, `${file}.png`), Buffer.from(await c.shot(), "base64"));
    },
    /** `probe(id, run)`: `run` on a page of its own; what it throws is a FAIL of `id`. */
    probes: (options) => async (id, run) => {
      let p;
      try {
        p = await openProbe(options);
        await run(p);
      } catch (error) {
        results.say("FAIL", id, `probe error: ${String(error?.message ?? error).split("\n")[0]}`);
      } finally {
        // Closing only tidies up: a page that fails to close does not change the probe's result.
        await p?.close().catch(() => undefined);
      }
    },
    assert,
    eq,
    ...results,
    async close() {
      await browser.close();
      for (const build of [built, ...others]) build.dispose();
    }
  };
}

/** The expression for a component's field in the form a probe drew. */
export const wrap = (id) => `__probe.root.querySelector('.datum-live-field[data-component-id="${id}"]')`;
