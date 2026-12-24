/**
 * The renderer catalogue's moves: `navigate` over a journey's pages or a steps form's steps,
 * and `set_locale`.
 */
import { supportedLocaleCodes } from "../../core/localization/supported-locales.js";
import { readJourneys } from "../../core/schema/journey.js";
import { stepNodesOf, stepStatus } from "../../core/schema/steps.js";
import type { ComponentNode } from "../../core/schema/types.js";
import type { RenderComponentModel } from "../../render/core/component-model.js";
import { ToolRefusal, type AgentTool, type ToolData } from "../tool-types.js";
import {
  READ_BUDGET_MS,
  NAVIGATE_BUDGET_MS,
  NAVIGATE_FIELDS_CAP,
  HANDLE_PROPERTY,
  EXPECTED_REVISION_SHORT,
  type Input,
  type Ctx,
  type Reading,
  scopeModels,
  type FormToolsShared
} from "./context.js";
import {
  ERRORS_CAP,
  ensureMemo,
  fieldOf,
  isBlocking,
  localesOf,
  onCurrentPage,
  pageContext,
  textResolver,
  titleOf,
  type Field,
  type PageContext,
  type PageRef,
  type WordedError
} from "./describe.js";
import { featureOff, localeProblem, refProblem, resolveRef, unknownField } from "./guards.js";
import type { FormAgentHost } from "./host.js";
import { wordErrors } from "./messages.js";
import { refuse, badInput, cancelled, timedOut, checkSignal, within } from "./refusals.js";

function outlineOfPage(reading: Reading): Field[] {
  const models = scopeModels(reading, "page");
  return models
    .slice(0, NAVIGATE_FIELDS_CAP)
    .map((model) => fieldOf(model, reading.fields, { detail: "outline", withValues: false }));
}

function blocked(reason: string, message: string | undefined, errors: WordedError[], pageTitle: string): never {
  let hint: string;
  if (reason === "validation") {
    hint = "Fix the listed problems with set_answers, then call navigate again.";
  } else if (reason === "server" || reason === "server-unavailable") {
    hint = `The server refused or did not answer; tell the person: ${message ?? "no details"}.`;
  } else {
    hint = `The form does not allow this move yet: ${message ?? reason}.`;
  }
  const details: Record<string, unknown> = { reason, errors };
  if (message !== undefined) {
    details.message = message;
  }
  throw new ToolRefusal(
    "blocked",
    `The page '${pageTitle}' did not pass its checks, so the form stayed on it.`,
    hint,
    details
  );
}

