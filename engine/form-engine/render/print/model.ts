import type { FormTextCatalog, FormTextResolver } from "../../core/localization/form-texts.js";
import { resolveLocalizedText } from "../../core/localization/localized-text.js";
import type { LocalizedText } from "../../core/schema/contracts.js";
import { dataGridSettingsOf } from "../../core/schema/data-grid.js";
import { sanitizeStaticHtml } from "../../core/schema/static-html.js";
import type { ComponentNode } from "../../core/schema/types.js";
import type { FormNotice } from "../../core/submission/form-notice.js";
import type { RenderComponentModel } from "../core/component-model.js";
import { rowHeadingOf } from "../core/error-wording.js";
import { baseTypeOf } from "../../registry/kinds.js";
import {
  foldPresentation,
  type PresentationField,
  type PresentationGrid,
  type PresentationNode
} from "../core/presentation-tree.js";
import {
  holdsPrintAnswer,
  keepTogetherApplies,
  livePrintPlan,
  readComponentPrintNote,
  readComponentPrintSettings,
  readComponentPrintShow
} from "../core/print-options.js";
import { panelLookOf } from "../live/look-classes.js";
import { trustedPrintHtml } from "./safe-html.js";
import { fieldOf, signGapOf, type FieldContext } from "./field-answer.js";
import { resolvePrintSlot, type PrintSlotPiece } from "./slot-text.js";
import type {
  PrintableRuntime,
  PrintField,
  PrintGridRow,
  PrintGroup,
  PrintModel,
  PrintNode,
  PrintNotice,
  PrintPageSlots,
  PrintSection,
  PrintSource,
  PrintSourceOptions
} from "./model-types.js";
import { readPrintSource } from "./print-source.js";

// A field's answer is worded in its own module, which a journey's Check answers page shares (field-answer.ts).
export { answerTextOf, fieldOf, formatPrintDate, formatPrintNumber, type AnswerText } from "./field-answer.js";

// The model's types and what a print is made from have their own modules; their importers still find them here.
export type {
  PrintAnswer,
  PrintableRuntime,
  PrintContent,
  PrintField,
  PrintGrid,
  PrintGridColumn,
  PrintGridRow,
  PrintGroup,
  PrintModel,
  PrintNode,
  PrintNotice,
  PrintOption,
  PrintPage,
  PrintPageSetup,
  PrintPageSize,
  PrintPageSlots,
  PrintRendition,
  PrintRun,
  PrintSection,
  PrintSlotPiece,
  PrintSlotScope,
  PrintSource,
  PrintSourceOptions,
  PrintSourcePage,
  PrintWords
} from "./model-types.js";
export { journeyPagePrintMembers, readPrintSource } from "./print-source.js";

/**
 * The print model: the form's print as data, every word chosen. Built by the renderer
 * from the presentation fold (`foldPresentation`) of the read-only render output, the one walk the
 * live renderer draws from too, so paper and screen agree on what a group, a tab, a step, a row
 * and a page are called. A print theme draws from it and decides nothing else.
 */

// ── The model ───────────────────────────────────────────────────────────────────────────────

/**
 * Whether a component prints, and the note it prints with. `hidden`: it prints while hidden (a
 * rule hides it, or a journey left its page off the path), so its contents are read as hidden too.
 */
type PrintDecision = { prints: false } | { prints: true; hidden: boolean; note?: string };

/**
 * The print model of `source`, worded with `bindingTexts` (the binding's) under the page's texts
 * and the form's translations. Synchronous and pure: the renderer builds it again for the basic
 * theme when the chosen one falls back.
 */
