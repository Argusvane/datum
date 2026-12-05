import { afterEach, describe, expect, it, vi } from "vitest";

import type { CanonicalSubmission, FormDraft, JourneyValidationRequest } from "@argusvane/datum-engine";

import { DatumFormBuilderElement } from "../src/builder-element.js";
import { createUrlDraftStore } from "../src/draft-store-url.js";
import { createFetchJourneyValidator } from "../src/server-validator.js";

/*
 * The requests that carry the person's answers to the page's own service (`validate-url`'s
 * journey check, and every call of a `server:<url>` draft store) are held to the URL they name:
 * each is made with `redirect: "error"`, so a redirect (an open one on the same origin) cannot
 * carry the answers to another origin.
 */

afterEach(() => {
  vi.unstubAllGlobals();
});

/** Stubs fetch with one answer for every call, and returns the init each call was made with. */
function stubFetch(answer: () => Response): RequestInit[] {
  const inits: RequestInit[] = [];
  vi.stubGlobal(
    "fetch",
    vi.fn(async (_input: RequestInfo | URL, init?: RequestInit) => {
      inits.push(init ?? {});
      return answer();
    })
  );
  return inits;
}

const json = (status: number, body: unknown): Response =>
  new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });

describe("validate-url's journey check", () => {
  it("posts with redirect: error", async () => {
    const inits = stubFetch(() => json(200, { accepted: true, errors: [] }));
    const request: JourneyValidationRequest = {
      formId: "eligibility",
      formVersion: "1",
      journeyId: "apply",
      scope: "page",
      pageId: "about",
      values: { resident: "yes" },
      locale: "en"
    };
    const document: CanonicalSubmission = {
      versionContext: {
        form: { id: "eligibility", version: "1" },
        client: { runtimeVersion: "1", rendererVersion: "1", schemaVersion: "1" }
      },
      submission: { locale: "en", values: { resident: "yes" } }
    };
    await createFetchJourneyValidator("/check", { credentials: "include" })(request, { document });
    expect(inits).toHaveLength(1);
    expect(inits[0]).toMatchObject({ method: "POST", redirect: "error", credentials: "include" });
  });
});

describe("a server:<url> draft store", () => {
  const draft: FormDraft = {
    id: "d1",
    formId: "f",
    formVersion: "1",
    runtime: { schemaVersion: "1", rendererVersion: "1" },
    locale: "en",
    values: { name: "Ada" },
    state: { mode: "normal", touched: [], dirty: [], visitedSteps: [], completedSteps: [] },
    updatedAt: 1
  };

  it("saves, loads, lists and deletes with redirect: error", async () => {
    const inits = stubFetch(() => json(200, []));
    const store = createUrlDraftStore("https://example.test/api/drafts/");
    await store.save(draft);
    await store.load("d1");
    await store.list();
    await store.delete("d1");
    expect(inits.map((init) => [init.method ?? "GET", init.redirect])).toEqual([
      ["PUT", "error"],
      ["GET", "error"],
      ["GET", "error"],
      ["DELETE", "error"]
    ]);
  });
});

describe("the builder's save request", () => {
  it("sends the definition with redirect: error", async () => {
    const inits = stubFetch(() => new Response(null, { status: 204 }));
    const sendSave = (
      DatumFormBuilderElement.prototype as unknown as {
        sendSave(this: unknown, url: string, definition: unknown): Promise<void>;
      }
    ).sendSave;
    await sendSave.call({ saveMethodValue: "PUT" }, "https://forms.example/api/forms/intake", { id: "intake" });
    expect(inits).toHaveLength(1);
    expect(inits[0]).toMatchObject({ method: "PUT", redirect: "error" });
  });
});