/** navigate and set_locale, in catalogue order. */
export function navigationTools(shared: FormToolsShared): AgentTool<Input, FormAgentHost>[] {
  const { host, read, liveRuntime, writing, painted, announce } = shared;

  const navigate: AgentTool<Input, FormAgentHost> = {
    name: "navigate",
    title: "Move between pages",
    description:
      "Move between the form's pages or steps: `to` is 'next' (continues; the current page's checks must pass, as when the person presses Continue, and failures are then shown to them), 'back', or a page or step id from describe_form. `reveal` opens the tab that holds a field without moving pages or steps (a field on another page or step is reported with its page or step; move there with `to`). Returns the page now shown with its fields, or why the move was blocked with the problems to fix.",
    annotations: {},
    inputSchema: {
      type: "object",
      properties: {
        ...HANDLE_PROPERTY,
        to: {
          type: "string",
          description: "'next', 'back', or a page/step id from describe_form. Omit when only revealing a field."
        },
        reveal: {
          type: "string",
          description: "A field path or id to bring into view (opens its tab or step). Does not move focus."
        },
        expectedRevision: EXPECTED_REVISION_SHORT
      }
    },
    async execute(input, ctx) {
      const to = input.to as string | undefined;
      const revealRef = input.reveal as string | undefined;
      if (to === undefined && revealRef === undefined) {
        badInput([{ key: "to", expected: "'next', 'back' or a page id, or a `reveal` field" }]);
      }
      if (revealRef !== undefined) {
        const problem = refProblem(revealRef);
        if (problem !== undefined) {
          badInput([{ key: "reveal", expected: problem }]);
        }
      }
      const reading = await read(ctx);
      const { runtime, pages } = reading;
      // Before any move, so a call refused for its `reveal` moved nothing: the memo holds every page's fields.
      if (revealRef !== undefined && resolveRef(revealRef, reading.memo, runtime) === undefined) {
        refuse(unknownField(revealRef, reading.memo));
      }
      const from = pages.current;
      let moved = false;
      if (to !== undefined) {
        if (pages.structure === "single") {
          if (readJourneys(runtime.definition()).length > 0 && !host.allows("journeys")) {
            refuse(featureOff("journeys"));
          }
          badInput([{ key: "to", expected: "nothing: this form has one page; use reveal to open a tab" }]);
        }
        if (pages.view !== undefined) {
          moved = await navigateJourney(ctx, reading, to);
        } else {
          moved = await navigateSteps(ctx, reading, to);
        }
        if (moved) {
          // The page events land after an await, outside the `writing` flag: this path-less agent
          // report is what tells the registrar the move was the agent's (`changed`). A
          // `to` naming the current page moved nothing and reports nothing.
          shared.store.report?.({ paths: [], by: "agent" });
          if (shared.store.session !== undefined) {
            shared.store.session.pagesMoved += 1;
          }
        }
      }
      await painted();
      const fresh = await ensureMemo(shared.store.memo, host, runtime, ctx.revision(), READ_BUDGET_MS);
      const freshPages = pageContext(runtime, fresh, runtime.state(), reading.locale);
      const freshReading: Reading = {
        ...reading,
        memo: fresh,
        pages: freshPages,
        fields: { ...reading.fields, memo: fresh, pages: freshPages }
      };
      let final = true;
      if (freshPages.view !== undefined) {
        final = freshPages.view.final;
      } else if (freshPages.structure === "steps") {
        final = freshPages.pages.find((page) => page.current)?.final === true;
      }
      const result: ToolData = {
        moved,
        page: freshPages.current ?? { id: "", title: titleOf(runtime, fresh, reading.locale) },
        pages: freshPages.pages,
        fields: outlineOfPage(freshReading),
        final
      };
      if (from !== undefined && moved) {
        result.from = from;
      }
      const resolved = revealRef !== undefined ? resolveRef(revealRef, fresh, runtime) : undefined;
      if (resolved !== undefined) {
        const id = resolved.row !== undefined ? resolved.row.ownerId : resolved.id;
        const revealed: Record<string, unknown> = {
          path: resolved.path,
          id: resolved.id,
          onCurrentPage: onCurrentPage(fresh, freshPages, id)
        };
        if (revealed.onCurrentPage === true) {
          host.reveal([id]);
          let tab: RenderComponentModel | undefined = fresh.modelById.get(id);
          while (tab !== undefined && tab.type !== "tab") {
            tab = tab.parentId !== undefined ? fresh.modelById.get(tab.parentId) : undefined;
          }
          if (tab !== undefined) {
            revealed.opened = { tab: tab.id };
          }
        } else {
          const where = freshPages.pageOf(id);
          if (where !== undefined) {
            revealed[freshPages.structure === "steps" ? "step" : "page"] = where;
          }
        }
        result.revealed = revealed;
      } else if (revealRef !== undefined) {
        result.warnings = [`reveal: '${revealRef}' is no longer in the form, so nothing was revealed.`];
      }
      if (moved) {
        announce(reading.texts("agentMoved", { title: (result.page as PageRef).title }));
      }
      return result;
    }
  };

  const navigateJourney = async (ctx: Ctx, reading: Reading, to: string): Promise<boolean> => {
    const { runtime, pages } = reading;
    const view = pages.view as NonNullable<PageContext["view"]>;
    const pageTitle = pages.current?.title ?? view.pageId;
    if (view.pending !== undefined) {
      throw new ToolRefusal(
        "busy",
        `A ${view.pending} check is out at the server.`,
        "Wait a moment and call describe_form before retrying.",
        {
          because: view.pending === "page" ? "page-check" : "journey-check"
        }
      );
    }
    if (to === "next" && view.kind === "exit") {
      throw new ToolRefusal(
        "exit-page",
        "The form has ended on an exit page.",
        "The form has ended here; read the page's message to the person.",
        { page: view.pageId, title: pageTitle }
      );
    }
    if (to === "next" && view.final) {
      throw new ToolRefusal(
        "at-end",
        "This is the last page.",
        "This is the last page: call check {scope:'form'} and then submit.",
        { page: view.pageId }
      );
    }
    // Back is the runtime's: on the way back from a Change link it may lead on from the first page.
    if (to === "back" && view.backPageId === undefined) {
      throw new ToolRefusal("at-start", "This is the first page.", "There is no earlier page.", { page: view.pageId });
    }
    if (to !== "next" && to !== "back") {
      if (to === view.pageId) {
        return false;
      }
      const known = view.journey.pages.some((page) => page.id === to);
      if (!known) {
        throw new ToolRefusal(
          "unknown-page",
          `No page is named '${to}'.`,
          "Use 'next', 'back', or one of the listed page ids.",
          { to, pages: pages.pages.map((page) => ({ id: page.id, title: page.title })) }
        );
      }
      const frontier = view.path.indexOf(view.frontierPageId);
      const target = view.path.indexOf(to);
      // A Change link from a Check answers page may also open a completed page past the frontier.
      const changing = view.kind === "review" && view.completed.includes(to);
      if (target < 0 || (target > frontier && !changing)) {
        throw new ToolRefusal(
          "unreachable",
          `The page '${to}' cannot be jumped to yet.`,
          `Move with 'next' until ${view.frontierPageId}; later pages open as earlier pages pass their checks.`,
          {
            to,
            frontier: view.frontierPageId
          }
        );
      }
    }
    checkSignal(ctx);
    // An agent's page move leaves focus where the person left it. The
    // quiet ends once the move settles, landed or refused (PAGE_CHANGED is published inside it),
    // even after navigate's own budget ran out, so a refused move leaves none for a later change.
    const release = host.quietPageFocus?.();
    // The synchronous prelude of the move runs under the flag; what lands after its first await
    // is attributed by navigate's own report once `moved` is known.
    const move = (() => {
      try {
        // From a Check answers page a move to an earlier page is its Change link: Continue then
        // comes back to the review page rather than walking the journey again.
        const options = view.kind === "review" ? { direction: "change" as const } : {};
        return writing(() => {
          if (to === "next") {
            return runtime.nextPage();
          }
          return to === "back" ? runtime.previousPage() : runtime.goToPage(to, options);
        });
      } catch (error) {
        release?.();
        throw error;
      }
    })();
    if (release !== undefined) {
      void move.then(release, release);
    }
    const settled = await within(move, NAVIGATE_BUDGET_MS);
    if (settled === undefined) {
      timedOut(NAVIGATE_BUDGET_MS, true);
    }
    if (ctx.signal.aborted) {
      cancelled(false);
    }
    const outcome = settled.value;
    if (outcome.ok) {
      return outcome.pageId !== view.pageId;
    }
    switch (outcome.reason) {
      case "at-end":
        throw new ToolRefusal(
          "at-end",
          "This is the last page.",
          "This is the last page: call check {scope:'form'} and then submit.",
          { page: view.pageId }
        );
      case "at-start":
        throw new ToolRefusal("at-start", "This is the first page.", "There is no earlier page.", {
          page: view.pageId
        });
      case "exit":
        throw new ToolRefusal(
          "exit-page",
          "The form has ended on an exit page.",
          "The form has ended here; read the page's message to the person.",
          { page: view.pageId, title: pageTitle }
        );
      case "unreachable":
        throw new ToolRefusal(
          "unreachable",
          `The page '${to}' cannot be jumped to yet.`,
          `Move with 'next' until ${view.frontierPageId}; later pages open as earlier pages pass their checks.`,
          {
            to,
            frontier: view.frontierPageId
          }
        );
      case "pending":
        throw new ToolRefusal(
          "busy",
          "A page check is out at the server.",
          "Wait a moment and call describe_form before retrying.",
          { because: "page-check" }
        );
      case "no-journey":
        throw new ToolRefusal(
          "unknown-page",
          `No page is named '${to}'.`,
          "Use 'next', 'back', or one of the listed page ids.",
          { to, pages: pages.pages.map((page) => ({ id: page.id, title: page.title })) }
        );
      default: {
        const fresh = await ensureMemo(shared.store.memo, host, runtime, ctx.revision(), READ_BUDGET_MS);
        const pageErrors = runtime
          .errors()
          .filter(
            (error) =>
              isBlocking(error) && error.componentId !== undefined && pages.pageOf(error.componentId) === view.pageId
          );
        const worded = wordErrors(pageErrors.slice(0, ERRORS_CAP), fresh, reading.fields.messages, pages);
        return blocked(outcome.reason ?? "vetoed", outcome.message, worded, pageTitle);
      }
    }
  };

  const navigateSteps = async (ctx: Ctx, reading: Reading, to: string): Promise<boolean> => {
    const { runtime, memo, pages } = reading;
    const current = pages.currentStepId;
    const containerOf = (stepId: string | undefined): ComponentNode | undefined =>
      pages.containers.find((container) => stepNodesOf(container).some((step) => step.id === stepId)) ??
      pages.containers[0];
    const container = containerOf(current) as ComponentNode;
    const steps = stepNodesOf(container).map((step) => step.id);
    const index = current !== undefined ? steps.indexOf(current) : -1;
    const pageTitle = pages.current?.title ?? current ?? "";
    let target: string;
    if (to === "next") {
      const next = steps[index + 1];
      if (next === undefined) {
        throw new ToolRefusal(
          "at-end",
          "This is the last step.",
          "This is the last page: call check {scope:'form'} and then submit.",
          { page: current ?? "" }
        );
      }
      target = next;
    } else if (to === "back") {
      const previous = index > 0 ? steps[index - 1] : undefined;
      if (previous === undefined) {
        throw new ToolRefusal("at-start", "This is the first step.", "There is no earlier page.", {
          page: current ?? ""
        });
      }
      target = previous;
    } else {
      if (to === current) {
        return false;
      }
      const all = pages.containers.flatMap((candidate) => stepNodesOf(candidate).map((step) => step.id));
      if (!all.includes(to)) {
        throw new ToolRefusal(
          "unknown-page",
          `No step is named '${to}'.`,
          "Use 'next', 'back', or one of the listed page ids.",
          { to, pages: pages.pages.map((page) => ({ id: page.id, title: page.title })) }
        );
      }
      const owner = containerOf(to) as ComponentNode;
      const status = stepStatus(to, pages.currentStepId, memo.output.meta.navigation);
      const frontier =
        pages.pages
          .filter((page) => page.reachable)
          .map((page) => page.id)
          .pop() ?? to;
      if (status === "upcoming" && owner === container) {
        throw new ToolRefusal(
          "unreachable",
          `The step '${to}' cannot be jumped to yet.`,
          `Move with 'next' until ${frontier}; later pages open as earlier pages pass their checks.`,
          {
            to,
            frontier
          }
        );
      }
      target = to;
    }
    checkSignal(ctx);
    if (to === "next" && current !== undefined) {
      const errors = await writing(() => runtime.validate({ scope: current }));
      const blocking = errors.filter(isBlocking);
      if (blocking.length > 0) {
        const fresh = await ensureMemo(shared.store.memo, host, runtime, ctx.revision(), READ_BUDGET_MS);
        const worded = wordErrors(blocking.slice(0, ERRORS_CAP), fresh, reading.fields.messages, pages);
        return blocked("validation", undefined, worded, pageTitle);
      }
      writing(() => runtime.markStepCompleted(current));
    }
    const outcome = await writing(() => runtime.navigate(target));
    if (!outcome.ok) {
      const reason = outcome.reason ?? "vetoed";
      if (reason === "unknown-step" || reason === "no-steps") {
        throw new ToolRefusal(
          "unknown-page",
          `No step is named '${target}'.`,
          "Use 'next', 'back', or one of the listed page ids.",
          { to: target, pages: pages.pages.map((page) => ({ id: page.id, title: page.title })) }
        );
      }
      return blocked(
        reason === "gating-rule" ? "gating-rule" : "hook-veto",
        reason === "gating-rule" ? undefined : reason,
        [],
        pageTitle
      );
    }
    return true;
  };

  const setLocale: AgentTool<Input, FormAgentHost> = {
    name: "set_locale",
    title: "Switch the form's language",
    description:
      "Switch the language the form is shown in. `locale` must be one of the codes listed by describe_form under `locales`. Labels, options, messages and display text in later results come back in that language; answers are unchanged.",
    annotations: {},
    inputSchema: {
      type: "object",
      properties: {
        ...HANDLE_PROPERTY,
        locale: { type: "string", description: "A locale code from describe_form `locales`, e.g. 'fr-CA'." },
        expectedRevision: EXPECTED_REVISION_SHORT
      },
      required: ["locale"]
    },
    async execute(input, ctx) {
      const problem = localeProblem(input.locale);
      if (problem !== undefined) {
        badInput([{ key: "locale", expected: problem }]);
      }
      const locale = input.locale as string;
      const runtime = liveRuntime();
      ctx.state.set("renderer", shared.store);
      if (!host.allows("translations")) {
        refuse(featureOff("translations"));
      }
      const supported = supportedLocaleCodes(runtime.localization());
      const locales = localesOf(runtime);
      if (supported.length > 0 && !supported.includes(locale)) {
        throw new ToolRefusal(
          "locale-unsupported",
          `This form is not available in '${locale}'.`,
          "Use one of the listed locale codes.",
          { locale, supported: locales }
        );
      }
      const previous = runtime.state().locale;
      const memoBefore = await ensureMemo(shared.store.memo, host, runtime, ctx.revision(), READ_BUDGET_MS);
      if (previous === locale) {
        return {
          locale,
          previous,
          locales,
          title: titleOf(runtime, memoBefore, locale),
          note: ["Already in that language."]
        };
      }
      checkSignal(ctx);
      writing(() => host.setLocale(locale));
      const memo = await ensureMemo(shared.store.memo, host, runtime, ctx.revision(), READ_BUDGET_MS);
      const texts = textResolver(host, runtime, locale);
      const label = locales.find((option) => option.code === locale)?.label ?? locale;
      announce(texts("agentLanguage", { label }));
      return { locale, previous, locales, title: titleOf(runtime, memo, locale) };
    }
  };

  return [navigate, setLocale];
}
