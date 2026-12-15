/**
 * A journey's Go to rules as the Logic editor names them: the id the model gives one, a step as an
 * option value, the step a rule leaves and where it goes in words, the steps it may go to, and
 * its place in its step's order.
 */
import { JOURNEY_END } from "../../core/schema/journey.js";
import type { BuilderTextKey } from "./builder-texts.js";
import type { LogicRouteRef } from "./logic-journey-host.js";
import { LOGIC_EN } from "./logic-texts-en.js";
import type { LogicJourneySummary, LogicModel } from "./logic-types.js";
import type { WorkingRoute } from "./logic-working-copy.js";

/** The surface's words: a catalog key with its parameters, in the surface's locale and catalog. */
export type LogicText = (key: BuilderTextKey, params?: Record<string, string | number>) => string;

/** The id the Logic model gives a Go to rule (`logic-model.ts`), from the route as the host names it. */
export function routeRuleId(ref: LogicRouteRef): string {
  return `journeys:${ref.journeyId}:${ref.pageId}:route:${ref.routeIndex}`;
}

/** A journey and a step as one option value, and back. */
export function routeKey(journeyId: string, pageId: string): string {
  return `${encodeURIComponent(journeyId)}/${encodeURIComponent(pageId)}`;
}

export function parseRouteKey(value: string): { journeyId: string; pageId: string } | undefined {
  const at = value.indexOf("/");
  if (at < 0) {
    return undefined;
  }
  try {
    return { journeyId: decodeURIComponent(value.slice(0, at)), pageId: decodeURIComponent(value.slice(at + 1)) };
  } catch {
    return undefined;
  }
}

export function journeyOf(model: LogicModel, route: WorkingRoute): LogicJourneySummary | undefined {
  return model.journeys.find((journey) => journey.id === route.journeyId);
}

/** The name of the step the rule leaves, with its journey's when the form holds several. */
export function routeFromLabel(model: LogicModel, route: WorkingRoute): string {
  const journey = journeyOf(model, route);
  const page = journey?.pages.find((candidate) => candidate.id === route.pageId);
  if (!journey || !page) {
    return route.pageId;
  }
  return model.journeys.length > 1 ? `${journey.label} · ${page.label}` : page.label;
}

/** Where the rule goes, as the sentences name it; "…" before one is chosen. */
export function routeToLabel(model: LogicModel, route: WorkingRoute, text: LogicText): string | undefined {
  if (route.to === "") {
    return undefined;
  }
  if (route.to === JOURNEY_END) {
    return text("logic.route.end");
  }
  return journeyOf(model, route)?.pages.find((page) => page.id === route.to)?.label ?? route.to;
}

/**
 * What the rule may go to, as the path accepts it: the steps after the one it leaves (the
 * first written under each id, since a route finds the first), then the end. A target the rule
 * already holds that the path would ignore stays listed, so the box says what is stored.
 */
export function routeTargets(
  model: LogicModel,
  route: WorkingRoute,
  text: LogicText
): Array<{ value: string; label: string }> {
  const journey = journeyOf(model, route);
  const from = journey ? journey.pages.findIndex((page) => page.id === route.pageId) : -1;
  const choices: Array<{ value: string; label: string }> = [];
  if (journey && from >= 0) {
    for (const page of journey.pages.slice(from + 1)) {
      if (page.firstOfId) {
        choices.push({
          value: page.id,
          label: page.exit ? text("logic.editor.exitStep", { step: page.label }) : page.label
        });
      }
    }
  }
  choices.push({ value: JOURNEY_END, label: text("logic.route.end") });
  if (route.to !== "" && !choices.some((choice) => choice.value === route.to)) {
    choices.unshift({ value: route.to, label: routeToLabel(model, route, text) ?? route.to });
  }
  return choices;
}

/** 1 as "1st", 2 as "2nd", by `locale`'s plural rules for ordinals; a language the catalog has no ordinals for reads the number alone. */
export function ordinalText(n: number, locale: string | undefined, text: LogicText): string {
  let category: string;
  try {
    category = new Intl.PluralRules(locale ?? "en", { type: "ordinal" }).select(n);
  } catch {
    category = "other";
  }
  const key = `logic.order.ordinal.${category}`;
  return text(
    (Object.prototype.hasOwnProperty.call(LOGIC_EN, key) ? key : "logic.order.ordinal.other") as BuilderTextKey,
    { n }
  );
}
