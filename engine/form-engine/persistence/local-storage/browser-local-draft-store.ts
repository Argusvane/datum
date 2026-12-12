import { DraftError, type DraftStore, type FormDraft, type FormDraftSummary } from "../core/draft-store.js";

export interface StorageLike {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
  removeItem(key: string): void;
}

/** The error a draft key the store keeps for itself is refused with. */
export class ReservedDraftKeyError extends Error {
  public readonly code = "draft.reservedKey";
  constructor(public readonly draftId: string) {
    super(
      `The draft key ${JSON.stringify(draftId)} is reserved: keys starting with "__" belong to the store (its index).`
    );
    this.name = "ReservedDraftKeyError";
  }
}

/** Keys starting `__` are the store's own (`__index__`); a draft cannot be saved, read or removed under one. */
function assertDraftKey(id: string): void {
  if (typeof id === "string" && id.startsWith("__")) {
    throw new ReservedDraftKeyError(id);
  }
}

/** The ids the store's index names; an index that is not a list of ids (damaged storage) names none. */
function readIndex(payload: string | null): string[] {
  if (!payload) {
    return [];
  }
  try {
    const ids: unknown = JSON.parse(payload);
    return Array.isArray(ids) ? ids.filter((id): id is string => typeof id === "string") : [];
  } catch {
    return [];
  }
}

function summaryOf(draft: FormDraft): FormDraftSummary {
  return {
    id: draft.id,
    formId: draft.formId,
    formVersion: draft.formVersion,
    locale: draft.locale,
    updatedAt: draft.updatedAt
  };
}

export class BrowserLocalDraftStore implements DraftStore {
  constructor(
    private readonly storage: StorageLike,
    private readonly prefix = "draft:"
  ) {}

  public async save(draft: FormDraft): Promise<void> {
    assertDraftKey(draft.id);
    this.storage.setItem(`${this.prefix}${draft.id}`, JSON.stringify(draft));
  }

  public async load(id: string): Promise<FormDraft> {
    assertDraftKey(id);
    const payload = this.storage.getItem(`${this.prefix}${id}`);
    if (!payload) {
      throw new DraftError("draft.notFound", `Draft not found: ${id}`);
    }

    let draft: unknown;
    try {
      draft = JSON.parse(payload);
    } catch {
      throw new DraftError("draft.malformed", "Draft is malformed: it is not JSON");
    }
    if (draft === null || typeof draft !== "object" || Array.isArray(draft)) {
      throw new DraftError("draft.malformed", "Draft is malformed: it is not a record");
    }
    return draft as FormDraft;
  }

  /** The drafts the index names, newest first. A damaged one is left out, so it hides none of the others. */
  public async list(): Promise<FormDraftSummary[]> {
    const ids = readIndex(this.storage.getItem(`${this.prefix}__index__`));
    const drafts = await Promise.all(
      ids.map(async (id) => {
        try {
          return await this.load(id);
        } catch (error) {
          if (error instanceof DraftError && error.code === "draft.malformed") {
            return undefined;
          }
          throw error;
        }
      })
    );

    return drafts
      .filter((draft): draft is FormDraft => draft !== undefined)
      .map(summaryOf)
      .sort((a, b) => b.updatedAt - a.updatedAt);
  }

  public async delete(id: string): Promise<void> {
    assertDraftKey(id);
    this.storage.removeItem(`${this.prefix}${id}`);

    const indexPayload = this.storage.getItem(`${this.prefix}__index__`);
    if (!indexPayload) {
      return;
    }

    const next = readIndex(indexPayload).filter((entry) => entry !== id);
    this.storage.setItem(`${this.prefix}__index__`, JSON.stringify(next));
  }

  public async rebuildIndex(ids: string[]): Promise<void> {
    // Explicit index rebuild keeps list() deterministic across browser engines.
    this.storage.setItem(`${this.prefix}__index__`, JSON.stringify([...new Set(ids)]));
  }
}
