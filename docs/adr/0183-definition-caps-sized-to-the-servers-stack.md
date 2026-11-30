# ADR 0183: Definition caps sized to the servers' stack

## Status

Accepted.

## Context

The Spring Boot and FastAPI hosts run the sandbox program on quickjs-ng's `qjs-wasi.wasm` (ADR 0176). The
module's C stack is fixed at link time: 64 KiB of linear memory under `__stack_pointer`'s initial value, above the
module's static data, which the stack cannot grow past. QuickJS-ng compiles its own stack check out under WASI, so
both hosts rewrite every write of the stack pointer to trap 512 bytes above the floor, behind a 4 KiB canary
(`StackGuardRewrite` and `StackGuard` on the JVM, `datum_sandbox_wasmtime._stack` in Python). A run that needs more
than about 61 KB of C stack ends as a trap and a 503, with no verdict.

Every JavaScript call costs that stack a frame, about 350 to 450 bytes, and some native code recurses on its own. So
any recursion the program makes over what an author wrote is bounded only by what the author wrote, unless the
definition check bounds it. The check bounded component depth (32 levels, ADR 0029) and a formula's nesting (100
levels, ADR 0139), but the second was sized to the page's 1 MiB stack. A definition the check accepted could then
fail every submission on a server. Measured on the pinned module, peak C stack of one run:

| Input | Peak |
|---|---|
| A trivial definition and answer (the program's own floor) | 10.7 KB |
| 32 levels of components of every container kind | 30.2 KB |
| An answer nested 62 levels deep (the deepest the hosts take) | 33.8 KB |
| A formula of 10 nested parentheses, calls or `if`s; 20; 30 to 99 | 37.6 to 42.3 KB; 64.5 KB (trap); 91 to 103 KB (overrun) |
| A rule tree of 40, 60, 98 right-nested levels | 40.2, 58.8, 91.1 KB (overrun) |
| A `between` or `in` over a chain of 1,000, 2,000, 5,000 terms | 26, 42, 69 to 80 KB (overrun) |
| A field pattern of 400 nested groups (compiled by `check`); 499 | 56.2 KB; overrun |
| `matches` with a 32-group pattern at the bottom of a 10-level formula | 51.6 KB |
| The `public` answer of a definition whose configuration nests 100, 200 levels | 51.4 KB, overrun |

The costs per level: about 3 KB for a level of formula text (the descent is seven or eight frames a level), 0.85 KB
for a right-nested level of a rule tree (the evaluator's two frames), about 1 KB for a group of a pattern in the risk
analysis and 0.13 KB in the engine's own compile, 0.45 KB for a level of the answer's recursive writer. The `between`
and `in` chains cost 16 bytes a term: their lowering copied the left operand with a JSON round trip, which the
engine's native code does recursively.

## Decision

1. **A recursion over author input is a loop where that is simple, and capped where it is not.** The copy
   `between`, an interval and `in (…)` make of their left operand (`kernelFormulaClone`) is an explicit-stack copy
   with a JSON round trip's result. A keyed path read (`kernelExprReadKeyed`) is a loop. The outcome's writer
   (`kernelStableWrite`) recurses 16 levels and writes the rest with its explicit-stack twin, byte for byte the same.
   The formula parser, the evaluator and the pattern analysis stay recursive, each bounded by a cap.

2. **The caps are sized so the deepest accepted definition peaks under about 48 KB.** That leaves the room below the
   hosts' guard for the answer and the run script, whatever the definition holds. The caps belong to the definition,
   so they hold on every engine, the page's and the builder's included; neither is looser than the sandbox.

   | Cap | Value | Peak at the cap |
   |---|---|---|
   | Nesting in a formula's text (`kernelFormulaMaxDepth`) | 10 levels | 42.3 KB (calls); 11 levels are refused by the parse at 43.6 KB |
   | JSON levels of a rule written as a tree (`kernelExpressionMaxDepth`) | 40 | 40.2 KB (right-nested `and`) |
   | Groups nested in a pattern (`kernelRegexNestingMax`) | 16 | 24.3 KB (a field pattern at run); 38.1 KB in `matches` at the bottom of a 10-level formula |

   Unchanged and measured with them: components 32 levels deep (30.2 KB), a form-test list 32 levels deep
   (33.6 KB). After the loops: a `between` over 20,000 terms 10.7 KB, a `public` answer whose configuration nests
   300 levels 12.0 KB.

3. **`check` refuses a definition past a cap, under every formula policy.** The structure pass compiles the
   definition's formulas once (the compile `check` reports is that one) and refuses each formula or tree nested past
   its cap as `formula.tooDeep`, at the rule (`rules:<componentId>:<key>`, `journey:…`, `pdf:…`) with the cap as
   `limit`; a field pattern nested past 16 groups is `component.pattern.tooDeep`. The save check, `/inspect` and
   registration all run `check`, so the author learns of it at Save. The formula's own problem, `tooDeep`, stays in
   `problems`. A run reads a formula or tree past its cap as one that cannot be read, and no pattern past its cap is
   compiled anywhere (`kernelRegexTooDeep`): the kernel, the browser's stage, the inspector and `matches` refuse it
   first.

4. **The caps add up nowhere they could stack.** The parse of a formula, its evaluation, the component walks and the
   answer's walks run apart, each from near the program's floor. The deepest definition with every cap reached at
   once (32 levels of components of every kind whose leaf holds the deepest formula, tree and pattern, a journey page
   whose own node is as deep with the deepest formula on it and on a route, and a 62-level answer at the leaf) peaks
   at 42.8 KB in a run and 42.9 KB in `check`, under the hosts' 61 KB.

5. **The security suite holds every host to it.** DEF-17 reads each cap at its boundary and one level past it, and
   runs the deepest accepted definitions for a verdict; the builder profile saves the deepest and is refused one
   level past. The suite's runner on `qjs-wasi.wasm` rewrites the module with the hosts' stack check and reads the
   lowest stack pointer of each call, so a run that would trap on a server is no answer there either.

## Consequences

- A definition nested past a cap, accepted before, is refused at Save. Formulas that deep are not written by hand,
  and a long chain of terms (`a + b + c …`, `x in (1, 2, …)`, `… or …`) is no nesting.
- A new recursion over author input needs a loop or a cap, measured on the pinned module the way the table above was.
