/**
 * What a print is made from, read off a runtime as it stands: the read-only render output, the
 * title, the page set-up with the host's margin checked, the running header's and footer's texts
 * and, for a journey, the pages a print covers and the form components each holds.
 */
import { addressOf, resolveText, type TextSources } from "../../core/localization/translations.js";
import { PRESENTATION_REFERENCE_TYPE, PRESENTATION_VALUE_TYPE } from "../../core/schema/journey.js";
import { isPrintRendition, readPrintConfiguration } from "../../core/schema/print.js";
import type { ComponentNode } from "../../core/schema/types.js";
import { defaultJourneyRenderKit } from "../core/journey-render-kit-default.js";
import { hasConfiguredLabel } from "../core/presentation-tree.js";
import { buildRuntimeRenderOutput } from "../core/runtime-render-bridge.js";
import { formatPrintDate } from "./field-answer.js";
import { localPrintDay } from "./slot-text.js";
import type { PrintableRuntime, PrintSource, PrintSourceOptions, PrintSourcePage } from "./model-types.js";
import { asRecord, isRecord } from "../../core/util/values.js";
import { buildRowKeys, collectionPathOf } from "../../core/tree/data-scope.js";
import { baseTypeOf } from "../../registry/kinds.js";
import { isMaskedAnswerType } from "../core/answer-mask.js";
import type { RenderComponentModel } from "../core/component-model-types.js";

const PAGE_SIZES: ReadonlySet<string> = new Set(["auto", "A4", "letter", "legal", "A5"]);
const DEFAULT_MARGIN = "16mm";

/** A host's margin, if it is one to four CSS lengths (it goes into the print document's `@page`). */
function marginOf(value: string | undefined): string {
  if (typeof value !== "string") {
    return DEFAULT_MARGIN;
  }
  const trimmed = value.trim();
  return /^(?:(?:0|\d+(?:\.\d+)?(?:mm|cm|in|pt|pc|px))(?:\s+|$)){1,4}$/.test(trimmed) ? trimmed : DEFAULT_MARGIN;
}

/** A configuration as a record (never `null`, never an array). */
function configurationOf(node: ComponentNode | undefined): Record<string, unknown> {
  return asRecord(node?.configuration);
}

/**
 * The form components a journey page holds, in its order: a listed id; the component
 * a reference names; the form field an alias fills or a worked-out value works out. A node the
 * presentation owns otherwise holds an answer that is never printed; its children are read for
 * the references inside it.
 */
export function journeyPagePrintMembers(entries: readonly unknown[] | undefined): string[] {
  const out: string[] = [];
  const visit = (entry: unknown): void => {
    if (typeof entry === "string") {
      out.push(entry);
      return;
    }
    if (!isRecord(entry)) {
      return;
    }
    const node = entry as { type?: unknown; configuration?: unknown; children?: unknown };
    const configuration =
      node.configuration && typeof node.configuration === "object"
        ? (node.configuration as Record<string, unknown>)
        : {};
    const named =
      node.type === PRESENTATION_REFERENCE_TYPE
        ? configuration["componentId"]
        : node.type === PRESENTATION_VALUE_TYPE
          ? configuration["to"]
          : configuration["fills"];
    if (typeof named === "string" && named !== "") {
      out.push(named);
    }
    if (node.children && typeof node.children === "object") {
      for (const list of Object.values(node.children as Record<string, unknown>)) {
        if (Array.isArray(list)) {
          list.forEach(visit);
        }
      }
    }
  };
  (entries ?? []).forEach(visit);
  return out;
}

/**
 * Reads what a print is made from off a runtime as it stands: the read-only render output (never a
 * journey's current page: a review, a printed copy and a PDF show every answer), the
 * title, the page set-up and, for a journey, the pages on the person's path.
 */
