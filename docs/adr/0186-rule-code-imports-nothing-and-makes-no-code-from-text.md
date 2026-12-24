# ADR 0186: Rule code imports nothing and makes no code from text

## Status

Accepted. It narrows what ADR 0185 says a rule module can do with bytecode.

## Context

The FastAPI and Spring Boot hosts run rule modules in `qjs-wasi.wasm`, a build of quickjs-ng whose command registers three
modules of its own: `qjs:std` (files, the standard streams, `exit`), `qjs:os` (sleeps, timers, directories) and
`qjs:bjson` (bytecode, which QuickJS does not check when it reads it: bytes it did not write itself can corrupt the
guest's memory). The run script removes the globals of those names. It did not remove the modules, so a rule module could
`import('qjs:std')`. The page's engine and the Node hosts' engine (Bellard's QuickJS, built with Emscripten) have no such
modules, so a rule that used one ran on two hosts and nowhere else.

What a module did there ended with its own run (a fresh instance, a private read-only `/app`, one framed answer), and rule
modules are reviewed host code. Still, nothing a rule is for needs any of it. Nor does a rule need `eval` or `Function`,
which every engine gave it.

quickjs-ng has no switch for `import()`. It refuses one from code that carries no file name (`no function filename for
import()`), because it has nothing to resolve the name against.

## Decision

1. **The freeze closes every way from text to code, on every host.** `FREEZE_INTRINSICS_SNIPPET` removes `eval` and
   `Function` from the global object and makes `constructor` read as undefined on the prototypes of the four kinds of
   function (plain, generator, async, async generator), which is how any function leads to a constructor that compiles
   text. It also removes `Error.prepareStackTrace`, which quickjs-ng has: it hands a program the functions on the call
   stack, and the run script's own loader is among them while a module loads. The page's sandbox, the Node hosts, the two
   server hosts and the conformance suite all evaluate the same snippet before any rule module, so a rule meets the same
   language everywhere.

2. **The server hosts load a rule module with no file name in its code.** The run script compiles each module's text,
   writes it as bytecode without its debug information and source, reads that back and evaluates it, in the run itself.
   The functions it needs (`std.evalScript`, `bjson.read`, `bjson.write`) are locals taken before the globals are removed.
   The bytecode is never kept, sent or accepted from anywhere: a rule module stays text to everything outside the run (ADR
   0185).

3. **Every run with a rule module proves it.** Before the first module, the run script loads an `import()` of its own the
   same way. The run goes on only if the engine refuses that one with `no function filename for import()`. An answer
   refuses the run, and so does any other failure: a guest that has no `qjs:std` would fail the import and still let a
   rule import something else. An engine that words the refusal differently is refused until the run script knows its words.

4. **No `bjson`, no rule modules.** A guest module without it runs every form that has none. A run with a rule module ends
   before its started marker (503), and stderr says why. The start's warning that the runtime cannot compile the program
   says so too. There is no setting that loads rules the old way.

5. **An `import()` nobody handles refuses the run.** The engine ends the run with an unhandled rejection, so nothing is
   judged. A module that catches the refusal goes on without what it asked for.

## Reasoning

- **Why the two parts need each other.** Code made by `eval` or by a function constructor names a file, so it could
  import. Without the freeze, the loader is bypassed in one line; without the loader, the freeze leaves `import()`.
- **Why undefined and not a constructor that throws.** `f.constructor` is not something a rule asks for. An undefined value
  fails at the place that uses it, and leaves nothing that looks callable. A function a module makes may still be given a
  `constructor` of its own.
- **A check of the source text** for `import` was not an option: it would refuse the word in a string or a comment, and it
  would be a second parser to keep right.
- **Compiling rule modules once at start**, as the programs are, would mean the host keeps bytecode for them, per form and
  per version, and a provider may answer a different list for each submission. A rule module is small, so a run compiles it.

## What it does not promise

- Rule modules stay reviewed, trusted code. This closes what a careless rule or a bundled dependency could reach, and it
  keeps the page and the server alike. It is not a boundary against someone who writes a module to attack the engine: a
  flaw in QuickJS itself is still a way out of these limits, and the runtime's own limits are what is left then.
- The layers behind it stay as they were and are still tested: the fresh instance, the read-only `/app`, the frame, the
  output caps, the budget that also cuts a sleep, and the fixed clock and randomness.
- A rule module that runs as ordinary code, outside a sandbox (a plugin's validator in the page, or a host that evaluates
  the sandbox program without the freeze), has whatever that place gives it. The short server examples in the
  documentation are such hosts, and say so.
- `QuickJsWasmHostAdapter` built with `freezeIntrinsics: false` leaves `eval` and `Function` in place with the rest.

## Consequences

- This breaks a rule module that uses `eval`, `Function`, `instanceof Function` or `import()`, and one that bundles a
  library that does. The name `Function` does not exist, so a library that only reads `Function.prototype` or
  `Function.toString`, or finds the global object with `Function('return this')()`, throws a ReferenceError while it loads,
  and on a server every submission of that form then fails. These are common in utility libraries. `certifyWasmPlugin`
  finds it before the module ships, and a shim the bundler injects for the name is enough for such a library
  (site/docs/validation.md has one). A library that builds functions from text (some template engines and schema
  validators) needs a build that does not.
- On the server hosts a rule's code has no line numbers and no source once it is loaded. An error thrown while a module
  loads names the function and the module's line in `run.js`, not the line in the rule; `error.stack` and
  `Function.prototype.toString` in a rule say as little. The page's sandbox still has both. An error in a validator is
  reported by its message, as before.
- A module that does not parse is reported on stderr with its id, its version and the line.
- In the page's sandbox and on the Node hosts an `import()` nobody handles is a rejected promise like any other and does not
  refuse the answer; on the server hosts it does.
- A run with a rule module takes about 2 million more WebAssembly instructions, against 91 million for the smoke run.
- The hardening rules of `datum-host-check` still ask for `qjs:std`. A host passes HRD-04 when the run is refused and
  nothing forged comes back: the run fails on the `import()` nobody handles, or the frame refuses the bytes. A Node host on
  the page's sandbox does not pass it. Nothing is forged there, but the run answers as usual, and the case cannot take
  that answer: the forged outcome has no errors either, so a 200 does not say which of the two the host took.
