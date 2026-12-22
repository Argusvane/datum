/**
 * Whether an upload may be embedded: its claimed type, its file name's extension and its bytes
 * read for a program's header, a script's shebang, an HTML page, or SVG and XML that carry active
 * content.
 */
import { base64ToBytes } from "../../core/schema/file-upload.js";
import { kernelBase64DecodedLength } from "../../validation/wasm/kernel/field-constraints.js";
import { sanitizeAttachmentName } from "./pdf-attachment-names.js";

/** Types a reader opens as a program or as active content: refused whatever the bytes. */
const REFUSED_MIME =
  /^(?:application\/(?:x-msdownload|x-msdos-program|x-dosexec|x-executable|x-elf|x-mach-binary|x-sharedlib|x-sh|x-shellscript|x-csh|x-bat|x-msi|x-ms-installer|vnd\.microsoft\.portable-executable|java-archive|x-java-archive|javascript|x-javascript|ecmascript|x-ecmascript|x-vbs|x-vbscript|x-msdos-batch|xhtml\+xml|hta|x-hta|x-powershell)|text\/(?:html|javascript|x-javascript|ecmascript|vbscript|x-vbscript|x-shellscript|x-sh))$/;

/**
 * File extensions a reader's system opens as a program, a script or a web page: refused whatever
 * the claimed type and the bytes. An `.svg` is not among them: it is judged by the script it
 * carries; a compressed `.svgz` cannot be read for script, so it is refused.
 */
const REFUSED_EXTENSION =
  /\.(?:exe|dll|msi|msp|com|scr|pif|cpl|bat|cmd|ps1|psm1|psd1|vbs|vbe|js|jse|mjs|cjs|wsf|wsh|wsc|hta|lnk|reg|jar|jnlp|sh|html|htm|xhtml|xht|shtml|shtm|mht|mhtml|svgz|chm|url|website|desktop|command|scf|appref-ms|application|gadget|msc|inf|xll|docm|dotm|xlsm|xltm|xlam|pptm|potm|ppsm|ppam|py|pyw|webarchive|iso|img|vhd|vhdx|appx|appxbundle|msix|msixbundle|settingcontent-ms|library-ms|search-ms)$/i;

/** How many leading bytes the binary-header sniff reads. */
const SNIFF_BYTES = 65536;
/** How many bytes of a markup-looking upload the HTML / SVG scan reads (it scans the whole file up to this). */
const MARKUP_SCAN_BYTES = 16 * 1024 * 1024;

/** The media type a claim names: parameters (`; charset=utf-8`) dropped, whitespace and controls removed, lower-cased. */
export function claimedMediaType(claimed: unknown): string {
  if (typeof claimed !== "string") {
    return "";
  }
  const semicolon = claimed.indexOf(";");
  // Every space and invisible character goes, as `attachmentMimeType`'s trim drops them: a type
  // padded with a no-break space or a byte order mark is still the type it names.
  return (
    (semicolon < 0 ? claimed : claimed.slice(0, semicolon))
      // eslint-disable-next-line no-control-regex -- the control characters are among what the trim drops.
      .replace(/[\u0000-\u0020\u007f-\u00a0\u00ad\s\u180e\u200b-\u200f\u2028-\u202e\u2060-\u206f\ufeff]/gu, "")
      .toLowerCase()
  );
}

/** HTML elements a document may open with (a lead of one of these is a page, whatever the claim). */
const HTML_LEAD =
  /^<(?:!doctype\s+html|(?:html|head|body|script|noscript|template|iframe|frame|frameset|noframes|meta|link|base|basefont|style|title|div|span|p|a|img|picture|table|caption|thead|tbody|tfoot|tr|td|th|colgroup|form|input|button|select|optgroup|textarea|fieldset|legend|dialog|object|embed|applet|param|canvas|video|audio|source|details|summary|marquee|blink|center|font|big|small|tt|strike|s|em|strong|code|pre|kbd|samp|var|dfn|abbr|acronym|cite|q|sub|sup|mark|ins|del|bdi|bdo|ruby|rt|rp|wbr|nobr|xmp|plaintext|listing|isindex|keygen|bgsound|blockquote|figure|figcaption|section|main|article|aside|nav|header|footer|hgroup|h[1-6]|ul|ol|li|dl|dt|dd|br|hr|b|i|u)(?=[\s/>]))/;
