import { describe, expect, it } from "vitest";

import {
  INSPECTOR_KEYWORDS,
  isInspectorQuery,
  searchInspector,
  searchWords,
  type InspectorEntry
} from "../../form-engine/builder/property-editor/inspector-index-model.js";
import { BUILDER_TEXTS_EN, builderText } from "../../form-engine/builder/logic/builder-texts.js";

/**
 * The search across the inspector's tabs, over hand-made rows: how a typed word meets a row's
 * words (case, diacritics, punctuation, the start of a word, a plural or past ending), that every
 * typed word must meet one, and which rows are found by name and which only by their choices and
 * help. The search over the real settings of each component type is in the builder's tests.
 */

function row(label: string, extra: Partial<InspectorEntry> = {}): InspectorEntry {
  return {
    kind: "field",
    key: label,
    tab: "properties",
    sectionId: "content",
    sectionLabel: "Content",
    label,
    choices: [],
    keywords: [],
    isSet: false,
    notApplied: false,
    ...extra
  };
}

const names = (found: readonly InspectorEntry[]): string[] => found.map((entry) => entry.label);

describe("searchWords", () => {
  it("lower-cases, strips diacritics and splits on anything that is not a letter or a digit", () => {
    expect(searchWords("Read-only when")).toEqual(["read", "only", "when"]);
    expect(searchWords("  Café crème, PDF/A-3 ")).toEqual(["cafe", "creme", "pdf", "a", "3"]);
    expect(searchWords("Ask the host's server")).toEqual(["ask", "the", "host", "s", "server"]);
    expect(searchWords("—")).toEqual([]);
  });
});

describe("searchInspector", () => {
  const rows = [
    row("Required"),
    row("Read-only when", { kind: "rule", tab: "rules", keywords: ["readonly", "lock"] }),
    row("Hide label", { tab: "style", sectionId: "presentation", sectionLabel: "Presentation" }),
    row("When hidden", { choices: ["Leave the answer out (default)", "Send it empty"] }),
    row("Tooltip", { help: "Shown on hover, and as the control's accessible description." }),
    row("Éditeur"),
    row("Matching rows")
  ];

  it("filters nothing for a query of fewer than two letters or digits", () => {
    for (const query of ["", " ", "r", "-", "é", " - x "]) {
      expect(isInspectorQuery(query), query).toBe(false);
      expect(searchInspector(rows, query)).toEqual({ byName: rows, byHelp: [] });
    }
    expect(isInspectorQuery("re")).toBe(true);
    expect(isInspectorQuery("a b")).toBe(true);
  });

  it("matches a typed word at the start of a word of the name, in any case and without diacritics", () => {
    expect(names(searchInspector(rows, "REQ").byName)).toEqual(["Required"]);
    expect(names(searchInspector(rows, "editeur").byName)).toEqual(["Éditeur"]);
    expect(names(searchInspector(rows, "ÉDIT").byName)).toEqual(["Éditeur"]);
    // Inside a word is no match: "quired" does not start a word.
    expect(searchInspector(rows, "quired")).toEqual({ byName: [], byHelp: [] });
  });

  it("splits the query as it splits the names, so read-only, read only and readonly all meet", () => {
    for (const query of ["read-only", "read only", "Read Only", "readonly", "read"]) {
      expect(names(searchInspector(rows, query).byName), query).toEqual(["Read-only when"]);
    }
  });

  it("also tries a typed word without its s, es, ed or ing, keeping three letters", () => {
    expect(names(searchInspector(rows, "hides").byName)).toEqual(["Hide label", "When hidden"]);
    expect(names(searchInspector(rows, "matches").byName)).toEqual(["Matching rows"]);
    expect(names(searchInspector(rows, "matched").byName)).toEqual(["Matching rows"]);
    expect(names(searchInspector(rows, "locking").byName)).toEqual(["Read-only when"]);
    expect(names(searchInspector(rows, "rowing").byName)).toEqual(["Matching rows"]);
    // "eds" leaves two letters without its s: tried as typed only.
    expect(names(searchInspector(rows, "eds").byName)).toEqual([]);
  });

  it("needs every typed word to meet a word of the row", () => {
    expect(names(searchInspector(rows, "when hid").byName)).toEqual(["When hidden"]);
    expect(names(searchInspector(rows, "when read").byName)).toEqual(["Read-only when"]);
    expect(searchInspector(rows, "when label")).toEqual({ byName: [], byHelp: [] });
  });

  it("finds by name through the name and everyday words alone; choices and help find the rest as help matches", () => {
    expect(names(searchInspector(rows, "lock").byName)).toEqual(["Read-only when"]);
    const empty = searchInspector(rows, "empty");
    expect(names(empty.byName)).toEqual([]);
    expect(names(empty.byHelp)).toEqual(["When hidden"]);
    const hover = searchInspector(rows, "hover");
    expect(names(hover.byHelp)).toEqual(["Tooltip"]);
    // Name, choices and help together: "when" in the name and "empty" in a choice.
    expect(names(searchInspector(rows, "when empty").byHelp)).toEqual(["When hidden"]);
    // A row found by name is not listed again among the help matches.
    const hidden = searchInspector(rows, "hidden");
    expect(names(hidden.byName)).toEqual(["When hidden"]);
    expect(hidden.byHelp).toEqual([]);
  });

  it("never matches a section's name", () => {
    expect(searchInspector(rows, "content")).toEqual({ byName: [], byHelp: [] });
    expect(searchInspector(rows, "presentation")).toEqual({ byName: [], byHelp: [] });
  });

  it("keeps the panel's order in each list", () => {
    const found = searchInspector(rows, "e");
    expect(found.byName).toEqual(rows);
    expect(names(searchInspector(rows, "wh").byName)).toEqual(["Read-only when", "When hidden"]);
  });
});

describe("the everyday words", () => {
  it("are builder texts of short comma-separated words, one text per row", () => {
    for (const [row, key] of Object.entries(INSPECTOR_KEYWORDS)) {
      expect(key in BUILDER_TEXTS_EN, row).toBe(true);
      const words = builderText(key).split(",");
      expect(words.length, row).toBeGreaterThan(0);
      for (const word of words) {
        expect(word.trim(), row).not.toBe("");
        expect(word.trim().length, `${row}: ${word}`).toBeLessThanOrEqual(16);
      }
    }
  });

  it("are read in the host's words", () => {
    const words = { locale: "fr", catalog: { fr: { "inspector.keywords.required": "obligatoire, facultatif" } } };
    expect(builderText(INSPECTOR_KEYWORDS["field:required"]!, undefined, words)).toBe("obligatoire, facultatif");
  });
});
