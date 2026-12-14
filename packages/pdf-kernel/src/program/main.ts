// The bundled program's entry point: install the globals and nothing else.
// eslint-disable-next-line @typescript-eslint/triple-slash-reference -- modules.d.ts holds ambient module declarations, which no import can bring in.
/// <reference path="../types/modules.d.ts" />
import { installProgramGlobals } from "./entry.js";

installProgramGlobals();