export function printModelOf(source: PrintSource, bindingTexts?: FormTextCatalog): PrintModel {
  const { output, locale, rendition } = source;
  const blank = rendition === "blank";
  // Two prints. A read-only form prints what it shows, bar the components set to
  // `on: "screen"`, which every print leaves off with their contents. A live form prints what each
  // component's `print.show` asks: as on screen, always (with a note while a rule hides it), only
  // when answered, or never. A blank form follows the same settings, but a field "printed only
  // when answered" prints as on screen (nothing on a blank form is answered). A filled form
  // follows the answers' rules exactly: it holds the answers.
  const readOnly = source.mode === "readonly";
  const plan = livePrintPlan(source.root, readOnly);
  const tree = foldPresentation(output, {
    locale,
    ...(source.texts ? { texts: source.texts } : {}),
    ...(bindingTexts ? { bindingTexts } : {}),
    ...(source.pack ? { bindingPack: source.pack } : {}),
    translations: source.sources.translations,
    translationCatalog: source.sources.catalog,
    kinds: source.kinds,
    journeyKit: source.journeyKit,
    ...(readOnly ? {} : { includeHidden: true }),
    // Paper: a component drawn on paper only is folded with the rest.
    surface: "paper",
    // The printed form's outline is its own: the title is its h1.
    headingLevel: 1,
    // A blank form draws every collection from its template, padded to the rows it gives room for.
    ...(blank ? { dataGridRows: "template" as const } : {}),
    ...(source.pages ? { pages: source.pages } : {})
  });
  const text = tree.text;
  const context: FieldContext = { rendition, locale, text, signGap: signGapOf(locale) };
  const models = new Map(output.components.map((model) => [model.id, model]));
  const offPath = new Set((source.pages ?? []).flatMap((entry) => (entry.offPath ? [entry.pageId] : [])));

  /** Whether `model` holds an answer; a container (a fieldset, whose own value is nothing) when a field inside it does. */
  const answered = (model: RenderComponentModel): boolean => {
    const inside = (node: ComponentNode): boolean =>
      Object.values(node.children ?? {}).some((list) =>
        list.some((child) => holdsPrintAnswer(models.get(child.id)?.value) || inside(child))
      );
    return holdsPrintAnswer(model.value) || inside(model.node);
  };
  /** Whether a folded node holds an answer: its own value, or one of the nodes folded inside it. */
  const holdsAnswer = (node: PresentationNode): boolean => {
    if (holdsPrintAnswer(node.model?.value)) {
      return true;
    }
    switch (node.kind) {
      case "field":
        return false;
      case "grid":
        return node.rows.some((row) => row.cells.some((cell) => cell.children.some(holdsAnswer)));
      case "tabs":
        return node.tabs.some((tab) => tab.children.some(holdsAnswer));
      case "steps":
        return node.steps.some((step) => step.children.some(holdsAnswer)) || node.others.some(holdsAnswer);
      default:
        return node.children.some(holdsAnswer);
    }
  };

  /** `visible`: the component shows, and nothing around it is printed hidden. */
  const decide = (
    model: RenderComponentModel | undefined,
    visible: boolean,
    isAnswered: (model: RenderComponentModel) => boolean = answered
  ): PrintDecision => {
    if (!model) {
      return visible ? { prints: true, hidden: false } : { prints: false };
    }
    const show = readComponentPrintShow(model.node.configuration);
    let decision = plan.decide(model.id, !blank && show === "answered" && isAnswered(model));
    // An `answered` field on a blank form prints as on screen, unless it is left off for good
    // (screen-only, or inside a screen-only component): that drop holds whatever it answers.
    if (blank && decision === "drop" && show === "answered" && plan.decide(model.id, true) !== "drop") {
      decision = undefined;
    }
    if (decision === "drop") {
      return { prints: false };
    }
    if (visible) {
      return { prints: true, hidden: false };
    }
    if (decision === "keep") {
      return plan.hasNote(model.id)
        ? {
            prints: true,
            hidden: true,
            note:
              readComponentPrintNote(model.id, model.node.configuration, locale, source.sources) ?? text("printOnlyIf")
          }
        : { prints: true, hidden: true };
    }
    // Hidden and following the screen: printed only as the way to an `always` component inside it.
    return plan.holdsKept(model.id) ? { prints: true, hidden: true } : { prints: false };
  };

  /**
   * A component's breaks on paper (`print.breakBefore`, `print.keepTogether`), as the keys a node
   * carries: keep together only where {@link keepTogetherApplies}, the inspector's own reading.
   */
  const breaksOf = (model: RenderComponentModel | undefined): { breakBefore?: true; keepTogether?: true } => {
    const settings = readComponentPrintSettings(model?.node.configuration);
    const keep = settings.keepTogether && keepTogetherApplies(model?.node, source.kinds);
    return {
      ...(settings.breakBefore ? { breakBefore: true as const } : {}),
      ...(keep ? { keepTogether: true as const } : {})
    };
  };
  /** `nodes` with the first one starting a new sheet when `breakBefore` asks: a component drawn as a run of nodes breaks before the run. */
  const breakFirst = (nodes: PrintNode[], breakBefore: true | undefined): PrintNode[] => {
    const first = nodes[0];
    if (breakBefore && first) {
      first.breakBefore = true;
    }
    return nodes;
  };

  /**
   * A container whose first printed child starts a new sheet starts it itself: the heading (a
   * legend, a tab's, a step's or a page's title) is drawn inside the container before that child,
   * so a break left on the child would leave the heading alone at the foot of the sheet before.
   * Children are converted before their container, so a chain of first children rises to the outermost.
   */
  const hoistBreak = <T extends { breakBefore?: true; children: PrintNode[] }>(container: T): T => {
    const first = container.children[0];
    if (first?.breakBefore) {
      delete first.breakBefore;
      container.breakBefore = true;
    }
    return container;
  };

  const fieldNode = (node: PresentationField, note?: string): PrintNode[] => {
    const { breakBefore } = breaksOf(node.model);
    const marks = breakBefore ? { breakBefore } : {};
    if (node.base === "html") {
      // Read through the sanitizer once more, which leaves its own output as it is: every block is
      // balanced on its own, so nothing one opens can wrap the labels and answers printed after it.
      const html = node.model.staticHtml ? sanitizeStaticHtml(node.model.staticHtml) : "";
      return html !== "" ? [{ kind: "content", id: node.id, html: trustedPrintHtml(html), ...marks }] : [];
    }
    const field = fieldOf(node.model, node.base, context, note);
    return field ? [{ ...field, ...marks }] : [];
  };

  const grid = (node: PresentationGrid, decision: { hidden: boolean; note?: string }): PrintNode[] => {
    // A column is answered when any row answers it: the column's own model is the template, which holds no value.
    const columnAnswered = (column: PresentationGrid["columns"][number]) => (): boolean =>
      node.rows.some((row) => row.cells.some((cell) => cell.columnId === column.id && cell.children.some(holdsAnswer)));
    const columns = node.columns.filter(
      (column) => decide(column.model, column.model.visible && !decision.hidden, columnAnswered(column)).prints
    );
    if (columns.length === 0) {
      return [];
    }
    const leafColumns = columns.every(
      (column) => column.model.node.children === undefined && column.model.rows === undefined
    );
    const cellsOf = (row: PresentationGrid["rows"][number]): Array<PrintField | undefined> =>
      columns.map((column) => {
        const drawn = row.cells.find((cell) => cell.columnId === column.id)?.children[0];
        return drawn && drawn.kind === "field" ? fieldOf(drawn.model, drawn.base, context) : undefined;
      });
    const emptyCell = (column: PresentationGrid["columns"][number]): PrintField =>
      fieldOf(column.model, baseTypeOf(column.model.type, source.kinds), { ...context, rendition: "blank" }) ?? {
        kind: "field",
        id: column.id,
        type: column.model.type,
        base: baseTypeOf(column.model.type, source.kinds),
        label: column.label,
        required: column.required,
        empty: true,
        answer: { shape: "text", text: "", lines: 1, multiline: false }
      };
    const header = {
      ...(node.legend !== undefined ? { legend: node.legend } : {}),
      ...(node.hint !== undefined ? { hint: node.hint } : {}),
      ...(decision.note !== undefined ? { note: decision.note } : {})
    };
    const breaks = breaksOf(node.model);
    /**
     * A blank form's room to write: the rows the form opens with, at least three (eight at most,
     * unless the form asks for more), never fewer than it needs and never past its limit.
     */
    const blankRows = (): number => {
      const settings = node.base === "dataGrid" ? dataGridSettingsOf(node.model.node) : undefined;
      const room = Math.min(8, Math.max(3, settings?.initialRows ?? 0));
      return Math.max(1, Math.min(node.maxRows ?? Number.POSITIVE_INFINITY, Math.max(room, node.minRows)));
    };
    if (leafColumns) {
      let rows: PrintGridRow[];
      if (blank) {
        rows = Array.from({ length: blankRows() }, (_, index) => ({
          label: rowHeadingOf(node.model.node, index + 1, locale, source.sources, text),
          cells: columns.map((column) => emptyCell(column))
        }));
      } else {
        // Answers and filled alike: the rows the person gave, no padding rows.
        rows = node.rows.map((row) => ({
          label: row.label,
          cells: cellsOf(row).map(
            (cell, index) => cell ?? emptyCell(columns[index] as PresentationGrid["columns"][number])
          )
        }));
      }
      return [
        {
          kind: "grid",
          id: node.id,
          ...header,
          level: node.level,
          columns: columns.map((column) => ({ id: column.id, label: column.label, required: column.required })),
          showRowNumbers: node.showRowNumbers,
          rows,
          ...breaks
        }
      ];
    }
    // A repeating section whose rows hold groups: each row a group of its own, headed by its name.
    // No rows given: the heading and the words a table without rows draws (a grid of no rows).
    if (!blank && node.rows.length === 0) {
      return [
        {
          kind: "grid",
          id: node.id,
          ...header,
          level: node.level,
          columns: columns.map((column) => ({ id: column.id, label: column.label, required: column.required })),
          showRowNumbers: node.showRowNumbers,
          rows: [],
          ...breaks
        }
      ];
    }
    const rowGroup = (row: PresentationGrid["rows"][number], index: number, label: string): PrintNode[] => {
      const children = row.cells.flatMap((cell) => cell.children.flatMap((child) => convert(child, decision.hidden)));
      return children.length > 0
        ? [
            hoistBreak<PrintGroup>({
              kind: "group",
              id: `${node.id}#${index}`,
              legend: label,
              level: node.level + 1,
              children
            })
          ]
        : [];
    };
    let rowGroups: PrintNode[];
    const template = node.rows[0];
    if (blank && template) {
      // Room to write, as many rows as a table's blank form gives: each row the template's groups, empty.
      rowGroups = Array.from({ length: blankRows() }, (_, index) =>
        rowGroup(template, index, rowHeadingOf(node.model.node, index + 1, locale, source.sources, text))
      ).flat();
    } else {
      rowGroups = node.rows.flatMap((row) => rowGroup(row, row.index, row.label));
    }
    return [
      hoistBreak<PrintGroup>({
        kind: "group",
        id: node.id,
        ...header,
        level: node.level,
        ...breaks,
        children: rowGroups
      })
    ];
  };

  /** `hiddenAbove`: a container around the node prints hidden, so the node is read as hidden. */
  function convert(node: PresentationNode, hiddenAbove = false): PrintNode[] {
    if (node.kind === "page") {
      // A page off the person's path prints only what prints whatever the rules say.
      const hidden = hiddenAbove || offPath.has(node.id);
      const children = node.children.flatMap((child) => convert(child, hidden));
      return children.length > 0
        ? [
            hoistBreak<PrintSection>({
              kind: "section",
              id: `page:${node.id}`,
              title: node.title,
              ...(node.description !== undefined ? { description: node.description } : {}),
              from: "page",
              level: 1,
              children
            })
          ]
        : [];
    }
    const decision = decide(node.model, node.visible && !hiddenAbove);
    if (!decision.prints) {
      return [];
    }
    const within = (child: PresentationNode): PrintNode[] => convert(child, decision.hidden);
    switch (node.kind) {
      case "field":
        return fieldNode(node, decision.note);
      case "grid":
        return grid(node, decision);
      case "tabs":
        // Every tab is a headed section, in tab order: nothing sits behind a tab on paper.
        return breakFirst(
          node.tabs.flatMap((tab) => {
            const children = tab.children.flatMap(within);
            return children.length > 0
              ? [
                  hoistBreak<PrintSection>({
                    kind: "section",
                    id: `${node.id}:${tab.slotId}`,
                    title: tab.label,
                    from: "tab",
                    level: node.level,
                    children
                  })
                ]
              : [];
          }),
          breaksOf(node.model).breakBefore
        );
      case "steps": {
        // Every step, in order, a headed section.
        const steps = node.steps.flatMap((step) => {
          const stepDecision = decide(step.model, step.visible && !decision.hidden);
          if (!stepDecision.prints) {
            return [];
          }
          const children = step.children.flatMap((child) => convert(child, stepDecision.hidden));
          return children.length > 0
            ? [
                hoistBreak<PrintSection>({
                  kind: "section",
                  id: step.id,
                  title: step.label,
                  from: "step",
                  container: node.id,
                  level: node.level,
                  ...breaksOf(step.model),
                  children
                })
              ]
            : [];
        });
        return breakFirst([...steps, ...node.others.flatMap(within)], breaksOf(node.model).breakBefore);
      }
      case "group": {
        const children = node.children.flatMap(within);
        if (children.length === 0) {
          return [];
        }
        // A group the author left unnamed is no heading on paper: its fields join the run around it
        // (and its note, with nothing to stand under, goes on its first field that has none).
        // Kept together, its nodes go in a run of their own, which carries its breaks; else its
        // break before goes on its first node.
        if (node.legend === undefined) {
          const first = children[0];
          if (decision.note !== undefined && first?.kind === "field" && first.note === undefined) {
            first.note = decision.note;
          }
          const breaks = breaksOf(node.model);
          return breaks.keepTogether
            ? [{ kind: "run", id: node.id, ...breaks, keepTogether: true, children }]
            : breakFirst(children, breaks.breakBefore);
        }
        const look = node.base === "panel" ? panelLookOf(node.model.node.configuration) : undefined;
        return [
          hoistBreak<PrintGroup>({
            kind: "group",
            id: node.id,
            legend: node.legend,
            ...(node.hint !== undefined ? { hint: node.hint } : {}),
            ...(decision.note !== undefined ? { note: decision.note } : {}),
            ...(look !== undefined ? { look } : {}),
            level: node.level,
            ...breaksOf(node.model),
            children
          })
        ];
      }
    }
  }

  const nodes = tree.nodes.flatMap((node) => convert(node));
  if (source.page.journeyPageBreaks) {
    // Each journey page after the first starts a new sheet.
    nodes
      .filter((node): node is PrintSection => node.kind === "section" && node.from === "page")
      .forEach((section, index) => {
        if (index > 0) {
          section.breakBefore = true;
        }
      });
  }
  // Nothing printed comes before the form's first node but the title, the receipt and headings:
  // a break there would leave the first sheet holding those alone. The node that leads the form,
  // and the first node inside it at every depth, never starts a new sheet.
  for (
    let lead: PrintNode | undefined = nodes[0];
    lead !== undefined;
    lead = "children" in lead ? lead.children[0] : undefined
  ) {
    delete lead.breakBefore;
  }

  const pageNumber = text("printPageNumber");
  const slot = (template: string): PrintSlotPiece[] | undefined => resolvePrintSlot(template, source.slotScope);
  // The engine's page number line, in the print's words; worded as nothing, the bare counters.
  const pageNumberLine = (): PrintSlotPiece[] | undefined => slot(pageNumber) ?? slot("{{$page}} / {{$pages}}");
  const slots = (start: PrintSlotPiece[] | undefined, end: PrintSlotPiece[] | undefined): PrintPageSlots => ({
    ...(start !== undefined ? { start } : {}),
    ...(end !== undefined ? { end } : {})
  });
  const { header, footer } = source.slots;

  const notice = noticeOf(source.notice, locale, text);
  return {
    rendition,
    ...(source.title !== undefined ? { title: source.title } : {}),
    locale,
    lang: locale.replace(/_/g, "-"),
    dir: output.meta.textDirection === "rtl" ? "rtl" : "ltr",
    page: {
      ...source.page,
      header: slots(slot(header.start), slot(header.end)),
      footer: slots(slot(footer.start), footer.end === undefined ? pageNumberLine() : slot(footer.end))
    },
    ...(notice ? { notice } : {}),
    nodes,
    words: {
      notAnswered: text("printEmpty"),
      chosen: text("printChosen"),
      rowNumber: text("printRowNumber"),
      required: text("required"),
      pageNumber
    },
    text
  };
}

