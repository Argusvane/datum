import { journeyPageValidation, type JourneyPage } from "../schema/journey.js";
import { isRecord } from "../util/values.js";
import { journeyOwn } from "./journey-shared.js";
import type { DiagnosticPlace } from "./journey-diagnostic-types.js";
import type { JourneyDiagnosis } from "./journey-diagnostic-context.js";
import { hasText, labelOf } from "./journey-diagnostic-reading.js";
import type { OwnNodes } from "./journey-own-nodes.js";
import { ownEntryChecks } from "./journey-own-entry-checks.js";
import { conditionChecker } from "./journey-condition-checks.js";
import { exploreJourneyWalks, type JourneyWalkGraph } from "./journey-walks.js";

/**
 * Pages, their components, conditions and routes, in page order: ids, what each page lists (the
 * entries of its own judged where they stand, {@link ownEntryChecks}), its validation settings,
 * its heading, and its routes and their conditions.
 */
export function checkPages(diagnosis: JourneyDiagnosis, ownNodes: OwnNodes): void {
  const { report, index, root, journey, pages, pageIndex, ownership } = diagnosis;
  const { ownEntryAt, ownEntries, workedOutOf } = ownNodes;
  const { checkEntryField, reportOwnEntry, checkPlacedTwice } = ownEntryChecks(diagnosis, ownNodes);
  const checkCondition = conditionChecker(diagnosis, ownNodes);
  const seenPageIds = new Set<string>();
  pages.forEach((page, at) => {
    const pageId = page.id;
    if (seenPageIds.has(pageId)) {
      report(
        "error",
        "page.duplicate-id",
        `Two pages of journey "${journey.id}" have the id "${pageId}"; routes reach only the first.`,
        { pageId, pageIndex: at }
      );
    }
    seenPageIds.add(pageId);
    if (index.nodeById.has(pageId)) {
      report(
        "error",
        "page.id-is-component-id",
        `Page "${pageId}" has the id of a component of the form; give the page an id of its own.`,
        { pageId, pageIndex: at }
      );
    }

    // What the page lists, in its order: form components by id — or, at the top of the page, by
    // a reference, which reads as the id does — and the entries of the page's own,
    // each node of which is judged where it stands (`reportOwnEntry`).
    (page.components ?? []).forEach((listed: unknown, entryAt) => {
      const entry = ownEntryAt.get(`${at}:${entryAt}`);
      if (entry !== undefined) {
        reportOwnEntry(entry);
        return;
      }
      let named: unknown = listed;
      if (isRecord(listed)) {
        named = isRecord(listed.configuration) ? listed.configuration.componentId : undefined;
      }
      if (typeof named !== "string") {
        // Neither an id nor a node: nothing the shape check lets through, and nothing to judge.
        return;
      }
      const componentId = named;
      if (page.kind === "review") {
        // A review page lists the path's answers and asks none: the ownership places nothing of
        // the form on it, on both sides.
        report(
          "error",
          "page.review-form-field",
          `Page "${pageId}" is a Check answers page and lists ${componentId}; a Check answers page lists the answers given on the way and asks none, so it is not drawn there. Ask it on an earlier page.`,
          { pageId, pageIndex: at, componentId }
        );
        return;
      }
      if (componentId === root.id) {
        report(
          "error",
          "page.root-component",
          `Page "${pageId}" lists the form itself (${root.id}); list the components it should show instead.`,
          { pageId, pageIndex: at, componentId }
        );
        return;
      }
      if (!index.nodeById.has(componentId)) {
        report(
          "error",
          "page.unknown-component",
          `Page "${pageId}" lists ${componentId}, which is not a component of the form.`,
          { pageId, pageIndex: at, componentId }
        );
        return;
      }
      checkEntryField(pageId, at, componentId);
    });
    if (page.kind !== "review") {
      checkPlacedTwice(page, at);
    }

    const members = ownership.membersOf[pageId] ?? [];
    // A member's label, for the heading a page without a title borrows, as the runtime draws the
    // page: a form component's, or — for an entry of the page's own — its own label;
    // a worked-out value with no label at all is drawn as a copy of its form field, under that
    // field's label. An alias is drawn as written, so one with no label borrows nothing.
    const memberLabel = (memberId: string): unknown => {
      const own = ownEntries.get(memberId);
      if (own === undefined || index.nodeById.has(memberId)) {
        return labelOf(index.nodeById.get(memberId));
      }
      const label = labelOf(own);
      const worked = journeyOwn(workedOutOf, memberId);
      return label === undefined && worked !== undefined ? labelOf(index.nodeById.get(worked)) : label;
    };
    const isExit = page.kind === "exit";
    const isReview = page.kind === "review";
    if (isExit) {
      if (page.validation !== undefined) {
        report(
          "warning",
          "page.validation-on-exit",
          `Page "${pageId}" is an exit page and has validation settings; an exit page has no Continue and sends nothing, so they are never used.`,
          { pageId, pageIndex: at }
        );
      }
    } else {
      const validation = journeyPageValidation(journey, page);
      if (validation.continue === "defer" && validation.server) {
        report(
          "warning",
          "page.validation-server-deferred",
          `Page "${pageId}" is not checked on Continue (the default is to move on and check at the end) yet asks the host's server to check it; a step is checked against the server on Continue only when its validation.continue is "page", so server is ignored there.`,
          { pageId, pageIndex: at }
        );
      }
    }
    if (journey.heading !== "hidden" && !hasText(page.title)) {
      const first = members[0];
      if (first === undefined) {
        report(
          "warning",
          "page.no-title",
          `Page "${pageId}" has no title and no component to borrow one from, so it is shown without a heading. Give the page a title.`,
          { pageId, pageIndex: at }
        );
      } else if (!hasText(memberLabel(first))) {
        report(
          "warning",
          "page.no-title",
          `Page "${pageId}" has no title, and its first component, ${first}, has no label to borrow, so it is shown without a heading. Give the page a title.`,
          { pageId, pageIndex: at }
        );
      }
    }

    let shadowedBy: number | undefined;
    (page.routes ?? []).forEach((route, routeIndex) => {
      const where = `Route ${routeIndex + 1} of page "${pageId}"`;
      const place: DiagnosticPlace = { pageId, pageIndex: at, routeIndex };
      if (isReview && route.to !== "$end") {
        // The walk ends at a review page: a route on it to anywhere but the end is never taken.
        report(
          "error",
          "page.review-not-last",
          `${where} goes on to "${route.to}", but "${pageId}" is a Check answers page, which is the last page before the end: its routes are never taken, and the journey submits from it. Move the route to an earlier page.`,
          place
        );
      }
      if (shadowedBy !== undefined) {
        report(
          "warning",
          "route.shadowed",
          `${where} can never be taken: route ${shadowedBy + 1} before it always matches.`,
          place
        );
      }
      const target = route.to === "$end" ? pages.length : pageIndex.get(route.to);
      if (target === undefined) {
        report(
          "error",
          "route.unknown-target",
          `${where} goes to "${route.to}", which is not a page of the journey, so it is ignored.`,
          place
        );
      } else if (target <= at) {
        const back = target === at ? "to the page itself" : `back to page "${route.to}"`;
        report("error", "route.backward", `${where} goes ${back}; routes only go forward, so it is ignored.`, place);
      } else if (route.when === undefined && shadowedBy === undefined) {
        shadowedBy = routeIndex;
      }
      if (route.when !== undefined) {
        checkCondition(route.when, where, at, place);
      }
    });
  });
}