const SVG_ROOT = /^<(?:[a-z][\w.-]*:)?svg(?=[\s/>])/;
const JAVASCRIPT_URL = new RegExp(
  "^[\\u0000-\\u0020]*" + "javascript".split("").join("[\\u0000-\\u0020]*") + "[\\u0000-\\u0020]*:"
);

/** The characters of a byte run as text: UTF-16 when it has a byte order mark or reads as ASCII widened, else one char per byte (NUL as a space). */
function sniffText(bytes: Uint8Array): string {
  let utf16: "le" | "be" | undefined;
  let from = 0;
  if (bytes[0] === 0xff && bytes[1] === 0xfe) {
    utf16 = "le";
    from = 2;
  } else if (bytes[0] === 0xfe && bytes[1] === 0xff) {
    utf16 = "be";
    from = 2;
  } else if (bytes.length >= 4 && bytes[0] !== 0 && bytes[1] === 0 && bytes[2] !== 0 && bytes[3] === 0) {
    utf16 = "le";
  } else if (bytes.length >= 4 && bytes[0] === 0 && bytes[1] !== 0 && bytes[2] === 0 && bytes[3] !== 0) {
    utf16 = "be";
  }
  const units: number[] = [];
  const parts: string[] = [];
  const flush = (): void => {
    if (units.length > 0) {
      parts.push(String.fromCharCode.apply(null, units));
      units.length = 0;
    }
  };
  if (utf16 === undefined) {
    for (let i = 0; i < bytes.length; i += 1) {
      units.push(bytes[i] === 0 ? 32 : bytes[i]!);
      if (units.length >= 4096) {
        flush();
      }
    }
  } else {
    for (let i = from; i + 1 < bytes.length; i += 2) {
      const unit = utf16 === "le" ? bytes[i]! | (bytes[i + 1]! << 8) : (bytes[i]! << 8) | bytes[i + 1]!;
      units.push(unit === 0 ? 32 : unit);
      if (units.length >= 4096) {
        flush();
      }
    }
  }
  flush();
  return parts.join("");
}

