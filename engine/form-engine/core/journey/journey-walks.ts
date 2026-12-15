import type { Journey, JourneyPage } from "../schema/journey.js";
import { journeyStaticGraph } from "./journey-path.js";

/**
 * The walks the path engine can take through a journey, conditions aside: the graph of each
 * page's ways out, a search over every walk from the first page, and the pages every walk that
 * can be submitted takes. The diagnostics read them for `page.unreachable`, `journey.no-end`,
 * `page.review-bypassed` and `calc.reads-branch`; the flow map (`journeyFlow`) reads the same
 * graph and search, so the map cannot disagree with them.
 */

/**
 * The walk the path engine can take through a journey, conditions aside: from each page, the
 * ways the walk may leave it. Every page the walk arrives at is on the path, shown even when
 * nothing on it shows (a page has no condition of its own, and is never passed over); it leaves
 * by its own static-graph edges (its forward routes up to the first unconditional one, then the
 * fall-through), by position, as the path engine takes them; an exit page ends the walk, and a
 * review page leaves only for the end.
 */
export interface JourneyWalkGraph {
  /** The number of pages; index `count` is the journey's end. */
  count: number;
  exit: boolean[];
  /** Page index -> the indexes the walk may go to after the page (`count` is the end). */
  next: number[][];
}

/** The walk graph of `journey`, built as the path engine walks it. */
export function journeyWalkGraph(journey: Journey): JourneyWalkGraph {
  const pages = journey.pages;
  const count = pages.length;
  const indexOf = new Map<string, number>();
  pages.forEach((page, at) => {
    if (!indexOf.has(page.id)) {
      indexOf.set(page.id, at);
    }
  });

  // Each page's own edges, by position. The static graph lists them page by page, a questions
  // page's ending with its fall-through or its first unconditional route (an exit page has
  // none), so two pages sharing an id (itself an error) keep their own ways out, as the path
  // engine takes them, rather than each taking the other's.
  const edges = journeyStaticGraph(journey).edges;
  const next: number[][] = pages.map(() => []);
  let cursor = 0;
  pages.forEach((page, at) => {
    while (page.kind !== "exit" && cursor < edges.length && edges[cursor]!.from === page.id) {
      const edge = edges[cursor]!;
      cursor += 1;
      if (edge.kind === "next") {
        // A review page's fall-through is the end, whatever page is listed after it.
        next[at]!.push(page.kind === "review" ? count : at + 1);
        break;
      }
      const target = edge.to === "$end" ? count : indexOf.get(edge.to);
      if (target !== undefined) {
        next[at]!.push(target);
      }
      if (!edge.conditional) {
        break;
      }
    }
  });

  const exit = pages.map((page) => page.kind === "exit");
  return { count, exit, next };
}

/** What a search over the walks is held to. */
export interface JourneyWalkOptions {
  /** Pages the walk may not put on the path: a walk arriving at one stops there. */
  avoid?: ReadonlySet<number>;
  /** When set, a walk counts only once it has put one of these pages on the path. */
  meet?: ReadonlySet<number>;
}

/** What a search over the walks finds. */
export interface JourneyWalkResult {
  /** Page index -> some walk puts it on the path. */
  onPath: boolean[];
  /** Some walk (that met `meet`, when given) runs off the end — a path that can submit. */
  ends: boolean;
}

/**
 * Every walk through `graph` from its first page at once — the diagnostics' own search — as a
 * search over (page, met) states.
 */
export function exploreJourneyWalks(graph: JourneyWalkGraph, options: JourneyWalkOptions = {}): JourneyWalkResult {
  const onPath: boolean[] = new Array<boolean>(graph.count).fill(false);
  const seen = new Set<string>();
  const stack: Array<[number, boolean]> = [];
  let ends = false;
  const visit = (at: number, met: boolean): void => {
    const key = `${at}:${met ? 1 : 0}`;
    if (!seen.has(key)) {
      seen.add(key);
      stack.push([at, met]);
    }
  };
  visit(0, options.meet === undefined);
  while (stack.length > 0) {
    const [at, met] = stack.pop() as [number, boolean];
    if (at >= graph.count) {
      if (met) {
        ends = true;
      }
      continue;
    }
    if (options.avoid?.has(at)) {
      continue;
    }
    onPath[at] = true;
    if (graph.exit[at]) {
      continue;
    }
    const nowMet = met || options.meet?.has(at) === true;
    for (const target of graph.next[at] ?? []) {
      visit(target, nowMet);
    }
  }
  return { onPath, ends };
}

