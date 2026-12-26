import { hostCase, type CapabilityModule } from "../case.js";
import { expectJsonEqual, expectStatus } from "../expect.js";
import { form } from "../fixtures.js";
import { path } from "../json.js";
import { CSRF_TOKEN, INSPECT_ROUTE, REACHABLE } from "../preflight.js";

/**
 * INS: the authoring question `POST /inspect` (the Java kit's InspectContract, @Order 1161): the
 * program's answer about a posted definition, as it gave it. The route is an author's: switch it on in a
 * test deployment, or restrict it. How it reads its body is the conventions capability's.
 */
export const INSPECT: CapabilityModule = {
  capability: "inspect",
  probes: [REACHABLE, CSRF_TOKEN, INSPECT_ROUTE],
  cases: [
    hostCase({
      id: "INS-01",
      capability: "inspect",
      order: 1161,
      oracle: "InspectContract#theProgramsAnswerAboutADefinitionIsServedAsItIs",
      expects: "POST <api>/inspect {op: inspect, definition: the fixture form} -> 200 with ok true",
      async run(context) {
        const reply = await context.http.postJson(
          context.api("/inspect"),
          JSON.stringify({ op: "inspect", definition: form() })
        );
        expectStatus(reply, 200);
        expectJsonEqual(path(reply.json(), "ok"), true, "ok");
      }
    })
  ]
};
