// @vitest-environment jsdom
import { afterEach, describe, expect, it } from "vitest";

import { isRendered } from "../../form-engine/builder/web-component/shared/rendered.js";

/** Whether an element is drawn: the answer a lazy dialog asks before it opens. */

const proto = HTMLElement.prototype as { checkVisibility?: () => boolean };
const had = proto.checkVisibility;

afterEach(() => {
  document.body.innerHTML = "";
  if (had) {
    proto.checkVisibility = had;
  } else {
    delete proto.checkVisibility;
  }
});

describe("isRendered", () => {
  it("reads display and hidden on the element and on every element around it, through shadow roots", () => {
    delete proto.checkVisibility;
    const outer = document.createElement("div");
    const host = document.createElement("div");
    const inner = host.attachShadow({ mode: "open" }).appendChild(document.createElement("p"));
    outer.append(host);
    expect(isRendered(inner)).toBe(false);
    document.body.append(outer);
    expect(isRendered(inner)).toBe(true);
    outer.style.display = "none";
    expect(isRendered(inner)).toBe(false);
    outer.style.display = "";
    host.hidden = true;
    expect(isRendered(inner)).toBe(false);
  });

  it("asks the browser when it can answer", () => {
    const element = document.body.appendChild(document.createElement("div"));
    proto.checkVisibility = () => false;
    expect(isRendered(element)).toBe(false);
    proto.checkVisibility = () => true;
    expect(isRendered(element)).toBe(true);
    element.remove();
    expect(isRendered(element)).toBe(false);
  });
});
