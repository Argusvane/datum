import type { ComponentNode } from "../schema/types.js";
import { readJourneys, type Journey } from "../schema/journey.js";
import type { JourneyDiagnostic, JourneyDiagnosticOptions } from "./journey-diagnostic-types.js";
import { startDiagnosis } from "./journey-diagnostic-context.js";
import { readOwnNodes } from "./journey-own-nodes.js";
import { checkPages, checkPaths } from "./journey-page-checks.js";
import { checkUnassigned } from "./journey-unassigned-checks.js";
import { checkCalculationBranches, checkCalculationInputs } from "./journey-calc-checks.js";
import {
  browserOnlyVisibility,
  checkPresentationReads,
  checkReservedPrefix,
  checkServerRules,
  diagnoseFormRules
} from "./journey-form-checks.js";
import { journeyWalkGraph } from "./journey-walks.js";

export type {
  JourneyDiagnostic,
  JourneyDiagnosticCode,
  JourneyDiagnosticOptions,
  JourneyUsabilityRule
} from "./journey-diagnostic-types.js";
export { journeyEmptyAnswer } from "./journey-requirements.js";
export { journeyAliasFits } from "./journey-value-shapes.js";
export {
  exploreJourneyWalks,
  journeyCertainWalk,
  journeyWalkGraph,
  type JourneyCertainWalk,
  type JourneyWalkGraph,
  type JourneyWalkOptions,
  type JourneyWalkResult
} from "./journey-walks.js";

/**
 * What is wrong with a journey as written, for the builder to show beside it and
 * `<datum-form debug>` to log when a journey starts. Findings, never throws: a journey with
 * errors still runs — the path engine passes over what it cannot follow (an unknown or
 * backward route, a component the form does not have) — but it will not do what its author
 * meant.
 *
 * Errors are journeys that cannot work as written; warnings are journeys that work but
 * probably not as intended (a page no path reaches, a condition that can only ever read an
 * unanswered question).
 *
 * **Presentations.** A page may hold nodes of its own beside the component ids it
 * lists. Where they stand is never worked out here: every finding reads the one ownership the
 * browser and the server share (`journeyOwnership`) and the usability rules behind it
 * (`journeyOwnNodeRule`, `journeyTargetUsable`, `journeyHoldsOwnAnswer`), so a form field a
 * page references, fills through an alias or works out is on that page for every check — never
 * left out, never unknown. A
 * condition or a form rule reading an own field, which no side can follow, is an error
 * (`condition.reads-presentation-field`, `rule.reads-presentation-field`).
 *
 * **The nodes of a page's own** are judged node by node, each finding
 * naming the node it is about (`ownNodeId`) for the designer to draw it there. A node a
 * usability rule ignores is an error under the code that says why — an id that is not its own
 * (`field.id-clash`), a type or a data binding a page cannot hold (`field.unsupported-type`,
 * `field.data-binding`), a reference naming nothing (`page.unknown-component`), an unknown,
 * unusable or already placed target (`map.unknown-target`, `map.target-unusable`,
 * `map.target-conflict`) — and `presentation.entry-unusable` for the rest (an id outside the
 * grammar, `fills` on a node holding no answer, the journey's own id, a key the form uses). An
 * entry a rule drops is said for why it is dropped alone. Beside the rules: an alias or a
 * worked-out value of another shape or with choices its field lacks, a worked-out value reading
 * what is not its page's own or none of its page's own fields, sources that may all hide a
 * required field, a visibility that
 * would hide a form field, a field hidden for good, an own field kept in the browser only, a
 * form field placed twice on one page, an own rule reading nothing, a page that may draw
 * nothing though the path keeps it, a path turning on a value worked out in the browser, and a
 * key of the form's own data under `@`. Each says what the runtime and the kernel do, and
 * `journey-diagnostics-own-nodes.test.ts` holds each to it.
 *
 * **Formulas, the clock and run scopes.** A rule or a condition is written as a formula string
 * or as the object form with a `run` scope (`RuleSource`); every read goes
 * through `ruleOf` (`journey-diagnostic-reading.ts`), so a formula is diagnosed as its tree is and one that does not parse
 * reads as no rule, which is how every runtime reads it. A rule reading `today()` or `age()` is
 * judged by whichever clock the side that runs it has (`rule.reads-clock`,
 * `condition.reads-clock`). A rule the server alone runs (`run: "server"` or `"server-secret"`)
 * that reads `host.` can never run, and one reading the clock runs only when the host gives the
 * server a day (`rule.server-cannot-run`); a browser-only required rule is not enforced by the
 * server (`rule.browser-only-required`); a secret rule reading a field a browser-only rule may
 * hide reads what the browser kept or dropped (`rule.secret-reads-browser-hidden`).
 *
 * **Where the checks live.** {@link diagnoseJourney} runs them in the order their findings are
 * reported; each lives beside this file: the journey read once (`journey-diagnostic-context.ts`)
 * and the nodes its pages own (`journey-own-nodes.ts`); pages and routes
 * (`journey-page-checks.ts`), their conditions (`journey-condition-checks.ts`), the nodes of a
 * page's own (`journey-own-entry-checks.ts`, `journey-own-field-checks.ts`) and the walks
 * (`journey-walks.ts`); fields on no page (`journey-unassigned-checks.ts`), calculations
 * (`journey-calc-checks.ts`), and the form's own rules and keys (`journey-form-checks.ts`).
 */

