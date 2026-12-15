import { isScopedExpressionPath as isScopedPath } from "../expressions/condition-shape.js";
import type { ComponentNode } from "../schema/types.js";
import { kernelReadFlag } from "../state/semantic-state.js";
import { extractDependencies } from "../rules/dependencies/dependency-extractor.js";
import { isRecord } from "../util/values.js";
import { journeyLeadingSegment, journeyOwn } from "./journey-shared.js";
import type { DiagnosticPlace } from "./journey-diagnostic-types.js";
import type { JourneyDiagnosis } from "./journey-diagnostic-context.js";
import { chainAlwaysHidden, chainMayBeHidden, quotedList, ruleOf } from "./journey-diagnostic-reading.js";
import { defaultAnswer, requiresOwnAnswer, whenRule } from "./journey-requirements.js";
import {
  SHAPE_WORDS,
  expressionShape,
  jsonShape,
  namesDataSource,
  optionValuesOf,
  shapeFits,
  shapeOfType
} from "./journey-value-shapes.js";
import { OWN_RULES, ownRulesRead, type OwnNode, type OwnNodes } from "./journey-own-nodes.js";

/** The checks of one node of a page's own, in use, that {@link ownFieldChecks} makes. */
export interface OwnFieldChecks {
  /** `rule.unknown-field` for each read of the node's rules that names nothing it can read. */
  checkOwnRules: (node: OwnNode, named: string, place: DiagnosticPlace) => void;
  /** `own.hides-form-field`: the node shows a form field, so its own visibility is never read. */
  checkHidesFormField: (
    node: OwnNode,
    named: string,
    place: DiagnosticPlace,
    shows: string,
    componentId: string | undefined
  ) => void;
  /** An alias in use. */
  checkAlias: (node: OwnNode, named: string, place: DiagnosticPlace) => void;
  /** A worked-out value in use. */
  checkWorkedOut: (node: OwnNode, named: string, place: DiagnosticPlace) => void;
}

/**
 * What is wrong with a node of a page's own that the page draws: what its rules read, a
 * visibility that would hide a form field, and — for an alias or a worked-out value — the form
 * field it fills or sets: its shape and choices, whether it can show, and what a worked-out
 * value reads.
 */