export async function readPrintSource(
  runtime: PrintableRuntime,
  options: PrintSourceOptions = {}
): Promise<PrintSource> {
  const state = runtime.state();
  const locale = options.locale ?? state.locale;
  const output = await buildRuntimeRenderOutput(runtime, "readonly", { ...(options.render ?? {}), locale });
  const sources: TextSources = { translations: runtime.translations?.(), catalog: runtime.translationCatalog?.() };
  const root = runtime.formRoot();
  const configuration = configurationOf(root);
  const rawTitle = configuration["title"];
  const title =
    typeof rawTitle === "string" ? resolveText(rawTitle, addressOf.form("title"), locale, sources) : undefined;
  const print = readPrintConfiguration(root.configuration);
  const journeyKit = options.render?.journeyKit ?? defaultJourneyRenderKit();
  const view = runtime.journeyView?.();
  // A kit that cannot pick a page's components (the Noop) prints the form whole.
  const byId = new Map(output.components.map((model) => [model.id, model]));
  let pages: PrintSourcePage[] | undefined;
  if (view && journeyKit.id !== "noop") {
    type JourneyPage = (typeof view.journey.pages)[number];
    const entryOf = (page: JourneyPage, members: string[]): PrintSourcePage => {
      const worded = (property: "title" | "description"): string | undefined => {
        const authored = page[property];
        const text =
          typeof authored === "string"
            ? resolveText(authored, addressOf.journeyPage(view.journeyId, page.id, property), locale, sources)
            : undefined;
        return text !== undefined && text.trim() !== "" ? text : undefined;
      };
      // Untitled, a page is headed by its first labelled component, as on screen; never by its id.
      const labelled = members
        .map((id) => byId.get(id))
        .find((model) => model !== undefined && hasConfiguredLabel(model.node));
      const description = worded("description");
      return {
        pageId: page.id,
        title: worded("title") ?? labelled?.label ?? "",
        ...(description !== undefined ? { description } : {}),
        members
      };
    };
    const onPath = new Set(view.path);
    pages = view.path.flatMap((pageId) => {
      const page = view.journey.pages.find((candidate) => candidate.id === pageId);
      return page ? [entryOf(page, journeyPagePrintMembers(page.components))] : [];
    });
    if (options.mode !== "readonly") {
      // A page off the path is a page a rule left out: like a field a rule hides, only what
      // prints whatever the rules say comes with it (`print.show: "always"`, its note beside it).
      // Each goes after the page the journey lists before it, so paper keeps the journey's order.
      const printed = new Set(pages.flatMap((entry) => entry.members));
      let after = -1;
      for (const page of view.journey.pages) {
        if (onPath.has(page.id)) {
          after = pages.findIndex((entry) => entry.pageId === page.id && entry.offPath === undefined);
          continue;
        }
        const members = journeyPagePrintMembers(page.components).filter((id) => !printed.has(id));
        if (members.length === 0) {
          continue;
        }
        pages.splice(after + 1, 0, { ...entryOf(page, members), offPath: true });
        after += 1;
      }
    }
  }
  const size = options.page?.size;
  const rendition = isPrintRendition(options.rendition) ? options.rendition : print.defaultRendition;
  // Only words the author wrote are translated: a slot left to its default, or emptied, takes no
  // stored translation (one left behind by an earlier wording would print words the slot no longer has).
  const storedPrint = isRecord(configuration["print"]) ? configuration["print"] : {};
  const written = (band: "header" | "footer", key: "start" | "end"): boolean => {
    const region = storedPrint[band];
    const text = isRecord(region) ? region[key] : undefined;
    return typeof text === "string" && text !== "";
  };
  const slot = (band: "header" | "footer", key: "start" | "end", text: string): string =>
    written(band, key) ? resolveText(text, addressOf.printSlot(band, key), locale, sources) : text;
  const footerEnd = print.footer.end;
  const resolvedTitle = title !== undefined && title.trim() !== "" ? title : undefined;
  const fromRuntime = runtime.today?.();
  const day = options.today ?? (fromRuntime !== undefined && fromRuntime !== "" ? fromRuntime : localPrintDay());
  const hostContext = runtime.hostContext?.();
  const receipt = options.notice?.data;
  // The answers as a printed copy reads them (after the hidden-value policy); a blank form holds none.
  const values = rendition === "blank" ? {} : (runtime.printableValues?.() ?? runtime.formValues?.() ?? state.values);
  return {
    output,
    rendition,
    mode: options.mode === "readonly" ? "readonly" : "interactive",
    locale,
    sources,
    texts: options.texts,
    pack: options.pack,
    kinds: runtime.definition?.()?.kinds,
    journeyKit,
    root,
    pages,
    title: resolvedTitle,
    page: {
      size: size !== undefined && PAGE_SIZES.has(size) ? size : "auto",
      margin: marginOf(options.page?.margin),
      titleOnFirstPage: print.titleOnFirstPage,
      scale: print.scale,
      journeyPageBreaks: print.journeyPageBreaks
    },
    slots: {
      header: { start: slot("header", "start", print.header.start), end: slot("header", "end", print.header.end) },
      footer: {
        start: slot("footer", "start", print.footer.start),
        end: footerEnd === undefined ? undefined : slot("footer", "end", footerEnd)
      }
    },
    slotScope: {
      ...(resolvedTitle !== undefined ? { title: resolvedTitle } : {}),
      date: formatPrintDate(day, locale),
      values,
      ...(isRecord(hostContext) ? { hostContext } : {}),
      ...(isRecord(receipt) ? { receipt } : {}),
      masked: maskedPathsOf(output.components, runtime.definition?.()?.kinds)
    },
    notice: options.notice
  };
}

/** An entry's indexed path with its indexes dropped: `items[2].pin` and `items[0].pin` name one field. */
const unindexed = (path: string): string => path.replace(/\[\d+\]/g, "[]");

/**
 * Whether a slot placeholder's path (an id, a value path or an entry's indexed path) names a
 * secret answer: by the component's type and its `kinds` base, as the field's own box masks it.
 */
function maskedPathsOf(
  components: readonly RenderComponentModel[],
  kinds: Parameters<typeof baseTypeOf>[1]
): (path: string) => boolean {
  const masked = new Set<string>();
  const secretIds = new Set<string>();
  for (const model of components) {
    if (isMaskedAnswerType(model.type, baseTypeOf(model.type, kinds))) {
      secretIds.add(model.id);
      masked.add(model.id);
      masked.add(unindexed(model.valuePath));
    }
  }
  if (secretIds.size > 0) {
    // A field in a repeating section is named by its entry's path (`items[0].pin`): its key
    // within an entry, under the section's collection path.
    for (const model of components) {
      const collectionPath = collectionPathOf(model.node);
      if (collectionPath === undefined) {
        continue;
      }
      const rowKeys = buildRowKeys({
        id: "__row",
        type: "form",
        configuration: {},
        children: { content: [model.node] }
      });
      for (const [id, rowKey] of rowKeys) {
        if (secretIds.has(id)) {
          masked.add(`${unindexed(collectionPath)}[].${rowKey}`);
        }
      }
    }
  }
  return (path) => masked.size > 0 && (masked.has(path) || masked.has(unindexed(path)));
}
