import { kernelRuleRun } from "../expressions/compile.js";
import { isScopedExpressionPath as isScopedPath } from "../expressions/condition-shape.js";
import type { RunScope } from "../expressions/expression.js";
import type { ComponentNode } from "../schema/types.js";
import { kernelReadFlag } from "../state/semantic-state.js";
import { extractDependencies } from "../rules/dependencies/dependency-extractor.js";
import { kernelExprReadsClock } from "../rules/evaluator/evaluator.js";
import { isRecord } from "../util/values.js";
import { journeyOwn } from "./journey-shared.js";
import type { JourneyDiagnostic, JourneyDiagnosticCode } from "./journey-diagnostic-types.js";
import type { JourneyDiagnosis } from "./journey-diagnostic-context.js";
import { ancestorsOf, indexTree, quotedList, ruleOf, type TreeIndex } from "./journey-diagnostic-reading.js";
import { presentationRead, type OwnNodes } from "./journey-own-nodes.js";

/**
 * Findings about the form's own rules and keys: rules a server checking the submission cannot run
 * as the browser does, browser-only rules it does not enforce, rules reading a field the
 * journey's pages own, and collection paths under `@`. With no journey, the browser-only ones
 * alone ({@link diagnoseFormRules}).
 */

/** Rules a server checking the submission cannot evaluate: it has no host context. */
export function checkServerRules(diagnosis: JourneyDiagnosis, reportedLeftOut: ReadonlySet<string>): void {
  const { report, index, root, journey, ownership, componentOfPath } = diagnosis;
  for (const node of index.order) {
    const rules = node.rules;
    if (!rules) {
      continue;
    }
    // A component on no page of the journey whose visibility reads host. keeps the lenient
    // fold on both sides: hidden, not required, not checked. One on a page, or
    // holding a listed component, keeps the usual difference — the browser follows the host,
    // the server its configuration — and the components on no page under it are named, since
    // the fold reads them the lenient way through it.
    const onNoPage =
      node.id !== root.id && !ownership.structural[node.id] && (ownership.pagesOf[node.id] ?? []).length === 0;
    const configured = kernelReadFlag(node.configuration, "hidden") ? "hidden" : "shown";
    const under =
      onNoPage || !rules.visibleWhen
        ? []
        : index.order
            .filter(
              (candidate) =>
                reportedLeftOut.has(candidate.id) &&
                ancestorsOf(index, candidate.id).some((ancestor) => ancestor.id === node.id)
            )
            .map((candidate) => candidate.id);
    const visibility = onNoPage
      ? `, and ${node.id} is on no page of journey "${journey.id}": neither side holds it to its rules there — not required, not checked`
      : `, so the server treats ${node.id} as ${configured}${
          under.length > 0
            ? `; ${quotedList(under)} in it ${under.length === 1 ? "is" : "are"} on no page of journey "${journey.id}", so neither side holds ${under.length === 1 ? "it" : "them"} to ${
                under.length === 1 ? "its" : "their"
              } rules there`
            : ""
        }`;
    const checked: Array<[string, unknown, string, string]> = [
      ["visibleWhen", rules.visibleWhen, "visibility rule", visibility],
      ["enabledWhen", rules.enabledWhen, "enabled rule", ""],
      ["readonlyWhen", rules.readonlyWhen, "read-only rule", ""],
      // The kernel reads such a rule as false: the browser holds the field to it, the
      // server does not — and on no page of the journey, neither does the browser (`kernelFoldRequiredReadsHost`): it would hold the person to a rule nobody can answer here.
      [
        "requiredWhen",
        rules.requiredWhen,
        "required rule",
        onNoPage
          ? `, and ${node.id} is on no page of journey "${journey.id}": neither side holds it to that rule there`
          : `, so the server does not hold ${node.id} to it`
      ],
      ["value", rules.value, "calculation", ""]
    ];
    /** The names of the rules reading the clock that no finding above has covered: one `rule.reads-clock` names them all. */
    const clockRules: string[] = [];
    /** The form fields a secret rule reads that a browser-only rule may hide, each said once. */
    const saidHidden = new Set<string>();
    for (const [key, source, name, consequence] of checked) {
      const rule = ruleOf(source);
      if (rule === undefined) {
        continue;
      }
      const run: RunScope = kernelRuleRun(source);
      const serverOnly = run === "server" || run === "server-secret";
      const paths = [...extractDependencies(rule)];
      const hostPath = paths.find((path) => path.startsWith("host."));
      const clock = kernelExprReadsClock(rule);
      // A rule run on both sides that reads `host.` warns. A browser-only rule the server skips as it skips a host read, so
      // there is nothing to say; a server-only one is the next finding's.
      if (run === "both" && hostPath !== undefined && key !== "value") {
        report(
          "warning",
          "rule.reads-host",
          `The ${name} of ${node.id} reads ${hostPath}, which a server checking the submission does not have${consequence}.`,
          { componentId: node.id }
        );
      }
      if (serverOnly && hostPath !== undefined) {
        report(
          "error",
          "rule.server-cannot-run",
          `The ${name} of ${node.id} runs on the server only and reads ${hostPath}, which the server does not have, so it never runs: ${node.id} behaves as if it had no ${name}.`,
          { componentId: node.id }
        );
      } else if (serverOnly && clock) {
        report(
          "warning",
          "rule.server-cannot-run",
          `The ${name} of ${node.id} runs on the server only and reads today(): it runs only when the host gives the server the day, and is skipped otherwise, as if ${node.id} had no ${name}.`,
          { componentId: node.id }
        );
      } else if (clock) {
        clockRules.push(name);
      }
      if (key === "requiredWhen" && run === "browser") {
        report(
          "warning",
          "rule.browser-only-required",
          `The required rule of ${node.id} runs in the browser only, so the server does not enforce it: a submission that skips the answer passes there.`,
          { componentId: node.id }
        );
      }
      if (run === "server-secret") {
        for (const path of paths) {
          const read = isScopedPath(path) ? undefined : componentOfPath(path);
          if (read === undefined || saidHidden.has(read)) {
            continue;
          }
          const chain = [index.nodeById.get(read), ...ancestorsOf(index, read)];
          const hider = chain.find(
            (candidate) =>
              candidate !== undefined &&
              candidate.rules !== undefined &&
              ruleOf(candidate.rules.visibleWhen) !== undefined &&
              kernelRuleRun(candidate.rules.visibleWhen) === "browser"
          );
          if (hider === undefined) {
            continue;
          }
          saidHidden.add(read);
          const through = hider.id === read ? "" : ` (through ${hider.id})`;
          report(
            "warning",
            "rule.secret-reads-browser-hidden",
            `The secret ${name} of ${node.id} reads ${read}, which a browser-only rule may hide${through}: the server, which never runs that rule, reads the answer the browser kept or dropped by ${read}'s hidden-value behaviour.`,
            { componentId: node.id }
          );
        }
      }
    }
    if (clockRules.length > 0) {
      const names =
        clockRules.length === 1
          ? (clockRules[0] as string)
          : `${clockRules.slice(0, -1).join(", ")} and ${clockRules[clockRules.length - 1] as string}`;
      report(
        "warning",
        "rule.reads-clock",
        `The ${names} of ${node.id} ${clockRules.length === 1 ? "reads" : "read"} today(): the server judges it by its own clock, so a submission checked on another day may be judged differently.`,
        { componentId: node.id }
      );
    }
  }
}