export function ownFieldChecks(diagnosis: JourneyDiagnosis, ownNodes: OwnNodes): OwnFieldChecks {
  const { report, index, journey, componentOfPath } = diagnosis;
  const { aliasOf, workedOutOf, ownIds, ownNodeById, sourcesOf } = ownNodes;

  /** How an own node hides itself: by a visibility rule, by its configuration, or not at all. */
  const ownHides = (node: OwnNode): "rule" | "hidden" | undefined => {
    const rules = node.held.rules;
    if (isRecord(rules) && ruleOf(rules.visibleWhen) !== undefined) {
      return "rule";
    }
    return kernelReadFlag(node.held.configuration, "hidden") ? "hidden" : undefined;
  };

  /**
   * What an own node's rule reads that it can never read, as the browser evaluates it:
   * over the form's answers by component id and the journey's own fields by id (`fold.idValues`
   * plus the own answers) — a field or an alias in use on any page. `undefined` for a path it
   * can read; scoped paths (`host.` and the like) are not this check's.
   */
  const ownReadProblem = (path: string): { what: string; instead?: string } | undefined => {
    const leading = journeyLeadingSegment(path);
    if (path.startsWith("@")) {
      const own = leading === `@${journey.id}` ? journeyLeadingSegment(path.slice(leading.length + 1)) : "";
      const known = ownNodeById.get(own);
      return {
        what: `${path}, where the browser keeps an answer: the rules of the journey's own nodes read its fields by id`,
        ...(known !== undefined && (known.node.kind === "field" || known.node.kind === "alias") ? { instead: own } : {})
      };
    }
    if (componentOfPath(path) !== undefined) {
      return undefined;
    }
    const id = ownNodeById.has(path) ? path : leading;
    const known = ownNodeById.get(id);
    if (known !== undefined) {
      switch (known.node.kind) {
        case "field":
        case "alias":
          return undefined;
        case "worked-out":
          return {
            what: `${path}, a worked-out value, which holds no answer of its own`,
            instead: `${journeyOwn(workedOutOf, id) as string}, the form field it works out,`
          };
        case "ignored":
          return { what: `${path}, a worked-out value the page does not show` };
        default:
          return { what: `${path}, which holds no answer (a ${String(known.node.held.type)})` };
      }
    }
    return ownIds.has(id)
      ? { what: `${path}, a node of journey "${journey.id}"'s own that the page does not show` }
      : { what: `${path}, which is neither a component of the form nor a field of journey "${journey.id}"'s own` };
  };

  /** `rule.unknown-field` for each read of an own node's rules that names nothing it can read. */
  const checkOwnRules = (node: OwnNode, named: string, place: DiagnosticPlace): void => {
    const keys = ownRulesRead(node);
    const rules = node.held.rules;
    if (!isRecord(rules)) {
      return;
    }
    for (const [key, name] of OWN_RULES) {
      const rule = ruleOf(rules[key]);
      if (keys.indexOf(key) < 0 || rule === undefined) {
        continue;
      }
      const said = new Set<string>();
      for (const path of extractDependencies(rule)) {
        const problem = isScopedPath(path) || said.has(path) ? undefined : ownReadProblem(path);
        if (problem === undefined) {
          continue;
        }
        said.add(path);
        report(
          "warning",
          "rule.unknown-field",
          `The ${name} of ${named} on page "${place.pageId as string}" reads ${problem.what}, so it always reads as unanswered${
            problem.instead !== undefined ? ` — read ${problem.instead} instead` : ""
          }.`,
          place
        );
      }
    }
  };

  /** `own.hides-form-field`: an own node showing a form field, whose own visibility is never read. */
  const checkHidesFormField = (
    node: OwnNode,
    named: string,
    place: DiagnosticPlace,
    shows: string,
    componentId: string | undefined
  ): void => {
    const hides = ownHides(node);
    if (hides === undefined) {
      return;
    }
    report(
      "error",
      "own.hides-form-field",
      `${named} on page "${place.pageId as string}" ${hides === "rule" ? "has a visibility rule" : "is set to be hidden"}, but it ${shows}: hiding it would hide a field the server still asks for, so ${
        hides === "rule" ? "the rule is never read" : "the setting is ignored"
      } and it shows whenever its page does. Put the condition on the form field instead.`,
      { ...place, ...(componentId !== undefined ? { componentId } : {}) }
    );
  };

  /** `map.target-hidden`: an alias or a worked-out value of a form field no rule can show. */
  const checkTargetHidden = (named: string, place: DiagnosticPlace, target: string, alias: boolean): void => {
    if (!chainAlwaysHidden(index, target)) {
      return;
    }
    report(
      "warning",
      "map.target-hidden",
      alias
        ? `${named} on page "${place.pageId as string}" fills ${target}, which is hidden on the form with no rule to show it, so it never shows: an alias shows only while the form field it fills does.`
        : `${named} on page "${place.pageId as string}" works out ${target}, which is hidden on the form with no rule to show it, so the page never shows the value: a worked-out value shows only while the form field it sets does.`,
      { ...place, componentId: target }
    );
  };

  /** Whether an own value field may be hidden: an alias with its form field, a field by its own visibility or that of a layout around it whose visibility is read. */
  const sourceMayHide = (id: string): boolean => {
    const known = ownNodeById.get(id);
    if (known === undefined) {
      return false;
    }
    if (known.node.kind === "alias") {
      return chainMayBeHidden(index, journeyOwn(aliasOf, id) as string);
    }
    for (let around: OwnNode | undefined = known.node; around !== undefined; around = around.parent) {
      if (!around.mapped && ownHides(around) !== undefined) {
        return true;
      }
    }
    return false;
  };

  /**
   * Whether an own value field is sure to be answered once its page is passed: it can never be
   * hidden, and it is required for good — by its own tick, or, for an alias, by its form field's
   * Required. What sets a worked-out value off whatever else is answered.
   */
  const sourceAnswered = (id: string): boolean => {
    const known = ownNodeById.get(id);
    if (known === undefined || sourceMayHide(id)) {
      return false;
    }
    return known.node.kind === "alias"
      ? requiresOwnAnswer(index.nodeById.get(journeyOwn(aliasOf, id) as string) as ComponentNode) === "static"
      : kernelReadFlag(known.node.held.configuration, "required");
  };
  /** An alias in use: what it fills, its shape and options against the form field's, and its own visibility. */
  const checkAlias = (node: OwnNode, named: string, place: DiagnosticPlace): void => {
    const id = node.id as string;
    const target = journeyOwn(aliasOf, id) as string;
    const targetNode = index.nodeById.get(target) as ComponentNode;
    checkHidesFormField(node, named, place, `fills ${target}, a form field`, target);
    checkTargetHidden(named, place, target, true);
    const from = shapeOfType(node.held.type);
    const to = shapeOfType(targetNode.type);
    if (from !== undefined && to !== undefined && !shapeFits(from, to)) {
      report(
        "error",
        "map.shape-mismatch",
        `${named} on page "${place.pageId as string}" asks for ${SHAPE_WORDS[from]} but fills ${target}, which holds ${SHAPE_WORDS[to]}: the answer is stored as given, so ${target} gets an answer of another kind${
          to === "number" || to === "date" ? `, which the form refuses unless it is ${SHAPE_WORDS[to]}` : ""
        }. Make ${id} the same kind of field as ${target}.`,
        { ...place, componentId: target }
      );
    } else if ((from === "choice" || from === "list") && from === to && !namesDataSource(targetNode.configuration)) {
      const has = optionValuesOf(targetNode.configuration);
      const extra = optionValuesOf(node.settings).filter((value) => has.indexOf(value) < 0);
      if (extra.length > 0) {
        report(
          "error",
          "map.options-not-subset",
          `${named} on page "${place.pageId as string}" offers ${extra.length === 1 ? "the choice" : "the choices"} ${quotedList(extra)}, which ${target} does not have: a browser without the sandbox would send such an answer, but the server refuses it as option.notAllowed, and ${target}'s own list cannot show it on the form, in a review or in a PDF. Keep the journey's list a subset of ${target}'s options.`,
          { ...place, componentId: target }
        );
      }
    }
    // Its own visibility, enabled and read-only state are the form field's; only its Required-when rule is its own.
    checkOwnRules(node, named, place);
  };

  /** A worked-out value in use: what it reads, whether its sources can all hide, its shape, and its own visibility. */
  const checkWorkedOut = (node: OwnNode, named: string, place: DiagnosticPlace): void => {
    const id = node.id as string;
    const pageId = place.pageId as string;
    const target = journeyOwn(workedOutOf, id) as string;
    const targetNode = index.nodeById.get(target) as ComponentNode;
    const at: DiagnosticPlace = { ...place, componentId: target };
    checkHidesFormField(node, named, place, `shows ${target}, the form field it works out`, target);
    checkTargetHidden(named, place, target, false);
    const value = ruleOf(node.settings.value);
    if (value === undefined) {
      return;
    }
    // What the browser reads it over: the own fields and aliases of its page, by id (the
    // presentation index's `sourceIds`). Anything else reads as unanswered.
    const sources = sourcesOf.get(pageId) ?? [];
    const read: string[] = [];
    const said = new Set<string>();
    for (const path of extractDependencies(value)) {
      if (isScopedPath(path) || said.has(path)) {
        continue;
      }
      said.add(path);
      if (sources.indexOf(path) >= 0) {
        read.push(path);
        continue;
      }
      const formField = path.startsWith("@") ? undefined : componentOfPath(path);
      if (formField !== undefined) {
        const filledHere = sources.find((source) => journeyOwn(aliasOf, source) === formField);
        report(
          "error",
          "map.reads-other-page",
          `${named} on page "${pageId}" works out ${target} from ${path}, a form field: a worked-out value reads only the journey's own fields on its page, so ${path} always reads as unanswered there${
            filledHere !== undefined ? ` — read ${filledHere}, which fills it on this page, instead` : ""
          }.`,
          at
        );
        continue;
      }
      const known = path.startsWith("@")
        ? undefined
        : (ownNodeById.get(path) ?? ownNodeById.get(journeyLeadingSegment(path)));
      if (
        known !== undefined &&
        (known.node.kind === "field" || known.node.kind === "alias") &&
        known.entry.pageId !== pageId
      ) {
        report(
          "error",
          "map.reads-other-page",
          `${named} on page "${pageId}" works out ${target} from ${path}, a field of page "${known.entry.pageId}": a worked-out value reads only the journey's own fields on its page, so ${path} always reads as unanswered there.`,
          at
        );
        continue;
      }
      const problem = ownReadProblem(path);
      if (problem !== undefined) {
        report(
          "warning",
          "rule.unknown-field",
          `${named} on page "${pageId}" works out ${target} from ${problem.what}, so it always reads as unanswered there${
            problem.instead !== undefined ? ` — read ${problem.instead} instead` : ""
          }.`,
          at
        );
      }
    }
    // How the form requires the field worked out, a literal default answering it outright.
    const need = defaultAnswer(targetNode) === "literal" ? undefined : requiresOwnAnswer(targetNode);
    // A required form field worked out only from fields that may all be hidden: while they are,
    // nothing works it out, and the page shows it read-only, so it cannot be passed. An error
    // when the form requires it outright; a warning under a Required-when rule, which may hold
    // only while they show (as when it reads what hides them).
    if (read.length > 0 && need !== undefined && read.every(sourceMayHide)) {
      report(
        need === "static" ? "error" : "warning",
        "map.sources-conditional",
        `${target} is required by the form${whenRule(targetNode)}, and ${named} on page "${pageId}" works it out from ${quotedList(read)}, ${
          read.length === 1 ? "which may be hidden" : "each of which may be hidden"
        }: ${need === "static" ? "while" : "whenever"} ${read.length === 1 ? "it is" : "they all are"}${
          need === "static" ? "" : " while that rule holds"
        }, nothing works ${target} out and the page shows it read-only, so the page cannot be passed${
          need === "static"
            ? ""
            : ` — which never happens if ${read.length === 1 ? "it is" : "they are"} hidden only while the rule does not hold`
        }. Let one of them always show, or ask ${target} on the page.`,
        at
      );
    }
    // Worked out only once one of its page's own value fields is answered — any of them, read
    // or not (the presentation index's `sourceIds`). One that reads none of them (nothing, or
    // host. and literals alone) is never worked out on a page with none, and not until an
    // unrelated one is answered on a page with some, unless one of those is sure to be.
    if (said.size === 0 && !sources.some(sourceAnswered)) {
      const until = sources.length === 0 ? "" : "until then ";
      let required = "";
      if (need === "static") {
        required = `, and the form requires it, so ${until}no submission through the journey can pass`;
      } else if (need === "rule") {
        required = `, and the form requires it when its rule holds, so while that rule holds ${until}no submission through the journey can pass`;
      }
      report(
        need === "static" ? "error" : "warning",
        "map.reads-no-source",
        `${named} on page "${pageId}" works out ${target} without reading any field of its page's own, and a worked-out value is worked out only once one of those is answered: ${
          sources.length === 0
            ? `this page has none, so ${target} is never worked out`
            : `here ${quotedList(sources)}, which it does not read and which may be left unanswered, so ${target} is not worked out until one of them is`
        }${required}. Work it out from a field the page asks, or ask ${target} on the page.`,
        at
      );
    }
    const to = shapeOfType(targetNode.type);
    // A copy of one source: held to the source's own shape, as an alias is to its field's (a
    // date or a choice is text to JSON, which a text field takes and a date field does not).
    const copied = value.kind === "path" && sources.indexOf(value.path) >= 0 ? ownNodeById.get(value.path) : undefined;
    const from = copied !== undefined ? shapeOfType(copied.node.held.type) : undefined;
    if (copied !== undefined) {
      if (from !== undefined && to !== undefined && !shapeFits(from, to)) {
        report(
          "error",
          "map.shape-mismatch",
          `${named} on page "${pageId}" copies ${copied.node.id as string}, which asks for ${SHAPE_WORDS[from]}, into ${target}, which holds ${SHAPE_WORDS[to]}: the value is kept as worked out, so ${target} gets an answer of another kind${
            to === "number" || to === "date" ? `, which the form refuses unless it is ${SHAPE_WORDS[to]}` : ""
          }. Make ${copied.node.id as string} the same kind of field as ${target}.`,
          at
        );
      }
      return;
    }
    const shape = expressionShape(value, (source) => {
      const known = ownNodeById.get(source);
      return known !== undefined && sources.indexOf(source) >= 0 ? shapeOfType(known.node.held.type) : undefined;
    });
    if (shape !== undefined && to !== undefined && jsonShape(to) !== shape) {
      const words: Record<string, string> = {
        text: "text",
        list: "a list",
        number: "a number",
        boolean: "true or false"
      };
      report(
        "error",
        "map.shape-mismatch",
        `${named} on page "${pageId}" works out ${words[shape]} for ${target}, which holds ${SHAPE_WORDS[to]}: the value is kept as worked out, so ${target} gets an answer of another kind. Work out ${SHAPE_WORDS[to]} instead.`,
        at
      );
    }
  };
  return { checkOwnRules, checkHidesFormField, checkAlias, checkWorkedOut };
}
