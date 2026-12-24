import { form } from "./_util.mjs";
const fromSource = (id, type, label) => ({
  id,
  type,
  configuration: { label, data: { sourceId: "teams" } }
});
export default {
  id: "sources",
  title: "A select, radios and checkboxes whose options a data source gives, by the answer to another field",
  definition: form([
    { id: "area", type: "text", configuration: { label: "Area" } },
    fromSource("lead", "select", "Lead team"),
    fromSource("backup", "radio", "Backup team"),
    fromSource("others", "checkboxes", "Other teams")
  ]),
  preset: { area: "north", lead: "b", backup: "b", others: { b: true } },
  // page.js answers `teams` with the list the answer to `area` names, `delay` ms after it is asked.
  sources: {
    teams: {
      delay: 300,
      by: "area",
      lists: {
        north: [
          { value: "a", label: "Alpha" },
          { value: "b", label: "Beta" },
          { value: "c", label: "Gamma" }
        ],
        south: [
          { value: "d", label: "Delta" },
          { value: "e", label: "Epsilon" },
          { value: "f", label: "Zeta" },
          { value: "g", label: "Eta" },
          { value: "b", label: "Beta" }
        ],
        none: [],
        // The words of `north` over other values.
        west: [
          { value: "x", label: "Alpha" },
          { value: "y", label: "Beta" },
          { value: "b", label: "Gamma" }
        ]
      }
    }
  }
};
