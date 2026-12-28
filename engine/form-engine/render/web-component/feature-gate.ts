import { featureIgnoredMessage, featureLeftOutMessage, type FormFeature } from "./form-features.js";

/**
 * One form element's `features` list, and what the element does about a feature the list leaves
 * out: ignores what the page asked of it, with one console warning, or fails the method called.
 */
export class FeatureGate {
  private listed: ReadonlySet<FormFeature> | undefined;
  /** Features already warned about as asked-for-but-left-out: once each, until the list changes. */
  private readonly warned = new Set<FormFeature>();
  private readonly element: Element;

  constructor(element: Element) {
    this.element = element;
  }

  /** The features that exist; `undefined`, the list absent, is every one but the opt-in ones. */
  public get list(): ReadonlySet<FormFeature> | undefined {
    return this.listed;
  }

  /** A new list warns afresh about what it leaves out. */
  public set list(next: ReadonlySet<FormFeature> | undefined) {
    this.listed = next;
    this.warned.clear();
  }

  /** Whether the list (when there is one) has `feature`. */
  public allows(feature: FormFeature): boolean {
    return this.listed === undefined || this.listed.has(feature);
  }

  /** Whether there is a list and it has `feature`: what an opt-in feature needs. */
  public names(feature: FormFeature): boolean {
    return this.listed?.has(feature) === true;
  }

  /**
   * Something the page or the definition asked of a feature the list leaves out: ignored, with one
   * console warning per feature (never a throw, never a `datum-error`: the page wrote the list).
   */
  public ignoreLeftOut(feature: FormFeature, asked: string): void {
    if (this.warned.has(feature)) {
      return;
    }
    this.warned.add(feature);
    console.warn(featureIgnoredMessage(this.element.tagName.toLowerCase(), feature, asked));
  }

  /** The error a method of a left-out feature fails with. */
  public leftOut(feature: FormFeature, what: string): Error {
    return new Error(featureLeftOutMessage(this.element.tagName.toLowerCase(), feature, what));
  }
}
