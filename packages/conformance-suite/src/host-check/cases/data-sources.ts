import { hostCase, type CapabilityModule, type CaseContext } from "../case.js";
import {
  check,
  expectCode,
  expectEqual,
  expectHeadRefused,
  expectNotContains,
  expectStatus,
  textAt
} from "../expect.js";
import { ECHO_SOURCE, FAILING_SOURCE, FORM, SOURCE_MARKER } from "../fixtures.js";
import type { Reply } from "../http.js";
import { path } from "../json.js";
import { DATA_SOURCE_ROUTE, REACHABLE } from "../preflight.js";

/**
 * DAT: the options of a data source (the Java kit's DataSourcesContract, @Order 1251-1254). The host wires a
 * TEST-ONLY provider for two sources: `datum-tck-echo` answers one item per thing the request told the
 * provider (`locale`, `form`, `q`: the value is the name, the label what it was, empty when absent), and
 * `datum-tck-fails` fails with an error whose text holds the kit's marker.
 */
function source(context: CaseContext, rest: string, headers: Record<string, string> = {}): Promise<Reply> {
  return context.http.get(context.api(`/data-sources/${rest}`), "visitor", headers);
}

/** What the echo source was told, by name. */
function told(reply: Reply, name: string): string {
  const items = path(reply.json(), "items");
  const item = Array.isArray(items) ? items.find((entry) => textAt(entry, "value") === name) : undefined;
  check(item !== undefined, () => `no item with the value ${JSON.stringify(name)} in ${reply.describe()}`);
  return textAt(item, "label");
}

export const DATA_SOURCES: CapabilityModule = {
  capability: "data-sources",
  probes: [REACHABLE, DATA_SOURCE_ROUTE],
  cases: [
    hostCase({
      id: "DAT-01",
      capability: "data-sources",
      order: 1251,
      oracle: "DataSourcesContract#theOptionsAreItemsInTheAskedLocale",
      expects: `GET <api>/data-sources/${ECHO_SOURCE} with Accept-Language: fr-CA -> 200 {items: [{value, label}]} and the provider's locale is fr-CA; ?locale=fr-CA with Accept-Language: en -> fr-CA; ?locale=%21%21bad with Accept-Language: fr-CA -> 200 and fr-CA; HEAD -> 405 with an Allow header that names GET and not HEAD`,
      async run(context) {
        const negotiated = await source(context, ECHO_SOURCE, { "Accept-Language": "fr-CA" });
        expectStatus(negotiated, 200, "Accept-Language: fr-CA");
        expectEqual(told(negotiated, "locale"), "fr-CA", "the locale of Accept-Language: fr-CA");
        const asked = await source(context, `${ECHO_SOURCE}?locale=fr-CA`, { "Accept-Language": "en" });
        expectStatus(asked, 200, "?locale=fr-CA");
        expectEqual(told(asked, "locale"), "fr-CA", "the locale of ?locale=fr-CA beside Accept-Language: en");
        const unusable = await source(context, `${ECHO_SOURCE}?locale=%21%21bad`, { "Accept-Language": "fr-CA" });
        expectStatus(unusable, 200, "?locale=!!bad");
        expectEqual(told(unusable, "locale"), "fr-CA", "the locale of ?locale=!!bad beside Accept-Language: fr-CA");
        const route = context.api(`/data-sources/${ECHO_SOURCE}`);
        expectHeadRefused(await context.http.send("HEAD", route), route);
      }
    }),
    hostCase({
      id: "DAT-02",
      capability: "data-sources",
      order: 1252,
      oracle: "DataSourcesContract#theFormAndTheOtherParametersReachTheProvider",
      expects: `GET <api>/data-sources/${ECHO_SOURCE}?form=${FORM}&q=on%20the -> 200 and the provider was told the form ${FORM} and q "on the"`,
      async run(context) {
        const reply = await source(context, `${ECHO_SOURCE}?form=${FORM}&q=on%20the`);
        expectStatus(reply, 200);
        expectEqual(told(reply, "form"), FORM, "the form the provider was told");
        expectEqual(told(reply, "q"), "on the", "the q the provider was told");
      }
    }),
    hostCase({
      id: "DAT-03",
      capability: "data-sources",
      order: 1253,
      oracle: "DataSourcesContract#aSourceThatDoesNotExistIs404",
      expects: "GET <api>/data-sources/datum-tck-no-such-source -> 404 data_source.notFound",
      async run(context) {
        const reply = await source(context, "datum-tck-no-such-source");
        expectStatus(reply, 404);
        expectCode(reply, "data_source.notFound");
      }
    }),
    hostCase({
      id: "DAT-04",
      capability: "data-sources",
      order: 1254,
      oracle: "DataSourcesContract#aSourceThatFailsIs503AndSaysNothingOfTheCause",
      expects: `GET <api>/data-sources/${FAILING_SOURCE} -> 503 data_source.unavailable, no Retry-After, nothing of the provider's error`,
      async run(context) {
        const reply = await source(context, FAILING_SOURCE);
        expectStatus(reply, 503);
        expectCode(reply, "data_source.unavailable");
        check(
          reply.header("Retry-After") === undefined,
          () => `only server.busy carries Retry-After: ${reply.describe()}`
        );
        expectNotContains(reply.text(), SOURCE_MARKER, "the reply");
      }
    })
  ]
};
