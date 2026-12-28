/**
 * The draft of <datum-form>: the key it is kept under, which store keeps it, and what reads it
 * back. Writing it is form/runtime-reports.ts, which saves as the answers change.
 */
import { BrowserLocalDraftStore, type DraftStore, type FormFeature, type FormRuntime } from "@argusvane/datum-engine";

import { createUrlDraftStore, type DraftStoreSpec } from "../draft-store-url.js";
import { reportWarning, resolveStorage } from "../support.js";

const DRAFT_STORE_PREFIX = "datum-form:";

/** What {@link FormDrafts} reads of the element it serves. */
export interface FormDraftsHost {
  element: HTMLElement;
  allows: (feature: FormFeature) => boolean;
  ignoreLeftOut: (feature: FormFeature, asked: string) => void;
  leftOut: (feature: FormFeature, what: string) => Error;
  requireRuntime: () => FormRuntime;
}

export class FormDrafts {
  /** The `draft` key. */
  public key: string | undefined;
  /** The page's own store for the `draft` key, in place of the browser's storage. */
  public assigned: DraftStore | undefined;
  /** The `draft-store` attribute, read: where the draft goes when no `draftStore` object was assigned. */
  public spec: DraftStoreSpec | undefined;
  /** The store the running form saves to: the page's, or the browser's; none without a `draft` key. */
  private active: DraftStore | undefined;
  /** The stores the attribute has named, by URL (`local` for the browser's): a rebuilt form gets the one it had. */
  private readonly builtIn = new Map<string, DraftStore>();

  private readonly host: FormDraftsHost;

  constructor(host: FormDraftsHost) {
    this.host = host;
  }

  /** Settles the store a form being built saves to, and answers it. */
  public choose(): DraftStore | undefined {
    this.active = this.chosen();
    return this.active;
  }

  /** The store and key the running form saves to, when it keeps a draft. */
  public current(): { store: DraftStore; key: string } | undefined {
    return this.active && this.key ? { store: this.active, key: this.key } : undefined;
  }

  public require(): { store: DraftStore; key: string } {
    if (!this.host.allows("drafts")) {
      throw this.host.leftOut("drafts", "Drafts");
    }
    if (!this.active || !this.key) {
      throw new Error("<datum-form> has no draft key: set the `draft` attribute first");
    }
    return { store: this.active, key: this.key };
  }

  public async has(): Promise<boolean> {
    const { store, key } = this.require();
    try {
      await store.load(key);
      return true;
    } catch {
      return false;
    }
  }

  public async restore(): Promise<{ updatedAt: number; locale: string; dropped?: string[] }> {
    const { store, key } = this.require();
    const draft = await store.load(key);
    const runtime = this.host.requireRuntime();
    const restored = await runtime.hydrateFromDraft(draft);
    const dropped = restored.dropped.map((entry) => entry.path);
    // An answer the field cannot hold (an object in a text box) is left out and the rest
    // restored; the page hears which, since the person will not find them on the form.
    if (dropped.length > 0) {
      const named = dropped.slice(0, 5);
      const more = dropped.length > named.length ? `, and ${dropped.length - named.length} more` : "";
      reportWarning(this.host.element, {
        code: "draft.dropped",
        count: dropped.length,
        addresses: named,
        message: `The draft was restored without ${dropped.length === 1 ? "1 answer" : `${dropped.length} answers`} the form cannot hold (${named.join(", ")}${more}).`
      });
    }
    return { updatedAt: draft.updatedAt, locale: runtime.state().locale, ...(dropped.length > 0 ? { dropped } : {}) };
  }

  /**
   * The store the `draft` key saves to: the page's `draftStore` object, else the one the
   * `draft-store` attribute names, else the browser's storage; none without a key, or when the
   * list leaves drafts out.
   */
  private chosen(): DraftStore | undefined {
    if (!this.key && this.assigned === undefined && this.spec === undefined) {
      return undefined;
    }
    if (!this.host.allows("drafts")) {
      this.host.ignoreLeftOut("drafts", "the draft, draft-store and draftStore settings");
      return undefined;
    }
    if (!this.key) {
      return undefined;
    }
    if (this.assigned) {
      return this.assigned;
    }
    const url = this.spec?.kind === "server" ? this.spec.url : undefined;
    const name = url ?? "local";
    let store = this.builtIn.get(name);
    if (!store) {
      store = url ? createUrlDraftStore(url) : new BrowserLocalDraftStore(resolveStorage(), DRAFT_STORE_PREFIX);
      this.builtIn.set(name, store);
    }
    return store;
  }
}
