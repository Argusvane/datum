/**
 * Helpers shared by the builder editors' stream parsers (the formula editor's FEEL highlighter
 * and the tests editor's). Imported only by those lazy editor chunks.
 */

/**
 * Steps a stream over a quoted string from its opening `quote` to the closing one, a backslash
 * escaping the character after it. A string left open ends at the end of the line.
 */
export function skipString(stream: { next(): string | void; eol(): boolean }, quote: string): void {
  stream.next();
  while (!stream.eol()) {
    const ch = stream.next();
    if (ch === "\\") {
      stream.next();
    } else if (ch === quote) {
      return;
    }
  }
}
