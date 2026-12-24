import { describe, expect, it } from "vitest";

import { WasmValidationHost, type ComponentNode } from "@argusvane/datum-engine";

import { certifyWasmPlugin, createQuickJsValidationHost, FREEZE_INTRINSICS_SNIPPET } from "../src/index.js";
import { QuickJsProgramHost } from "../src/program-host.js";

/**
 * After the freeze a plugin module has no way from text to code: `eval` and `Function` are gone,
 * and no function it can reach leads to one of the four constructors that compile text. Each route
 * is an expression for something to call with a program text: it is closed when that throws.
 */
const ROUTES: Record<string, string> = {
  "eval, direct": "function (text) { return eval(text); }",
  "eval, indirect": "(0, eval)",
  "eval, on the global object": "globalThis.eval",
  Function: "Function",
  "new Function": "function (text) { return new Function(text); }",
  "Function, on the global object": "globalThis.Function",
  "the constructor of a function": "(function () {}).constructor",
  "the constructor of an arrow function": "(() => 1).constructor",
  "the constructor of an async function": "(async function () {}).constructor",
  "the constructor of an async arrow function": "(async () => 1).constructor",
  "the constructor of a generator": "(function* () {}).constructor",
  "the constructor of an async generator": "(async function* () {}).constructor",
  "the constructor of a class": "(class {}).constructor",
  "the constructor of a method": "({ m() {} }).m.constructor",
  "the constructor of a getter": "Object.getOwnPropertyDescriptor({ get g() { return 1; } }, 'g').get.constructor",
  "the constructor of a bound function": "(function () {}).bind(null).constructor",
  "the constructor of a built-in": "Math.max.constructor",
  "the constructor of a built-in constructor": "Array.constructor",
  "the constructor of a proxy of a function": "new Proxy(function () {}, {}).constructor",
  "the constructor of a species getter": "Object.getOwnPropertyDescriptor(Array, Symbol.species).get.constructor",
  "a prototype's descriptor":
    "(function (d) { return d.get ? d.get() : d.value; })(Object.getOwnPropertyDescriptor(Function_prototype(), 'constructor'))",
  "Reflect.get on a prototype": "Reflect.get(Function_prototype(), 'constructor')",
  "a prototype chain": "Object.getPrototypeOf(Object.getPrototypeOf(async function () {})).constructor",
  "Reflect.construct": "function (text) { return Reflect.construct((function () {}).constructor, [text]); }",
  "a subclass": "function (text) { return new (class extends (function () {}).constructor {})(text); }",
  "the functions on the call stack":
    "(function () { Error.prepareStackTrace = function (e, sites) { return sites; }; var sites = new Error('x').stack; delete Error.prepareStackTrace; for (var i = 0; i < sites.length; i += 1) { var f = sites[i].getFunction(); if (f && f.name === 'evalScript') { return f; } } return undefined; })()"
};

const form = { id: "form", type: "form", configuration: {}, children: {} } as unknown as ComponentNode;

/** A module that tries every route as it loads, and reports the ones that made code. */
const tries = `(function () {
  function Function_prototype() { return Object.getPrototypeOf(function () {}); }
  var open = [];
  ${Object.entries(ROUTES)
    .map(([name, route]) => `try { (${route})("1"); open.push(${JSON.stringify(name)}); } catch (e) {}`)
    .join("\n  ")}
  return { validators: [function () { return { errors: open.map(function (name) {
    return { code: "open", stage: "probe", source: "custom", severity: "error", parameters: { name: name } }; }) }; }] };
})()`;

async function openRoutes(options: { freezeIntrinsics?: boolean } = {}): Promise<unknown[]> {
  const host = await createQuickJsValidationHost([{ id: "tries", version: "1", source: tries }], options);
  try {
    const outcome = await host.run({
      context: { formId: "f", values: {}, locale: "en", form },
      policy: WasmValidationHost.STRICT_POLICY
    });
    return outcome.errors.map((error) => error.parameters?.name);
  } finally {
    host.dispose();
  }
}

