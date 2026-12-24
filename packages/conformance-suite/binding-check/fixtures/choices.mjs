import { form, tr } from "./_util.mjs";
const LIST = [
  { value: "a", label: "Alpha" },
  { value: "b", label: "Beta" },
  { value: "c", label: "Gamma" }
];
const FRENCH = {
  a: { label: tr("Alpha", "Premier") },
  b: { label: tr("Beta", "Deuxième") },
  c: { label: tr("Gamma", "Troisième") }
};
export default {
  id: "choices",
  title: "A select, radios and a date, in English and French",
  definition: form(
    [
      { id: "before", type: "text", configuration: { label: "Before" } },
      { id: "pick", type: "select", configuration: { label: "Pick", options: LIST } },
      { id: "choose", type: "radio", configuration: { label: "Choose", options: LIST } },
      { id: "day", type: "date", configuration: { label: "Day" } }
    ],
    {
      translations: {
        "fr-CA": {
          components: {
            pick: { label: tr("Pick", "Prendre"), options: FRENCH },
            choose: { label: tr("Choose", "Choisir"), options: FRENCH }
          }
        }
      }
    }
  )
};