/**

/** Where every path through a journey goes, read from the definition alone ({@link journeyCertainWalk}). */
export interface JourneyCertainWalk {
  /**
   * Whether any path can be submitted at all. When none can (every path ends at an exit page,
   * `journey.no-end`), nothing is certain, and `pages` and `slots` are empty.
   */
  submittable: boolean;
  /**
   * The indexes of the pages every path that can be submitted takes, in order — a Check answers
   * page left out: every path through the journey takes it, but it places no form field.
   */
  pages: number[];
  /**
   * The positions (0 to the page count) where a page with no routes, put in there, would be on
   * every path that can be submitted: never after a route that can pass it, or an exit page that
   * ends the paths reaching it.
   */
  slots: number[];
}

/** The pages every submittable walk of `pages` takes, by index; `undefined` when no walk can be submitted. */
function certainPagesOf(pages: readonly JourneyPage[]): Set<number> | undefined {
  const indexOf = new Map<string, number>();
  pages.forEach((page, at) => {
    if (!indexOf.has(page.id)) {
      indexOf.set(page.id, at);
    }
  });
  // Arriving at position `at` (the page count: the end), the pages every walk from there that
  // ends in a submission takes; `null` when none does. Routes only go forward, so the positions
  // after `at` are known when it is worked out.
  const must: Array<Set<number> | null> = new Array(pages.length + 1);
  must[pages.length] = new Set();
  const meet = (options: Array<Set<number> | null>): Set<number> | null => {
    const open = options.filter((option): option is Set<number> => option !== null);
    if (open.length === 0) {
      return null;
    }
    const [first, ...rest] = open;
    return new Set([...(first as Set<number>)].filter((at) => rest.every((option) => option.has(at))));
  };
  for (let at = pages.length - 1; at >= 0; at -= 1) {
    const page = pages[at] as JourneyPage;
    const fallsTo = must[at + 1] as Set<number> | null;
    if (page.kind === "review") {
      // Check answers: the walk submits from it whatever follows. It is
      // no page a field may be put on (it places no form field), so it is not counted certain.
      must[at] = new Set();
      continue;
    }
    const options: Array<Set<number> | null> = [];
    if (page.kind !== "exit") {
      // Taken: its routes in order, a conditional one either way, the first unconditional one
      // always; with none of those, on to the next page.
      const onwards: Array<Set<number> | null> = [];
      let always = false;
      for (const route of page.routes ?? []) {
        const target = route.to === "$end" ? pages.length : indexOf.get(route.to);
        if (target === undefined || target <= at) {
          continue;
        }
        onwards.push(must[target] as Set<number> | null);
        if (route.when === undefined) {
          always = true;
          break;
        }
      }
      if (!always) {
        onwards.push(fallsTo);
      }
      const taken = meet(onwards);
      options.push(taken === null ? null : new Set([at, ...taken]));
    }
    // An exit page taken ends a walk that is never submitted: no option.
    must[at] = meet(options);
  }
  return must[0] ?? undefined;
}

/**
 * The pages every path through `journey` that can be submitted takes, whatever the answers, as
 * the path engine walks it (`journeyPath`), with every route's condition read as possibly
 * holding and possibly not: every page reached is taken, a Check answers page ends the walk
 * with a submit; leaving a page,
 * a route that can be taken (forward, to a known page or the end) may decide, an unconditional
 * one always does; an exit page ends a path nothing is submitted through, which is no concern.
 * Off the path a field is not required: what "Add unassigned" and "Ask it
 * here" may put a field on without relaxing its Required. Deliberately no diagnostic reads it:
 * a field required only on a branch the author chose is the ordinary branching pattern.
 */
export function journeyCertainWalk(journey: Journey): JourneyCertainWalk {
  const pages = journey.pages;
  const certain = certainPagesOf(pages);
  if (certain === undefined) {
    return { submittable: false, pages: [], slots: [] };
  }
  const slots: number[] = [];
  // A page put in at each position, with an id no page has and something listed.
  let probeId = "$probe";
  while (pages.some((page) => page.id === probeId)) {
    probeId = `${probeId}_`;
  }
  for (let at = 0; at <= pages.length; at += 1) {
    const probed = [...pages.slice(0, at), { id: probeId, components: [probeId] } as JourneyPage, ...pages.slice(at)];
    if (certainPagesOf(probed)?.has(at)) {
      slots.push(at);
    }
  }
  return { submittable: true, pages: [...certain].sort((a, b) => a - b), slots };
}
