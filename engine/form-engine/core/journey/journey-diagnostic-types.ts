import type { ComponentNode } from "../schema/types.js";

/**
 * The shape of a journey finding: its code, where it is, and what else the builder reads off it.
 * What each code means is said in `journey-diagnostics.ts`, which re-exports these.
 */

export type JourneyDiagnosticCode =
  // Errors
  | "journey.duplicate-id"
  | "journey.no-end"
  | "page.duplicate-id"
  | "page.id-is-component-id"
  | "page.unknown-component"
  | "page.root-component"
  // Check answers (`kind: "review"`): one per journey, the last page before the end, asking no
  // form field of its own
  | "page.review-repeated"
  | "page.review-not-last"
  | "page.review-form-field"
  | "page.review-bypassed"
  | "route.unknown-target"
  | "route.backward"
  | "condition.scope"
  | "condition.invalid"
  // A condition, or a rule of the form, reading a field the journey's pages own
  | "condition.reads-presentation-field"
  | "rule.reads-presentation-field"
  // A required field hidden on the form for good, which no page can ask
  | "component.hidden-required"
  // A required calculation empty for want of an input the journey never asks; a
  // warning when the input's default answers
  | "calc.input-left-out"
  // A node of the journey's own that a usability rule has ignored, on both sides, where no
  // code below says why
  | "presentation.entry-unusable"
  // The nodes of the journey's own: ids, types and data bindings a page
  // cannot hold as its own; what an alias fills and a worked-out value sets; a visibility rule
  // that would hide a form field; a key of the form's own data under `@`
  | "field.id-clash"
  | "field.unsupported-type"
  | "field.data-binding"
  | "map.unknown-target"
  | "map.target-unusable"
  | "map.target-conflict"
  | "map.shape-mismatch"
  | "map.options-not-subset"
  | "map.reads-other-page"
  | "map.sources-conditional"
  // A worked-out value reading none of its page's own fields, so worked out only once an
  // unrelated one is answered, if ever: an error for a field the form requires
  // outright, else a warning
  | "map.reads-no-source"
  | "own.hides-form-field"
  // Warnings (`component.unassigned` is an error for a required field)
  // A form collection path or data path under `@`, where presentations keep their answers
  | "data-key.reserved-prefix"
  | "component.unassigned"
  | "presentation.fields-left-out"
  | "component.multiple-pages"
  // A form field a page shows twice: listed, referenced or filled more than once on it
  | "component.placed-twice"
  // An own field of the journey that fills no form field and feeds no worked-out value
  | "field.goes-nowhere"
  | "map.target-hidden"
  // A route's condition reading a value worked out in the browser
  | "condition.reads-client-derived"
  // A rule of a node of the journey's own reading what it can never read
  | "rule.unknown-field"
  | "page.unreachable"
  // Not reported when the journey hides its page headings: no heading shows the id
  | "page.no-title"
  | "page.entry-field"
  | "page.validation-server-deferred"
  | "page.validation-on-exit"
  | "route.shadowed"
  | "condition.unknown-field"
  | "condition.reads-later-page"
  // A route's condition that is a form field alone whose answer is never true or false
  | "condition.not-boolean"
  | "calc.reads-branch"
  | "rule.reads-host"
  // A rule, or a condition, reading today() or age(): the server judges it by its own clock
  | "rule.reads-clock"
  | "condition.reads-clock"
  // A server-only or secret rule reading host. (an error: it never runs) or the clock (a
  // warning: it runs only when the host gives the server a day)
  | "rule.server-cannot-run"
  // A browser-only required rule, which the server does not enforce
  | "rule.browser-only-required"
  // A required field whose own or inherited visibility is browser-only: the server demands what the browser hid
  | "rule.browser-only-visibility"
  // A secret rule reading a field a browser-only rule may hide, which the server never runs
  | "rule.secret-reads-browser-hidden";

