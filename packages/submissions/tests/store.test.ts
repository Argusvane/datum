import "fake-indexeddb/auto";
import { afterEach, describe, expect, it } from "vitest";

import {
  IndexedDbSubmissionStore,
  InMemorySubmissionStore,
  type FormCatalogEntry,
  type SubmissionRecord,
  type SubmissionStore
} from "../src/index.js";
import { DEFAULT_SUBMISSION_SETTINGS } from "../src/types.js";

function entry(formId: string, version: string, registeredAt: string): FormCatalogEntry {
  return {
    key: `${formId}@${version}`,
    formId,
    formVersion: version,
    registeredAt,
    definition: { id: formId, version, schemaVersion: "1.0.0", root: { id: "root", type: "form", configuration: {} } },
    settings: structuredClone(DEFAULT_SUBMISSION_SETTINGS)
  };
}

function record(id: string, receivedAt: string, extra: Partial<SubmissionRecord> = {}): SubmissionRecord {
  return {
    id,
    formId: "intake",
    formVersion: "1.0.0",
    receivedAt,
    status: "accepted",
    document: {
      versionContext: {
        form: { id: "intake", version: "1.0.0" },
        client: { runtimeVersion: "1", rendererVersion: "1", schemaVersion: "1" }
      },
      submission: { locale: "en", values: { name: id } }
    },
    digest: `digest-${id}`,
    locale: "en",
    source: "renderer",
    errors: [],
    ...extra
  };
}

/** The contract every store honours, run against each home. */
function storeContract(name: string, make: () => SubmissionStore | Promise<SubmissionStore>): void {
  describe(name, () => {
    let store: SubmissionStore;
    afterEach(async () => {
      await (store as SubmissionStore | undefined)?.clear();
    });

    it("keeps the catalog, newest registration first, and cascades a delete to the form's records and blobs", async () => {
      store = await make();
      await store.putCatalogEntry(entry("intake", "1.0.0", "2026-09-15T10:00:00.000Z"));
      await store.putCatalogEntry(entry("survey", "2.0.0", "2026-09-15T11:00:00.000Z"));
      expect((await store.listCatalog()).map((item) => item.key)).toEqual(["survey@2.0.0", "intake@1.0.0"]);
      expect((await store.getCatalogEntry("intake@1.0.0"))?.formId).toBe("intake");

      await store.putRecord(
        record("a", "2026-09-15T10:01:00.000Z", {
          pdf: {
            fileName: "a.pdf",
            pageCount: 1,
            blobRef: "blob-a",
            sha256: "x",
            size: 3,
            layoutId: "l",
            signed: false,
            attached: false,
            warnings: []
          }
        })
      );
      await store.putBlob("blob-a", new Uint8Array([1, 2, 3]), { mimeType: "application/pdf" });
      await store.putRecord(record("b", "2026-09-15T10:02:00.000Z", { formId: "survey", formVersion: "2.0.0" }));

      await store.deleteCatalogEntry("intake@1.0.0", { cascade: true });
      expect(await store.getCatalogEntry("intake@1.0.0")).toBeUndefined();
      expect(await store.getRecord("a")).toBeUndefined();
      expect(await store.getBlob("blob-a")).toBeUndefined();
      expect((await store.getRecord("b"))?.id).toBe("b");
    });

    it("lists records newest first, pages by cursor, filters, counts, and removes a record's blob with it", async () => {
      store = await make();
      for (let index = 0; index < 5; index += 1) {
        await store.putRecord(
          record(`r${index}`, `2026-09-15T10:0${index}:00.000Z`, {
            status: index % 2 === 0 ? "accepted" : "rejected",
            locale: index < 3 ? "en" : "fr"
          })
        );
      }
      const first = await store.listRecords({ limit: 2 });
      expect(first.items.map((item) => item.id)).toEqual(["r4", "r3"]);
      expect(first.total).toBe(5);
      expect(first.cursor).toBeDefined();
      const second = await store.listRecords({ limit: 2, cursor: first.cursor! });
      expect(second.items.map((item) => item.id)).toEqual(["r2", "r1"]);
      const third = await store.listRecords({ limit: 2, cursor: second.cursor! });
      expect(third.items.map((item) => item.id)).toEqual(["r0"]);
      expect(third.cursor).toBeUndefined();

      expect((await store.listRecords({ order: "asc", limit: 10 })).items[0]?.id).toBe("r0");
      expect((await store.listRecords({ filter: { status: "rejected" } })).items.map((item) => item.id)).toEqual([
        "r3",
        "r1"
      ]);
      expect((await store.listRecords({ filter: { formKey: "intake@1.0.0", locale: "fr" } })).total).toBe(2);
      expect((await store.listRecords({ filter: { digest: "digest-r2" } })).items.map((item) => item.id)).toEqual([
        "r2"
      ]);
      expect(
        (
          await store.listRecords({ filter: { from: "2026-09-15T10:02:00.000Z", to: "2026-09-15T10:04:00.000Z" } })
        ).items.map((item) => item.id)
      ).toEqual(["r3", "r2"]);
      expect(await store.countRecords({ status: "accepted" })).toBe(3);
      expect(await store.countRecords({ formKey: "nobody@0" })).toBe(0);

      await store.putRecord(
        record("p", "2026-09-15T11:00:00.000Z", {
          pdf: {
            fileName: "p.pdf",
            pageCount: 1,
            blobRef: "blob-p",
            sha256: "y",
            size: 1,
            layoutId: "l",
            signed: true,
            attached: true,
            warnings: []
          }
        })
      );
      await store.putBlob("blob-p", new Uint8Array([9]), { mimeType: "application/pdf" });
      expect((await store.getBlob("blob-p"))?.bytes).toEqual(new Uint8Array([9]));
      await store.deleteRecord("p");
      expect(await store.getBlob("blob-p")).toBeUndefined();
    });

    it.each(["desc", "asc"] as const)(
      "pages on from a position, not a record: %s, with the page's last record deleted",
      async (order) => {
        store = await make();
        // Two share an instant, and one of their ids holds the cursor's own separator.
        const ids = ["r1", "r2|a", "r2|b", "r4", "r5", "r6"];
        for (const [index, id] of ids.entries()) {
          await store.putRecord(record(id, `2026-09-15T10:0${id.startsWith("r2") ? 2 : index}:00.000Z`));
        }
        const expected = order === "asc" ? ids : [...ids].reverse();
        const seen: string[] = [];
        let cursor: string | undefined;
        do {
          const page = await store.listRecords({ order, limit: 2, ...(cursor ? { cursor } : {}) });
          seen.push(...page.items.map((item) => item.id));
          cursor = page.cursor;
          await store.deleteRecord(page.items.at(-1)!.id);
        } while (cursor !== undefined);
        expect(seen).toEqual(expected);
      }
    );

    it("starts past every record deleted after the cursor, and ends when nothing is left there", async () => {
      store = await make();
      for (let index = 1; index <= 5; index += 1) {
        await store.putRecord(record(`r${index}`, `2026-09-15T10:0${index}:00.000Z`));
      }
      const first = await store.listRecords({ limit: 2 });
      for (const id of ["r4", "r3"]) {
        await store.deleteRecord(id);
      }
      // A record that arrived meanwhile is newer than the position, so it is not on a later page.
      await store.putRecord(record("r9", "2026-09-15T10:09:00.000Z"));
      const second = await store.listRecords({ limit: 2, cursor: first.cursor! });
      expect(second.items.map((item) => item.id)).toEqual(["r2", "r1"]);
      expect(second.cursor).toBeUndefined();
      for (const id of ["r2", "r1"]) {
        await store.deleteRecord(id);
      }
      expect(await store.listRecords({ limit: 2, cursor: first.cursor! })).toEqual({ items: [], total: 2 });
    });

    it.each(["nonsense", "|r1", "2026-09-15T10:01:00.000Z|", "|"])(
      "answers a cursor that is none (%s) with an empty last page",
      async (cursor) => {
        store = await make();
        await store.putRecord(record("r1", "2026-09-15T10:01:00.000Z"));
        for (const order of ["desc", "asc"] as const) {
          expect(await store.listRecords({ order, cursor })).toEqual({ items: [], total: 1 });
        }
        expect((await store.listRecords({ cursor: "" })).items).toHaveLength(1);
      }
    );

    it("hands back copies, not the stored objects", async () => {
      store = await make();
      const original = record("c", "2026-09-15T10:00:00.000Z");
      await store.putRecord(original);
      original.locale = "changed";
      const read = await store.getRecord("c");
      expect(read?.locale).toBe("en");
      read!.locale = "changed again";
      expect((await store.getRecord("c"))?.locale).toBe("en");
    });

    it("keeps the server's key material and forgets everything on clear", async () => {
      store = await make();
      expect(await store.getKeyMaterial()).toBeUndefined();
      await store.putKeyMaterial({
        algorithm: "ECDSA-P256-SHA256",
        privateKeyPkcs8: "k",
        certificateDer: "c",
        subject: "CN=x",
        createdAt: "2026-09-15T00:00:00.000Z"
      });
      expect((await store.getKeyMaterial())?.subject).toBe("CN=x");
      await store.putCatalogEntry(entry("intake", "1.0.0", "2026-09-15T10:00:00.000Z"));
      await store.clear();
      expect(await store.getKeyMaterial()).toBeUndefined();
      expect(await store.listCatalog()).toEqual([]);
    });
  });
}