/**
 * Where the walks through the journey go: the Check answers page's place (one per journey, the
 * last before the end), whether a path can end with a submit, which pages a path reaches, and a
 * path to the end that passes the Check answers page by.
 */
export function checkPaths(diagnosis: JourneyDiagnosis, graph: JourneyWalkGraph): void {
  const { report, journey, pages, pageIndex } = diagnosis;
  // Check answers: one per journey, the last page before the end. The walk ends at a review
  // page whatever follows it, so a page listed after it — bar an ending (an exit page) — is one
  // its author meant the person to reach after checking their answers, or one a path reaches
  // only by passing the check by.
  let firstReview: number | undefined;
  pages.forEach((page, at) => {
    if (page.kind !== "review") {
      return;
    }
    if (firstReview !== undefined) {
      report(
        "error",
        "page.review-repeated",
        `Page "${page.id}" is a second Check answers page; a journey has one, its last page before the end (page "${(pages[firstReview] as JourneyPage).id}" is the first). Make this one a questions page or remove it.`,
        { pageId: page.id, pageIndex: at }
      );
      return;
    }
    firstReview = at;
    for (let after = at + 1; after < pages.length; after += 1) {
      if (graph.exit[after] !== true) {
        report(
          "error",
          "page.review-not-last",
          `Page "${page.id}" is a Check answers page but page "${(pages[after] as JourneyPage).id}" comes after it; a Check answers page is the last page before the end, so the journey submits from it and "${(pages[after] as JourneyPage).id}" is never reached through it. Move the Check answers page to the end (only ending pages may follow it).`,
          { pageId: page.id, pageIndex: at }
        );
        break;
      }
    }
  });

  // The walk: can a path end with a submit, and which pages can a path reach?
  const everyWalk = exploreJourneyWalks(graph);
  if (pages.length === 0) {
    report("error", "journey.no-end", `Journey "${journey.id}" has no pages, so there is nothing to submit from.`);
  } else if (!everyWalk.ends) {
    report(
      "error",
      "journey.no-end",
      `Every path through journey "${journey.id}" ends at an exit page, so it can never be submitted.`
    );
  }
  pages.forEach((page, at) => {
    if (!everyWalk.onPath[at]) {
      report("warning", "page.unreachable", `No path through the journey reaches page "${page.id}".`, {
        pageId: page.id,
        pageIndex: at
      });
    }
  });

  // A journey with a Check answers page submits through it: a path that reaches the end without
  // it sends answers the person never checked. Read as every walk that may not put the review
  // page on the path (a walk arriving there stops): one that still ends left it out. Each route to the end that such a walk can take is named; a path past it by a
  // page listed after it is page.review-not-last's.
  const reviewAt = pages.findIndex((page) => page.kind === "review");
  if (reviewAt >= 0 && everyWalk.ends) {
    const reviewId = (pages[reviewAt] as JourneyPage).id;
    const around = exploreJourneyWalks(graph, { avoid: new Set([reviewAt]) });
    if (around.ends) {
      let named = false as boolean;
      pages.forEach((page, at) => {
        if (at >= reviewAt || !around.onPath[at] || graph.exit[at] === true) {
          return;
        }
        for (const [routeIndex, route] of (page.routes ?? []).entries()) {
          const target = route.to === "$end" ? pages.length : pageIndex.get(route.to);
          if (target === undefined || target <= at) {
            continue;
          }
          if (target === pages.length) {
            named = true;
            report(
              "warning",
              "page.review-bypassed",
              `Route ${routeIndex + 1} of page "${page.id}" goes to the end, so a path through it submits without passing the Check answers page "${reviewId}". Send it to "${reviewId}" instead, or let the page fall through.`,
              { pageId: page.id, pageIndex: at, routeIndex }
            );
          }
          if (route.when === undefined) {
            break;
          }
        }
      });
      if (!named) {
        report(
          "warning",
          "page.review-bypassed",
          `A path through journey "${journey.id}" submits without passing the Check answers page "${reviewId}".`,
          { pageId: reviewId, pageIndex: reviewAt }
        );
      }
    }
  }
}
