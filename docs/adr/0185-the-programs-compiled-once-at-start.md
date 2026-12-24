# ADR 0185: The programs compiled once at start on the server hosts

## Status

Accepted.

## Context

The FastAPI and Spring Boot hosts answer each request in a fresh WebAssembly instance of `qjs-wasi.wasm`, so nothing one
run did reaches the next (ADR 0181). Every run read the program's text again: 676 KB for the sandbox program, 1.3 MB for
the PDF program. Most of what a run cost was QuickJS parsing that text. The smoke run of the sandbox program took 429
million WebAssembly instructions, of which 91 million were left once the text was no longer parsed.

QuickJS can write a compiled program as bytecode and read it back (`bjson`). It does not check bytecode it reads: bytes
it did not write itself can corrupt the guest's memory. The run script removes the `bjson` global before any form code. A
rule module can still import `qjs:bjson`, as it can `qjs:std`, which is one reason rule modules are host-trusted code.

## Decision

1. **The host compiles its own program text, in its own guest module, at start.** One guest run evaluates nothing of the
   program: it compiles the hash-checked text and prints the bytecode in the run's nonce frame. This happens before the
   proof runs, for the sandbox program and for the PDF program, and again at a recheck and at a restart. The proof runs
   use the result, so what is proved is what is served.

2. **The bytecode never leaves the process that made it, and none is accepted from outside.** It is held in memory, on
   the program object the compile answered. There is no cache on disk, no file in a package, no setting and no parameter
   that takes bytecode: a program override is text, checked and compiled as the bundled one is. Rule modules, definitions
   and all other guest input stay text.

3. **A run is as fresh as before.** It gets a new instance and its own copy of the program under its private, read-only
   `/app`, delivered as the text was. A short loader reads the copy; then the same `run.js` as ever captures the entry
   points and removes `std` and `bjson`. The nonce, the frame, the freeze, the stack check, and the memory, time and
   output limits are unchanged.

4. **A runtime that cannot compile runs the text.** An application's own runtime, or a guest module without `bjson`, ends
   the compile run cleanly and prints nothing. Every run then loads the text. Health and the start-up report say how each
   program is loaded (`sandboxProgram`, `pdfProgram`: `compiled`, or `text` with the reason). An application's stand-in
   runtime tells the compile run by `ProgramCompiler.isCompile(run)` (Java) or `datum_sandbox.protocol.is_compile(run)`
   (Python).

   A compile run that is refused, or stopped before its started marker, says nothing of the runtime. The host proves the
   program and compiles once more. If that ends the same way, the runs keep what they loaded before: at a recheck, the
   bytecode this process made of the same text on the same runtime, else the text, with how the compile ended as the
   reason. A refusal because stopped runs are still alive is answered as itself, as the proof's would be.

5. **A program that starts to compile and fails stops the start,** as one that does not answer its probe does. A
   cancelled compile judges nothing.

## Reasoning

- **Bytecode shipped in the package** would save the compile at start. It would also be a file whose bytes QuickJS
  trusts, tied to one build of the engine, that no reader can review. A hash says which bytes they are, not that they are
  safe to read.
- **A snapshot of an initialized instance** would save more, and would share memory made before the run between runs. It
  needs the engine's own support, which differs between Wasmtime and Endive.
- **The bytecode in a run's `/app`.** Wasmtime gives files to a guest from the host's file system, so its runtime writes
  each run's files to a new private directory (mode 0700) and removes it after the run, as it does for the text. A
  process that could change the file there could change the program's text there too. Nothing is read back from it.
- **What form code can do with it.** A definition is data to the program and reaches no bytecode. A rule module can: it is
  evaluated after `run.js` removed the `std` and `bjson` globals, but it can import `qjs:std` and `qjs:bjson`, read the
  program's file and have QuickJS read any bytes as bytecode. That was so before this decision, and it is why rule modules
  stay host-trusted. What protects the other runs is not the removal: each run has a fresh instance, its `/app` is private
  and read-only, and nothing is read back from a run but its framed answer, so what a module does ends with its own run.
  The hardening contracts of both hosts run such a module and check that the next run answers as before.

## Consequences

- The smoke run takes 91 million instructions in place of 429 million, and 1.5 MB of guest memory in place of 4.5 MB. It
  takes about a quarter to a third of the time it took (24 ms in place of 92 on Wasmtime, 32 to 35 in place of 108 to 112
  on Endive, on one laptop). Endive's JVM bytecode mode gains the least, about a quarter.
- A run saves the time it took to read the text and no more, so the larger the work, the smaller the share. The PDF
  program's `capabilities` call, which renders nothing, takes less than half the time (about 0.2 s in place of 0.4 to
  0.6). A render of the contract kits' `datum-pdf` document with its seven fonts gains about a tenth: 2.8 s in place of 3.0
  on Wasmtime, 2.4 to 2.5 in place of 2.7 to 2.8 on Endive. Without the fonts it is 0.6 to 0.7 s in place of 0.8 to 0.9.
- A start costs one compile per program, which its faster proof runs give back: a start is no slower than before on
  either host. The process holds the bytecode beside the text (0.4 MB for the sandbox program, 1.8 MB for the PDF
  program).
- The C stack a run uses is the same for the deepest definitions (42.8 KB of the hosts' 61 KB, ADR 0183). Reading the
  bytecode peaks at 11 KB for the sandbox program and 46 KB for the PDF program, 1 KB more than reading the text.
- The answers are the same, errors and limits included. A stack trace on stderr names the program `<evalScript>` in place
  of `/app/program.js`, with the same function names and lines.
- A failed run captured to disk is replayed with the program's text, which the capture's `meta.json` names by its hash.
- The conformance suite's program mode runs the text. Each host's contract kit runs both forms on the engine it ships.
- A Node server on `@argusvane/datum-quickjs-wasm-host` still evaluates the text for each sandbox (ADR 0181).
