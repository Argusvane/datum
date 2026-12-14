/**
 * What an embedded file is called and what type it declares: an upload's MIME type checked to a
 * valid `type/subtype`, and its file name cleaned of what a reader or a file system would act on.
 */

/** What an embedded file is called when the browser gave its type as nothing usable. */
export const PDF_ATTACHMENT_MIME_FALLBACK = "application/octet-stream";

const MIME_TYPE = /^[A-Za-z0-9][A-Za-z0-9!#$&^_.+-]*\/[A-Za-z0-9!#$&^_.+-]+$/;

/**
 * The MIME type an embedded file's `Subtype` carries: the upload's, lower-cased, or
 * `application/octet-stream` when the browser gave none or something that is not `type/subtype`
 * — PDF/A-3 requires a valid one, and an ordinary reader shows the icon for it.
 */
export function attachmentMimeType(type: unknown): string {
  if (typeof type !== "string") {
    return PDF_ATTACHMENT_MIME_FALLBACK;
  }
  const trimmed = type.trim().toLowerCase();
  return MIME_TYPE.test(trimmed) ? trimmed : PDF_ATTACHMENT_MIME_FALLBACK;
}

/** The longest file name an embedded file carries, extension included. */
const ATTACHMENT_NAME_MAX = 255;
/**
 * Control characters, every invisible direction character (embeddings, overrides, isolates, and
 * the marks U+200E, U+200F and U+061C, which reorder the digits and punctuation beside them) and
 * the characters that hide or pad invisibly (zero-width space, word joiner, byte order mark, soft
 * hyphen, the Hangul fillers, the other invisible format characters): never part of a name a
 * reader should show. U+200C and U+200D (the joiners) stay: real names need them (Persian and
 * Indic scripts, emoji sequences).
 */
const ATTACHMENT_NAME_STRIP =
  // eslint-disable-next-line no-control-regex -- the C0 and C1 controls are among the characters a name drops.
  /[\u0000-\u001F\u007F-\u009F\u00AD\u061C\u115F\u1160\u180E\u200B\u200E\u200F\u2028\u2029\u202A-\u202E\u2060-\u2064\u2066-\u206F\u3164\uFEFF\uFFA0\uD800-\uDFFF]/gu;
/** The characters a file system reads as more than a name: `:` opens a stream on NTFS and macOS, the rest are wildcards and redirects. */
const ATTACHMENT_NAME_RESERVED_CHARS = /[:<>"|?*]/g;
/** The device names Windows opens whatever the extension (`CON.txt`). */
const ATTACHMENT_NAME_DEVICE =
  /^(?:con|prn|aux|nul|conin\$|conout\$|com[1-9\u00B9\u00B2\u00B3]|lpt[1-9\u00B9\u00B2\u00B3])$/i;

/** `text` without the dots and spaces at its end, in one pass from the end. */
function trimTrailingDotsAndSpaces(text: string): string {
  let end = text.length;
  while (end > 0 && (text.charCodeAt(end - 1) === 0x2e || text.charCodeAt(end - 1) === 0x20)) {
    end -= 1;
  }
  return text.slice(0, end);
}

/**
 * A bare, printable file name for an embedded file: no path, no control or hiding characters and
 * no bidi controls (a right-to-left override cannot make `txt.exe` read as another type), the
 * joiners kept, `: < > " | ? *` replaced by `_`, `..` runs collapsed to one dot, no trailing dot
 * or space (also after a cut to length), a Windows device name (`CON`, `nul.txt`, `nul .txt`,
 * `COM1`, `COM¹`, `CONIN$`) prefixed with `_`, at most 255
 * characters with the extension kept, and `file` when nothing is left. Lone surrogates go too, so
 * the name is always well-formed text.
 */
export function sanitizeAttachmentName(name: unknown): string {
  const raw = typeof name === "string" ? name : "";
  let bare = trimTrailingDotsAndSpaces(
    (raw.split(/[\\/]/).pop() ?? "")
      .replace(ATTACHMENT_NAME_STRIP, "")
      .replace(ATTACHMENT_NAME_RESERVED_CHARS, "_")
      .replace(/\.{2,}/g, ".")
      .trim()
  );
  if (bare.length > ATTACHMENT_NAME_MAX) {
    const dot = bare.lastIndexOf(".");
    const extension = dot > 0 && bare.length - dot <= 16 ? bare.slice(dot) : "";
    // The cut may end on half a pair, a dot or a space: none may be left at the end of the stem.
    bare =
      trimTrailingDotsAndSpaces(bare.slice(0, ATTACHMENT_NAME_MAX - extension.length).replace(/[\uD800-\uDBFF]$/, "")) +
      extension;
  }
  if (bare === "") {
    return "file";
  }
  const firstDot = bare.indexOf(".");
  // Windows drops the spaces and dots before the extension, so `nul .txt` opens the device too.
  return ATTACHMENT_NAME_DEVICE.test(trimTrailingDotsAndSpaces(firstDot < 0 ? bare : bare.slice(0, firstDot)))
    ? "_" + bare
    : bare;
}
