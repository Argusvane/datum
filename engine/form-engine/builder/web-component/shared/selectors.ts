/**
 * Selectors the builder's panels and surfaces build from values at run time: an id, a key or a
 * typed name put between the quotes of an attribute selector to find an element again after a
 * repaint. One escaper serves them all, so every caller quotes the same characters the same way.
 */

/**
 * `value` made safe to stand between double quotes in an attribute selector (`[name="…"]`): a
 * double quote and a backslash are backslash-escaped, and every control character (U+0000 to
 * U+001F and U+007F) is written as a CSS hex escape followed by a space, so a line feed becomes
 * `\a `. A raw line break would end the CSS string and make `querySelector` throw.
 *
 * `CSS.escape` is not used: the test DOM (jsdom) does not have it, and it escapes for an
 * identifier, not for a quoted string.
 */
export function cssAttrValue(value: string): string {
  let quoted = "";
  for (const character of value) {
    const code = character.charCodeAt(0);
    if (character === '"' || character === "\\") {
      quoted += `\\${character}`;
    } else if (code <= 0x1f || code === 0x7f) {
      quoted += `\\${code.toString(16)} `;
    } else {
      quoted += character;
    }
  }
  return quoted;
}

/** `[name="value"]`, the value quoted with {@link cssAttrValue}. */
export function attrSelector(name: string, value: string): string {
  return `[${name}="${cssAttrValue(value)}"]`;
}
