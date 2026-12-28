/** Which rendition draws a form component in the PDF, and what is said when its type offers none. */
import type { ComponentNode } from "../../core/schema/types.js";
import { readComponentPdfOptions } from "../../core/schema/pdf-layout.js";
import type { RenderComponentModel } from "../core/component-model.js";
import { PdfKernelError, type PdfUnknownComponentPolicy } from "./pdf-abi.js";
import { resolveRenditionId, type PdfBindingOptions, type PdfRenditionResolver } from "./pdf-renditions.js";
import type { ResolvedPdfTheme } from "./pdf-theme.js";
import { dataGridDefaultRendition } from "../../core/schema/pdf-renditions.js";
import {
  COLLECTION_PDF_RENDITIONS,
  GENERIC_CONTAINER_PDF_RENDITIONS,
  GENERIC_LEAF_PDF_RENDITIONS
} from "./standard-renditions.js";

/** The choice of rendition: the binding, then the instance, the layout and the theme, else a generic one. */
export class PdfRenditionChoice {
  /** Component ids already reported under the unknown-component policy; each is told once. */
  private readonly reportedUnknown = new Set<string>();

  constructor(
    private readonly renditions: PdfRenditionResolver,
    private readonly layoutDefaults: Record<string, string> | undefined,
    private readonly theme: ResolvedPdfTheme,
    private readonly unknownComponents: PdfUnknownComponentPolicy,
    private readonly warn: (code: string, message: string, componentId?: string) => void
  ) {}

  /** The generic set a node falls to when its type offers nothing: by what the node is, not its type. */
  private genericRenditionsFor(node: ComponentNode) {
    if (node.collection) {
      return COLLECTION_PDF_RENDITIONS;
    }
    return node.children && Object.keys(node.children).length > 0
      ? GENERIC_CONTAINER_PDF_RENDITIONS
      : GENERIC_LEAF_PDF_RENDITIONS;
  }

  /**
   * The unknown-component policy: a bound component whose type offers no rendition
   * at all — not built in, not contributed, not defined here — is drawn generically, and this
   * says so (`component.unknown`) or refuses (`unknown_component`), once per component. Called
   * before visibility is consulted, so the verdict follows the schema and the layout, not the
   * answers.
   */
  public checkKnown(model: RenderComponentModel, binding: PdfBindingOptions = {}): void {
    const node = model.node;
    if (
      this.unknownComponents === "ignore" ||
      this.reportedUnknown.has(model.id) ||
      this.renditions.catalog(node.type).length > 0
    ) {
      return;
    }
    this.reportedUnknown.add(model.id);
    const generic = node.collection
      ? this.genericRenditionsFor(node).defaultRendition
      : this.genericRendition(node, binding).id;
    if (this.unknownComponents === "fail") {
      throw new PdfKernelError(
        "unknown_component",
        `Component "${model.id}" has type "${node.type}", which offers no PDF rendition here; register one for the type or set unknownComponents to "warn" or "ignore".`
      );
    }
    this.warn(
      "component.unknown",
      `Component "${model.id}" has type "${node.type}", which offers no PDF rendition here; the generic "${generic}" rendition was used.`,
      model.id
    );
  }

  public choose(model: RenderComponentModel, binding: PdfBindingOptions) {
    const node = model.node;
    const type = node.type;
    const themeChoice = this.theme.components[type]?.rendition;
    const themeWildcard = this.theme.components["*"]?.rendition;
    if (node.collection) {
      // A repeating component is its rows, whatever its type draws on screen: the binding may
      // name a rendition the type itself offers, otherwise the collection set applies.
      const own = binding.rendition !== undefined ? this.renditions.resolve(type, binding.rendition) : undefined;
      if (own) {
        return own;
      }
      // The rungs in order; a named one (not a wildcard) that asks for a rendition no collection
      // draws falls through with `rendition.unknown`, as a named rung does for any other component.
      const rungs: Array<[string, string | undefined, boolean]> = [
        ["binding", binding.rendition, true],
        ["instance", readComponentPdfOptions(node.configuration).rendition, true],
        ["layout", this.layoutDefaults?.[type], true],
        ["layout", this.layoutDefaults?.["*"], false],
        ["theme", themeChoice, true],
        ["theme", themeWildcard, false]
      ];
      let wanted: string | undefined;
      for (const [rung, candidate, named] of rungs) {
        if (candidate === undefined || candidate === "") {
          continue;
        }
        if (COLLECTION_PDF_RENDITIONS.renditions.some((r) => r.id === candidate)) {
          wanted = candidate;
          break;
        }
        if (named) {
          this.warn(
            "rendition.unknown",
            `The ${rung} asks for rendition "${candidate}" on the repeating "${type}" component, which draws its rows as ${COLLECTION_PDF_RENDITIONS.renditions.map((r) => `"${r.id}"`).join(" or ")} only.`,
            model.id
          );
        }
      }
      // Nothing chose: a data grid's own layout setting does, any other collection takes the table.
      return COLLECTION_PDF_RENDITIONS.renditions.find((r) => r.id === (wanted ?? dataGridDefaultRendition(node)))!;
    }
    // The rungs' warnings wait for the verdict: a binding's rendition the type does not offer
    // can still be drawn by the generic set below, and then it was not passed over.
    const pending: Array<[string, string]> = [];
    const id = resolveRenditionId(
      {
        type,
        binding: binding.rendition,
        instance: readComponentPdfOptions(node.configuration).rendition,
        layoutDefaults: this.layoutDefaults,
        theme: themeChoice,
        themeWildcard
      },
      this.renditions,
      (code, message) => pending.push([code, message])
    );
    const declared = id !== undefined ? this.renditions.resolve(type, id) : undefined;
    if (declared) {
      for (const [code, message] of pending) {
        this.warn(code, message, model.id);
      }
      return declared;
    }
    // Nothing the type offers applied: the generic rendition for what the node is.
    const generic = this.genericRendition(node, binding);
    // The binding's rung is the first to warn, when it named a rendition the type lacks: drawn
    // generically after all, it is not reported as passed over.
    const bindingDrawn = binding.rendition !== undefined && generic.id === binding.rendition && pending.length > 0;
    for (const [code, message] of bindingDrawn ? pending.slice(1) : pending) {
      this.warn(code, message, model.id);
    }
    return generic;
  }

  /** The generic rendition a node falls to: the binding's or a wildcard rung's when the generic set has it, else the set's default. */
  private genericRendition(node: ComponentNode, binding: PdfBindingOptions) {
    const fallback = this.genericRenditionsFor(node);
    const wanted = [binding.rendition, this.layoutDefaults?.["*"], this.theme.components["*"]?.rendition].find(
      (candidate) => candidate !== undefined && fallback.renditions.some((r) => r.id === candidate)
    );
    return fallback.renditions.find((r) => r.id === (wanted ?? fallback.defaultRendition))!;
  }
}