export interface JourneyDiagnostic {
  severity: "error" | "warning";
  code: JourneyDiagnosticCode;
  journeyId: string;
  pageId?: string;
  /**
   * The page's position in the journey's `pages`, 0-based: what tells two pages sharing an id
   * apart (a finding is about the page at this position, not the first with its id).
   */
  pageIndex?: number;
  /** The route's position in its page's `routes`, 0-based. */
  routeIndex?: number;
  componentId?: string;
  /**
   * On `component.unassigned`: the form requires the field — Required, or a
   * Required-when rule — so a submission through the journey can never pass while it is asked
   * on no page (the server holds every answer to the form's rules, asked or not). An error.
   * False for a required field answered by a non-empty literal `rules.defaultValue`, which the
   * form's rule is met by without asking, and for one held to its Required only as the host
   * decides (`hostBound`): neither side holds such a field to that rule while it is on no page,
   * since the server cannot replay the host, so it is a warning that says so rather than a
   * blocking error. True too on `component.hidden-required` (the field is on a page, or beside
   * a field a page can ask, and still blocks) and on a `calc.input-left-out` error, where the
   * component is the input on no page — what "Ask it here" adds — and the form requires the
   * calculation worked out from it.
   */
  required?: boolean;
  /**
   * With `required`: the field whose Required makes it so — the component itself, or, for a
   * container reported whole with what it holds, the first field in it that the form holds to
   * its Required (one a page can ask, when there is one); on `calc.input-left-out`, the
   * calculated field. What "Make it optional on the form" opens.
   */
  requiredField?: string;
  /**
   * With `required`: the field whose Required it is is hidden on the form with no rule to show
   * it (and opts in to being required and validated while hidden), so no page can ask it:
   * putting it, or the container it sits in, on a page changes nothing — the host or a default
   * fills it, or the form makes it optional. The tray offers no "Ask it here" for it.
   */
  hidden?: boolean;
  /**
   * On `component.unassigned`: the field — or, for a container reported whole, a required
   * field in it — is on no page and its visibility (its own rule's or an ancestor's, the fold's
   * `kernelFoldVisibilityReadsHost`) or its own Required-when rule (`kernelFoldRequiredReadsHost`)
   * reads `host.`, which the server cannot replay: neither side holds it to that rule through
   * this journey. What the tray qualifies its "the server still holds their answers" by.
   */
  hostBound?: boolean;
  /**
   * On `presentation.entry-unusable`: the id of the entry of the page the finding is
   * about — the node written on the page, which may hold the one that breaks the rule. Absent
   * when the entry has no usable id to go by.
   */
  entryId?: string;
  /**
   * On a finding about a node of the journey's own: that node's id, as written on the
   * page — what the designer draws the finding on. For a reference inside an own layout (which
   * has no id of its own), the id of the own node holding it, with `componentId` the form
   * component it names. Absent on a finding about the journey, a page, a route or a form
   * component, and when neither the node nor anything around it has a usable id.
   */
  ownNodeId?: string;
  /**
   * With `ownNodeId`, when nodes of the journey's own on the finding's page share that id (rule
   * A drops every one after the first): how many of them come before the node the finding is
   * about, in document order — absent for the first. What a designer drawing each of those
   * nodes tells their findings apart by.
   */
  ownNodeRepeat?: number;
  /**
   * On a finding about a node a usability rule ignores, by the rule's letter. A, B,
   * C, H or I drops the whole entry (an id that is not the node's own, a type or a data binding
   * a presentation cannot hold, a journey id a component could not have, an answer that would
   * live under a key the form uses); D skips a reference naming no form component; E and F
   * leave an alias filling nothing, and E or G a worked-out value ignored. Carried by
   * `presentation.entry-unusable` and by the codes that now say why: `field.id-clash` (A),
   * `field.unsupported-type` (B), `field.data-binding` (C), `page.unknown-component` and
   * `page.root-component` of a reference in an own layout (D), `map.unknown-target` and
   * `map.target-unusable` (E), `map.target-conflict` (G).
   */
  rule?: JourneyUsabilityRule;
  message: string;
}

/** The usability rules a presentation's own node can break, by letter. */
export type JourneyUsabilityRule = "A" | "B" | "C" | "D" | "E" | "F" | "G" | "H" | "I";

/** Where a finding is, and what else it carries beside its severity, code and message. */
export type DiagnosticPlace = Partial<
  Pick<
    JourneyDiagnostic,
    | "pageId"
    | "pageIndex"
    | "routeIndex"
    | "componentId"
    | "required"
    | "requiredField"
    | "hidden"
    | "hostBound"
    | "entryId"
    | "ownNodeId"
    | "ownNodeRepeat"
    | "rule"
  >
>;

/** What {@link diagnoseJourney} is told beside the journey. */
export interface JourneyDiagnosticOptions {
  /**
   * Which components hold no answer beyond the engine's own valueless types (a plugin's link,
   * say): the builder's `isValueless`. A node of the journey's own of such a type is never said
   * to go nowhere (`field.goes-nowhere`). What the runtime and the kernel place is unchanged.
   */
  isValueless?: ((node: ComponentNode) => boolean) | undefined;
}