function noticeOf(notice: FormNotice | undefined, locale: string, text: FormTextResolver): PrintNotice | undefined {
  if (!notice) {
    return undefined;
  }
  const worded = (value: LocalizedText | null | undefined): string | undefined => {
    const resolved = value === undefined || value === null ? undefined : resolveLocalizedText(value, locale);
    return resolved !== undefined && resolved.trim() !== "" ? resolved : undefined;
  };
  const kind = notice.kind === "info" || notice.kind === "warning" || notice.kind === "error" ? notice.kind : "success";
  const title = worded(notice.title);
  const message = worded(notice.message);
  const details = (notice.details ?? []).flatMap((detail) => {
    const label = worded(detail.label);
    return label !== undefined && typeof detail.value === "string" ? [{ label, value: detail.value }] : [];
  });
  if (title === undefined && message === undefined && details.length === 0) {
    return undefined;
  }
  let kindKey: "noticeSuccess" | "noticeInfo" | "noticeWarning" | "noticeError";
  if (kind === "success") {
    kindKey = "noticeSuccess";
  } else if (kind === "info") {
    kindKey = "noticeInfo";
  } else if (kind === "warning") {
    kindKey = "noticeWarning";
  } else {
    kindKey = "noticeError";
  }
  return {
    kind,
    kindWord: text(kindKey),
    ...(title !== undefined ? { title } : {}),
    ...(message !== undefined ? { message } : {}),
    details
  };
}

/** The print model for a runtime as it stands. */
export async function buildPrintModel(
  runtime: PrintableRuntime,
  options: PrintSourceOptions & { bindingTexts?: FormTextCatalog | undefined } = {}
): Promise<PrintModel> {
  return printModelOf(await readPrintSource(runtime, options), options.bindingTexts);
}
