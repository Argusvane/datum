import { form } from "./_util.mjs";
// A pair of languages no English and French toggle can offer.
const definition = form([{ id: "name", type: "text", configuration: { label: "Full name" } }], {
  localization: {
    defaultLocale: "en",
    supportedLocales: [
      { code: "en", label: "English" },
      { code: "es", label: "Español" }
    ]
  }
});
definition.root.configuration.chrome = { header: [{ id: "language", type: "language-switcher" }] };
export default {
  id: "languages",
  title: "A language switcher in the header: English and Spanish",
  definition
};
