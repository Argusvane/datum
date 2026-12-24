import journey from "./journey.mjs";
// The journey, its first page checked by the host's server on Continue: page.js holds the check until a case answers it.
const definition = structuredClone(journey.definition);
definition.journey.journeys[0].pages[0].validation = { server: true };
export default {
  id: "server-check",
  title: "Journey: a page the host's server checks",
  definition,
  holdsServerCheck: true
};