/**
 * Everything wrong with one journey over the form under `root`. See the module comment; the
 * codes are listed with `JourneyDiagnosticCode` (`journey-diagnostic-types.ts`).
 */
export function diagnoseJourney(
  root: ComponentNode,
  journey: Journey,
  options: JourneyDiagnosticOptions = {}
): JourneyDiagnostic[] {
  const out: JourneyDiagnostic[] = [];
  const diagnosis = startDiagnosis(root, journey, options, out);
  const ownNodes = readOwnNodes(diagnosis);
  // The walk the path engine can take.
  const graph = journeyWalkGraph(journey);

  checkPages(diagnosis, ownNodes);
  checkPaths(diagnosis, graph);
  const reportedLeftOut = checkUnassigned(diagnosis);
  checkCalculationInputs(diagnosis, reportedLeftOut);
  checkCalculationBranches(diagnosis, graph);
  checkServerRules(diagnosis, reportedLeftOut);
  browserOnlyVisibility(diagnosis.index, (code, message, componentId) =>
    diagnosis.report("warning", code, message, { componentId })
  );
  checkPresentationReads(diagnosis, ownNodes);
  checkReservedPrefix(diagnosis);
  return out;
}

/**
 * Everything wrong with a definition's journeys: each one's {@link diagnoseJourney}, plus
 * journeys sharing an id. Journeys that fail the shape check (`validateJourneyShape`) are not
 * read at all, as the runtime does not read them. A finding about the form alone that every
 * journey would repeat (`data-key.reserved-prefix`) is said once, with the first journey's.
 */
export function diagnoseJourneys(
  definition: { root: ComponentNode; journey?: unknown },
  options: JourneyDiagnosticOptions = {}
): JourneyDiagnostic[] {
  const out: JourneyDiagnostic[] = [];
  const seen = new Set<string>();
  const formSaid = new Set<string>();
  const journeys = readJourneys(definition);
  if (journeys.length === 0) {
    return diagnoseFormRules(definition.root);
  }
  for (const journey of journeys) {
    if (seen.has(journey.id)) {
      out.push({
        severity: "error",
        code: "journey.duplicate-id",
        journeyId: journey.id,
        message: `Two journeys have the id "${journey.id}"; only the first can be opened.`
      });
    }
    seen.add(journey.id);
    for (const diagnostic of diagnoseJourney(definition.root, journey, options)) {
      if (diagnostic.code === "data-key.reserved-prefix") {
        if (formSaid.has(diagnostic.componentId as string)) {
          continue;
        }
        formSaid.add(diagnostic.componentId as string);
      }
      out.push(diagnostic);
    }
  }
  return out;
}