describe("a plugin cannot make code from text", () => {
  it("finds every route closed", async () => {
    expect(await openRoutes()).toEqual([]);
  });

  it("would find them open without the freeze (the routes are real)", async () => {
    const open = await openRoutes({ freezeIntrinsics: false });
    // This engine has no Error.prepareStackTrace; quickjs-ng, the server hosts' engine, has it.
    expect(open).toEqual(Object.keys(ROUTES).filter((name) => name !== "the functions on the call stack"));
  });

  it("leaves none of the constructors, nor eval, anywhere a walk from the global object reaches", async () => {
    const host = await QuickJsProgramHost.create();
    try {
      host.evaluate(
        `(function () {
          var makers = [eval, Function, (function* () {}).constructor, (async function () {}).constructor, (async function* () {}).constructor];
          globalThis.isMaker = function (v) { return makers.indexOf(v) >= 0; };
        })();`,
        "hold"
      );
      host.evaluate(FREEZE_INTRINSICS_SNIPPET, "sandbox-freeze");
      const report = host.evaluateHandle(
        `(function () {
          var seen = new Set();
          var queue = [globalThis, function () {}, function* () {}, async function () {}, async function* () {}, class {}, new Error("x"), /x/, Promise.resolve(), [][Symbol.iterator]()];
          var found = 0;
          for (var i = 0; i < queue.length; i += 1) {
            var o = queue[i];
            if (o === null || (typeof o !== "object" && typeof o !== "function") || seen.has(o)) { continue; }
            seen.add(o);
            if (isMaker(o)) { found += 1; }
            queue.push(Object.getPrototypeOf(o));
            Reflect.ownKeys(o).forEach(function (key) {
              var d = Object.getOwnPropertyDescriptor(o, key);
              if ("value" in d) { queue.push(d.value); } else { queue.push(d.get, d.set); try { queue.push(o[key]); } catch (e) {} }
            });
          }
          return { found: found, walked: seen.size > 300 };
        })()`,
        "walk"
      );
      try {
        expect(host.vm.dump(report)).toEqual({ found: 0, walked: true });
      } finally {
        report.dispose();
      }
    } finally {
      host.dispose();
    }
  });

  it("gives a module nothing to import: this engine has no modules, so a run goes on without one", async () => {
    const host = await createQuickJsValidationHost([
      {
        id: "imports",
        version: "1",
        source: `(function () {
          var seen = "nothing";
          import("qjs:std").then(function () { seen = "a module"; }, function () { seen = "refused"; });
          return { validators: [function () { return { errors: [{ code: seen, severity: "info" }] }; }] };
        })()`
      }
    ]);
    try {
      const run = () =>
        host.run({
          context: { formId: "f", values: {}, locale: "en", form },
          policy: WasmValidationHost.STRICT_POLICY
        });
      await run();
      expect((await run()).errors.map((error) => error.code)).not.toContain("a module");
    } finally {
      host.dispose();
    }
  });

  it("leaves a function's own constructor property to the plugin", async () => {
    const host = await createQuickJsValidationHost([
      {
        id: "own",
        version: "1",
        source: `(function () {
          function Rule() {}
          Rule.constructor = "mine";
          var seen = [Rule.constructor, String((function () {}).constructor), new Rule().constructor === Rule, typeof (function () {})];
          return { validators: [function () { return { errors: [{ code: seen.join(","), severity: "info" }] }; }] };
        })()`
      }
    ]);
    try {
      const outcome = await host.run({
        context: { formId: "f", values: {}, locale: "en", form },
        policy: WasmValidationHost.STRICT_POLICY
      });
      expect(outcome.errors.map((error) => error.code)).toEqual(["mine,undefined,true,function"]);
    } finally {
      host.dispose();
    }
  });

  it("has no name Function to read, and loads a library that reads it over the shim the docs give", async () => {
    const certify = (library: string) =>
      certifyWasmPlugin({
        id: "library",
        version: "1",
        source: `(function () { ${library} return { validators: [] }; })()`
      });
    // site/docs/validation.md, "A library that reads Function".
    const shim = `function shim(text) {
      if (text !== "return this") throw new Error("the sandbox makes no code from text");
      return () => globalThis;
    }
    shim.prototype = Object.getPrototypeOf(shim);
    var Function = shim;`;
    for (const library of [
      "var root = Function('return this')(); if (root !== globalThis) throw new Error('root');",
      "var root = new Function('return this')(); if (root !== globalThis) throw new Error('root');",
      "var toText = Function.prototype.toString; toText.call(Object);",
      "Function.toString.call(Array);",
      "if (!(shimmed instanceof Function)) throw new Error('kind'); function shimmed() {}"
    ]) {
      const bare = await certify(library);
      expect(bare.ok, library).toBe(false);
      expect(bare.message, library).toMatch(/'?Function'? is not defined/);
      expect(await certify(`${shim} ${library}`), library).toMatchObject({ ok: true });
    }
  });
});