/**
 * A required field whose own or inherited `visibleWhen` runs in the browser only: the server
 * skips that rule, so it still demands the answer the browser hid. One finding per field.
 */
export function browserOnlyVisibility(
  index: TreeIndex,
  say: (code: JourneyDiagnosticCode, message: string, componentId: string) => void
): void {
  for (const node of index.order) {
    const required = kernelReadFlag(node.configuration, "required") || node.rules?.requiredWhen !== undefined;
    if (!required) {
      continue;
    }
    const hider = [node, ...ancestorsOf(index, node.id)].find(
      (candidate) =>
        candidate.rules !== undefined &&
        ruleOf(candidate.rules.visibleWhen) !== undefined &&
        kernelRuleRun(candidate.rules.visibleWhen) === "browser"
    );
    if (hider === undefined) {
      continue;
    }
    const through = hider.id === node.id ? "" : ` (through ${hider.id})`;
    say(
      "rule.browser-only-visibility",
      `The visibility rule of ${node.id}${through} runs in the browser only, so the server does not hide ${node.id} and still requires its answer where the browser hid it.`,
      node.id
    );
  }
}

/** The rules of a form component, by the name the Rules tab gives them. */
const RULE_NAMES: Record<string, string> = {
  visibleWhen: "visibility rule",
  enabledWhen: "enabled rule",
  readonlyWhen: "read-only rule",
  requiredWhen: "required rule",
  value: "calculation",
  defaultValue: "default value",
  filter: "filter"
};