/** Numeric and the few named character references a browser decodes in an attribute value. */
function decodeReferences(value: string): string {
  if (value.indexOf("&") < 0) {
    return value;
  }
  const named: Record<string, string> = {
    colon: ":",
    tab: "\t",
    newline: "\n",
    amp: "&",
    lt: "<",
    gt: ">",
    quot: '"',
    apos: "'"
  };
  return value
    .replace(/&#x([0-9a-f]{1,6});?/gi, (_m, hex: string) => String.fromCodePoint(Math.min(parseInt(hex, 16), 0x10ffff)))
    .replace(/&#(\d{1,7});?/g, (_m, dec: string) => String.fromCodePoint(Math.min(parseInt(dec, 10), 0x10ffff)))
    .replace(/&([a-z]+);/gi, (match, name: string) => named[name.toLowerCase()] ?? match);
}

/** The first thing in an SVG document that runs script, or `undefined`: scripts, foreignObject, `on*` handlers and `javascript:` values, over the whole file. */
function svgScript(text: string, from: number): string | undefined {
  const n = text.length;
  let i = from;
  while (i < n) {
    const open = text.indexOf("<", i);
    if (open < 0) {
      return undefined;
    }
    if (text.startsWith("<!--", open)) {
      const end = text.indexOf("-->", open + 4);
      i = end < 0 ? n : end + 3;
      continue;
    }
    if (text.startsWith("<![CDATA[", open)) {
      const end = text.indexOf("]]>", open + 9);
      i = end < 0 ? n : end + 3;
      continue;
    }
    let j = open + 1;
    if (text.charAt(j) === "/" || text.charAt(j) === "?" || text.charAt(j) === "!") {
      const end = text.indexOf(">", j);
      i = end < 0 ? n : end + 1;
      continue;
    }
    const nameStart = j;
    while (j < n && !/[\s/>]/.test(text.charAt(j))) {
      j += 1;
    }
    const element = text.slice(nameStart, j).toLowerCase();
    const local = element.slice(element.lastIndexOf(":") + 1);
    if (local === "script" || local === "foreignobject") {
      return "its bytes are an SVG that carries script";
    }
    // The attributes: name, optional `=` and a quoted or bare value, until the tag's `>`.
    for (;;) {
      while (j < n && /[\s/]/.test(text.charAt(j))) {
        j += 1;
      }
      if (j >= n || text.charAt(j) === ">") {
        break;
      }
      const attrStart = j;
      while (j < n && !/[\s=/>]/.test(text.charAt(j))) {
        j += 1;
      }
      const attribute = text.slice(attrStart, j).toLowerCase();
      while (j < n && /\s/.test(text.charAt(j))) {
        j += 1;
      }
      let value = "";
      if (text.charAt(j) === "=") {
        j += 1;
        while (j < n && /\s/.test(text.charAt(j))) {
          j += 1;
        }
        const quote = text.charAt(j);
        if (quote === '"' || quote === "'") {
          const end = text.indexOf(quote, j + 1);
          value = text.slice(j + 1, end < 0 ? n : end);
          j = end < 0 ? n : end + 1;
        } else {
          const valueStart = j;
          while (j < n && !/[\s>]/.test(text.charAt(j))) {
            j += 1;
          }
          value = text.slice(valueStart, j);
        }
      } else if (j === attrStart) {
        j += 1;
      }
      if (/^on[a-z]+$/.test(attribute) || JAVASCRIPT_URL.test(decodeReferences(value))) {
        return "its bytes are an SVG that carries script";
      }
    }
    i = j + 1;
  }
  return undefined;
}

/** The XHTML namespace: an element in it is HTML whatever its prefix, and whatever the root says. */
const XHTML_NAMESPACE = "www.w3.org/1999/xhtml";
/** The SVG namespace: an element in it can run script anywhere in an XML document. */
const SVG_NAMESPACE = "w3.org/2000/svg";

/**
 * Why a markup document (decoded text) must not be embedded: HTML by its opening tag, an internal
 * DTD subset that declares entities (an entity can hold the markup or the `javascript:` the scan
 * would otherwise see), XHTML-namespaced markup under any prefix or root, or SVG carrying script.
 */
function markupRefusal(text: string): string | undefined {
  let pos = 0;
  const n = text.length;
  const space = /\s+/y;
  for (let guard = 0; guard < 100000; guard += 1) {
    space.lastIndex = pos;
    if (space.test(text)) {
      pos = space.lastIndex;
    }
    if (text.startsWith("<?", pos)) {
      const end = text.indexOf("?>", pos + 2);
      if (end < 0) {
        return undefined;
      }
      pos = end + 2;
    } else if (text.startsWith("<!--", pos)) {
      const end = text.indexOf("-->", pos + 4);
      if (end < 0) {
        return undefined;
      }
      pos = end + 3;
    } else if (/^<!doctype\s+(?!html)/i.test(text.slice(pos, pos + 64))) {
      let end = text.indexOf(">", pos);
      const bracket = text.indexOf("[", pos);
      if (bracket >= 0 && (end < 0 || bracket < end)) {
        if (/<!(?:entity|attlist)[\s>]/i.test(text.slice(bracket))) {
          return "its bytes are XML whose document type declares entities or attributes";
        }
        const close = text.indexOf("]", bracket);
        end = close < 0 ? -1 : text.indexOf(">", close);
      }
      if (end < 0) {
        return undefined;
      }
      pos = end + 1;
    } else {
      break;
    }
  }
  if (pos >= n) {
    return undefined;
  }
  const lead = text.slice(pos, pos + 512).toLowerCase();
  if (HTML_LEAD.test(lead)) {
    return "its bytes are an HTML document";
  }
  if (!/^<[a-z_]/.test(lead)) {
    return undefined;
  }
  // A namespace is an attribute value, which may be written with character references.
  const lower = decodeReferences(text).toLowerCase();
  if (lower.indexOf(XHTML_NAMESPACE) >= 0) {
    return "its bytes are markup in the XHTML namespace";
  }
  if (SVG_ROOT.test(lead) || lower.indexOf(SVG_NAMESPACE) >= 0) {
    return svgScript(text.toLowerCase(), pos);
  }
  return undefined;
}

/**
 * Why an attachment must not be embedded, or `undefined` when it may be: its claimed type (the
 * media type alone, parameters dropped) is a program or active content (executables, scripts,
 * HTML), or its bytes say so whatever it claims — a PE (MZ with the `PE\0\0` header where the DOS
 * header points), an ELF, Mach-O or Java class header, a shebang naming a path, a document that
 * opens with an HTML element (after a byte order mark, XML prolog or comments; UTF-16 read), an
 * SVG carrying script anywhere in the file, XML in the XHTML namespace under any prefix, XML whose
 * internal DTD subset declares entities — or its file name ends in a program's, a script's or a web
 * page's extension ({@link REFUSED_EXTENSION}). Prose that merely mentions tags is not HTML. `data`
 * is the inline base64 when there is some; `name` the file name the reader would save it under.
 */
export function refusedAttachmentType(claimed: unknown, data?: string, name?: unknown): string | undefined {
  const type = claimedMediaType(claimed);
  if (REFUSED_MIME.test(type)) {
    return `its type ${type} is executable or active content`;
  }
  if (name !== undefined) {
    const extension = REFUSED_EXTENSION.exec(sanitizeAttachmentName(name));
    if (extension) {
      return `its name ends in ${extension[0].toLowerCase()}, which opens as a program, a script or a web page`;
    }
  }
  if (typeof data !== "string" || data === "") {
    return undefined;
  }
  let head: Uint8Array;
  try {
    head = base64ToBytes(data.slice(0, Math.ceil(SNIFF_BYTES / 3) * 4));
  } catch {
    return undefined;
  }
  const at = (i: number): number => head[i] ?? -1;
  if (at(0) === 0x4d && at(1) === 0x5a && head.length >= 0x40) {
    // The DOS header's e_lfanew (offset 0x3C) points at "PE\0\0"; a text that merely starts "MZ" points nowhere.
    const lfanew = (at(0x3c) | (at(0x3d) << 8) | (at(0x3e) << 16) | (at(0x3f) << 24)) >>> 0;
    const total = kernelBase64DecodedLength(data);
    // A "tiny PE" points inside the DOS header itself (e_lfanew 4): any place in the file counts.
    if (lfanew + 4 <= total) {
      if (
        (lfanew >= 0x40 && lfanew + 4 > head.length) ||
        (at(lfanew) === 0x50 && at(lfanew + 1) === 0x45 && at(lfanew + 2) === 0 && at(lfanew + 3) === 0)
      ) {
        return "its bytes are a Windows executable";
      }
    }
  }
  if (at(0) === 0x7f && at(1) === 0x45 && at(2) === 0x4c && at(3) === 0x46) {
    return "its bytes are an ELF executable";
  }
  const magic = ((at(0) << 24) | (at(1) << 16) | (at(2) << 8) | at(3)) >>> 0;
  if ([0xfeedface, 0xfeedfacf, 0xcefaedfe, 0xcffaedfe, 0xcafebabe].includes(magic)) {
    return "its bytes are a Mach-O or Java class executable";
  }
  if (at(0) === 0x23 && at(1) === 0x21) {
    let line = "";
    for (let i = 2; i < Math.min(head.length, 256) && head[i] !== 10 && head[i] !== 13; i += 1) {
      line += String.fromCharCode(head[i]!);
    }
    if (/^[ \t]*\/\S/.test(line)) {
      return "its bytes are a script (shebang)";
    }
  }
  // Markup: look at the document opening only when the first thing is a tag (UTF-16 and a byte order mark read through).
  const probe = sniffText(head.subarray(0, 64));
  if (!/^[\sï»¿\ufeff]*</.test(probe)) {
    return undefined;
  }
  let bytes = head;
  if (kernelBase64DecodedLength(data) > head.length) {
    try {
      bytes = base64ToBytes(data.slice(0, Math.ceil(MARKUP_SCAN_BYTES / 3) * 4));
    } catch {
      return undefined;
    }
  }
  return markupRefusal(sniffText(bytes).replace(/^[ï»¿]{3}/, ""));
}