storeContract("InMemorySubmissionStore", () => new InMemorySubmissionStore());

let databases = 0;
storeContract("IndexedDbSubmissionStore (fake-indexeddb)", () => {
  databases += 1;
  return new IndexedDbSubmissionStore(indexedDB, `datum-test-submissions-${databases}`);
});

describe("IndexedDbSubmissionStore: a database that did not open", () => {
  it("is asked for again by the next call, once per failure", async () => {
    let opens = 0;
    const factory = {
      open(name: string, version?: number): IDBOpenDBRequest {
        opens += 1;
        if (opens > 1) {
          return indexedDB.open(name, version);
        }
        const failing = { error: new Error("quota") } as unknown as IDBOpenDBRequest;
        queueMicrotask(() => failing.onerror?.(new Event("error")));
        return failing;
      }
    } as IDBFactory;
    const store = new IndexedDbSubmissionStore(factory, "datum-test-submissions-retry");
    const [one, two] = await Promise.allSettled([store.listCatalog(), store.countRecords()]);
    expect([one, two]).toMatchObject([
      { status: "rejected", reason: { message: "quota" } },
      { status: "rejected", reason: { message: "quota" } }
    ]);
    expect(opens).toBe(1);

    await store.putRecord(record("r1", "2026-09-15T10:00:00.000Z"));
    expect(await store.countRecords()).toBe(1);
    // The connection that opened is kept.
    expect(opens).toBe(2);
    await store.close();
  });
});