/**
 * Rules of the form reading a field the journey's pages own: the form's rules and
 * calculations see the form's answers only — an own answer is kept out of them in the
 * browser and never reaches the server — so such a read is always unanswered. Read by the
 * own node's id, or by its key under this journey's `@` prefix.
 */
export function checkPresentationReads(diagnosis: JourneyDiagnosis, ownNodes: OwnNodes): void {
  const { report, index } = diagnosis;
  for (const node of index.order) {
    if (!isRecord(node.rules)) {
      continue;
    }
    for (const [key, source] of Object.entries(node.rules as Record<string, unknown>)) {
      const rule = ruleOf(source);
      if (rule === undefined) {
        continue;
      }
      const said = new Set<string>();
      for (const path of extractDependencies(rule)) {
        const own =
          isScopedPath(path) || said.has(path) ? undefined : presentationRead(diagnosis, ownNodes, path, false);
        if (own === undefined) {
          continue;
        }
        said.add(path);
        report(
          "error",
          "rule.reads-presentation-field",
          `The ${journeyOwn(RULE_NAMES, key) ?? `${key} rule`} of ${node.id} reads ${own.what}: the form's rules read the form's answers only, so it always reads as unanswered${
            own.instead !== undefined ? ` — read ${own.instead} instead` : ""
          }.`,
          { componentId: node.id }
        );
      }
    }
  }
}

/**
 * `@` starts the keys a presentation keeps its own fields' answers under in the browser:
 * a form key spelled so is a form value all the same — the browser keeps it and
 * sends it, the kernel judges it — so it is a warning, never an error; but an own field whose
 * key it would be is dropped (rule I, an error where it happens). Only a repeating section's
 * collection path (a data grid's among them) can be spelled so: a data key under `@` is no
 * data key (the engine keys the field by its id) and an id under `@` no id, and the builder
 * refuses both. Said once per component in a definition (`diagnoseJourneys`).
 */
export function checkReservedPrefix(diagnosis: JourneyDiagnosis): void {
  const { report, index, root } = diagnosis;
  for (const node of index.order) {
    if (node.id === root.id) {
      continue;
    }
    const collection: unknown = node.collection;
    const keys: Array<[string, unknown]> = [
      ["collection path", isRecord(collection) ? collection.collectionPath : undefined]
    ];
    for (const [what, value] of keys) {
      if (typeof value === "string" && value.startsWith("@")) {
        report(
          "warning",
          "data-key.reserved-prefix",
          `${node.id}: its ${what} "${value}" starts with @, as the keys a journey keeps its own fields' answers under in the browser do (@ and its id). The form's values there are kept and sent as any others; but a page's own field whose answer would land on one of them is left off its page. Start it with a letter to keep the two apart.`,
          { componentId: node.id }
        );
        break;
      }
    }
  }
}

/**
 * Findings about the form alone, for a definition with no journey: the browser-only rules the
 * server does not enforce (a required rule, a visibility rule over a required field).
 */
export function diagnoseFormRules(root: ComponentNode): JourneyDiagnostic[] {
  const out: JourneyDiagnostic[] = [];
  const index = indexTree(root);
  const say = (code: JourneyDiagnosticCode, message: string, componentId: string): void => {
    out.push({ severity: "warning", code, journeyId: "", message, componentId });
  };
  for (const node of index.order) {
    if (
      node.rules?.requiredWhen !== undefined &&
      ruleOf(node.rules.requiredWhen) !== undefined &&
      kernelRuleRun(node.rules.requiredWhen) === "browser"
    ) {
      say(
        "rule.browser-only-required",
        `The required rule of ${node.id} runs in the browser only, so the server does not enforce it: a submission that skips the answer passes there.`,
        node.id
      );
    }
  }
  browserOnlyVisibility(index, say);
  return out;
}
