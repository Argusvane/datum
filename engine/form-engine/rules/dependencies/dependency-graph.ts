import type { Expression } from "../../core/expressions/expression.js";
import { kernelFindCalculationCycle } from "./calculation-cycle.js";
import { extractDependencies } from "./dependency-extractor.js";

/**
 * Maps rule dependencies to the components whose rules must be recomputed when a value
 * changes, and detects calculation cycles.
 *
 * Only form-scoped, non-prefixed dependency paths participate in `affectedBy` — `row.`,
 * `ancestor.`, `component`, and `host.` references are contextual and recomputed on every
 * pass regardless.
 *
 * A rule that names a repeating section reads its entries, so it depends on every field of
 * them ({@link registerSectionMember}): a total over a column runs after the column's own
 * calculation, and a column whose total never settles is named as a cycle through it.
 */
export class DependencyGraph {
  /** dependency path -> component ids whose rules read it */
  private readonly dependents = new Map<string, Set<string>>();
  /** component id -> the form-scoped paths its rules read */
  private readonly reads = new Map<string, Set<string>>();
  /** component id -> component ids it consumes as calculation inputs */
  private readonly calcInputs = new Map<string, Set<string>>();
  /** section id -> the ids of the fields of its entries */
  private readonly members = new Map<string, Set<string>>();

  /** Records that `memberId` is a field of the entries of the section `sectionId`. */
  public registerSectionMember(sectionId: string, memberId: string): void {
    addTo(this.members, sectionId, memberId);
  }

  public registerRule(componentId: string, expression: Expression, isCalculation = false): void {
    const deps = extractDependencies(expression);
    for (const dep of deps) {
      if (isContextualScope(dep)) {
        continue;
      }
      const rootId = leadingSegment(dep);
      addTo(this.dependents, rootId, componentId);
      addTo(this.reads, componentId, rootId);
      if (isCalculation) {
        addTo(this.calcInputs, componentId, rootId);
      }
    }
  }

  /**
   * Records that the calculation of `componentId` reads the calculation of `inputId` in a way
   * {@link registerRule} does not see: a cell of a repeating section reading another cell of its
   * own row through `row.`, a total reading the column of a section it names
   * (`registerCalculationInputs`, `calculation-graph.ts`). Counts for {@link findCalculationCycle}
   * alone.
   */
  public registerCalculationInput(componentId: string, inputId: string): void {
    addTo(this.calcInputs, componentId, inputId);
  }

  /** Component ids whose rules read any of the changed paths (direct + transitive calc). */
  public affectedBy(changedPaths: string[]): string[] {
    const result = new Set<string>();
    const queue = [...changedPaths.map(leadingSegment)];

    while (queue.length > 0) {
      const path = queue.shift();
      if (path === undefined) {
        continue;
      }
      for (const dependent of this.dependents.get(path) ?? []) {
        if (!result.has(dependent)) {
          result.add(dependent);
          // A calculation's output can feed another rule: follow the chain.
          queue.push(dependent);
        }
      }
    }

    return [...result];
  }

  /** The ids a component's rules read: a section named counts with every field of its entries. */
  public dependenciesOf(componentId: string): string[] {
    return [...this.withMembers(this.reads.get(componentId))];
  }

  /**
   * Returns a calculation cycle as an ordered id list if one exists, else `undefined`.
   * A cycle means calc(A) reads B and calc(B) reads A (directly or transitively).
   *
   * With `throughSections`, a read of a section reads every field of its entries, as the kernel
   * names a recompute that did not settle. Without it, only what a rule names counts, of a
   * section the column it names ({@link registerCalculationInput}): a field of an entry that
   * reads a total over another column (a line's share of the total) settles once the total does,
   * so it is no cycle to refuse a form for before it has run.
   */
  public findCalculationCycle(throughSections = false): string[] | undefined {
    // The same check the sandbox kernel names a non-settling recompute's cycle with.
    const { ids, inputs } = this.calculationEdges(throughSections);
    return kernelFindCalculationCycle(ids, inputs);
  }

  /**
   * The calculations, and for each (`inputs[i]` for `ids[i]`) the ids it reads: what
   * {@link findCalculationCycle} looks for a cycle in, for a caller that names every loop and
   * not the first (the builder's Logic view).
   */
  public calculationEdges(throughSections = false): { ids: string[]; inputs: string[][] } {
    const ids = [...this.calcInputs.keys()];
    const inputs = ids.map((id) =>
      throughSections ? [...this.withMembers(this.calcInputs.get(id))] : [...(this.calcInputs.get(id) ?? [])]
    );
    return { ids, inputs };
  }

  /** `ids`, each section among them followed by the fields of its entries, in that order. */
  private withMembers(ids: ReadonlySet<string> | undefined): Set<string> {
    const out = new Set<string>();
    for (const id of ids ?? []) {
      out.add(id);
      for (const member of this.members.get(id) ?? []) {
        out.add(member);
      }
    }
    return out;
  }
}

function addTo(map: Map<string, Set<string>>, key: string, value: string): void {
  const existing = map.get(key);
  if (existing) {
    existing.add(value);
  } else {
    map.set(key, new Set([value]));
  }
}

function isContextualScope(path: string): boolean {
  return (
    path === "component" ||
    path.startsWith("component.") ||
    path.startsWith("row.") ||
    path.startsWith("ancestor.") ||
    path.startsWith("host.")
  );
}

function leadingSegment(pathKey: string): string {
  const bracket = pathKey.indexOf("[");
  const dot = pathKey.indexOf(".");
  const candidates = [bracket, dot].filter((index) => index >= 0);
  if (candidates.length === 0) {
    return pathKey;
  }
  return pathKey.slice(0, Math.min(...candidates));
}
