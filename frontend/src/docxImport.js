import JSZip from "jszip";
import mammoth from "mammoth";

// Lazy-loaded DOCX → HTML conversion (mammoth, BSD-2-Clause).
// Policy: w:ins content is kept, w:del content is dropped (mammoth default),
// so tracked suggestions import as their final accepted text.

export const MAX_DOCX_COMPRESSED_BYTES = 25 * 1024 * 1024;
export const MAX_DOCX_ENTRIES = 1_000;
export const MAX_DOCX_UNCOMPRESSED_BYTES = 100 * 1024 * 1024;
export const MAX_DOCX_XML_BYTES = 20 * 1024 * 1024;
export const MAX_DOCX_XML_DEPTH = 256;
export const MAX_DOCX_IMAGE_BYTES = 25 * 1024 * 1024;

const ZIP_EOCD_SIG = [0x50, 0x4b, 0x05, 0x06];
const ZIP_EOCD_MIN_SIZE = 22;
const ZIP_EOCD_MAX_SEARCH = 65_557;

const PNG_SIG = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a];
const JPEG_SIG = [0xff, 0xd8, 0xff];
const GIF_SIG = [0x47, 0x49, 0x46, 0x38];
const BMP_SIG = [0x42, 0x4d];
const WEBP_SIG = [0x52, 0x49, 0x46, 0x46]; // "RIFF" ... "WEBP"

function hasSignature(bytes, offset, sig) {
  for (let i = 0; i < sig.length; i += 1) {
    if (bytes[offset + i] !== sig[i]) return false;
  }
  return true;
}

// Check the End-of-Central-Directory record before JSZip builds entry objects.
// If no EOCD exists, defer to JSZip so non-ZIP error messaging stays unchanged.
function assertZipEocdEntryCount(bytes) {
  if (bytes.length < ZIP_EOCD_MIN_SIZE) return;
  const stop = Math.max(0, bytes.length - ZIP_EOCD_MAX_SEARCH);
  for (let pos = bytes.length - ZIP_EOCD_MIN_SIZE; pos >= stop; pos -= 1) {
    if (!hasSignature(bytes, pos, ZIP_EOCD_SIG)) continue;
    const view = new DataView(bytes.buffer, bytes.byteOffset + pos, ZIP_EOCD_MIN_SIZE);
    const commentLength = view.getUint16(20, true);
    if (pos + ZIP_EOCD_MIN_SIZE + commentLength !== bytes.length) continue;
    const totalEntries = view.getUint16(10, true);
    if (totalEntries === 0xffff || totalEntries > MAX_DOCX_ENTRIES) {
      throw new Error(
        `DOCX archive contains too many entries (limit: ${MAX_DOCX_ENTRIES}).`,
      );
    }
    return;
  }
}

export function createXmlDepthScanner(maxDepth) {
  let decoder = null;
  let bomLead = null;
  let pending = "";
  let depth = 0;
  let inComment = false;
  let inCdata = false;
  let inPI = false;
  let inDeclaration = false;
  let declarationBrackets = 0;
  let inTag = false;
  let isClosing = false;
  let quote = "";
  let lastNonSpace = "";

  function scanText(chunkText, isFinal) {
    const text = pending + chunkText;
    pending = "";
    let i = 0;
    while (i < text.length) {
      if (inComment) {
        const end = text.indexOf("-->", i);
        if (end === -1) {
          if (!isFinal) {
            pending = text.slice(Math.max(i, text.length - 2));
          }
          return;
        }
        inComment = false;
        i = end + 3;
        continue;
      }

      if (inCdata) {
        const end = text.indexOf("]]>", i);
        if (end === -1) {
          if (!isFinal) {
            pending = text.slice(Math.max(i, text.length - 2));
          }
          return;
        }
        inCdata = false;
        i = end + 3;
        continue;
      }

      if (inPI) {
        const end = text.indexOf("?>", i);
        if (end === -1) {
          if (!isFinal) {
            pending = text.slice(Math.max(i, text.length - 1));
          }
          return;
        }
        inPI = false;
        i = end + 2;
        continue;
      }

      if (inDeclaration) {
        const ch = text[i];
        if (!quote && ch === "<") {
          // Hold back short tails so <!-- and <? split across chunks stay intact.
          if (!isFinal && text.length - i < 4) {
            pending = text.slice(i);
            return;
          }
          if (text.startsWith("<!--", i)) {
            inComment = true;
            i += 4;
            continue;
          }
          if (text.startsWith("<?", i)) {
            inPI = true;
            i += 2;
            continue;
          }
        }
        if (quote) {
          if (ch === quote) quote = "";
        } else if (ch === '"' || ch === "'") {
          quote = ch;
        } else if (ch === "[") {
          declarationBrackets += 1;
        } else if (ch === "]" && declarationBrackets > 0) {
          declarationBrackets -= 1;
        } else if (ch === ">" && declarationBrackets === 0) {
          inDeclaration = false;
        }
        i += 1;
        continue;
      }

      if (inTag) {
        const ch = text[i];
        if (quote) {
          if (ch === quote) quote = "";
        } else if (ch === '"' || ch === "'") {
          quote = ch;
        } else if (ch === ">") {
          if (isClosing) {
            if (depth > 0) depth -= 1;
          } else if (lastNonSpace !== "/") {
            depth += 1;
            if (depth > maxDepth) {
              throw new Error(
                `DOCX XML nesting exceeds safe depth limit (${maxDepth}).`,
              );
            }
          }
          inTag = false;
          isClosing = false;
          lastNonSpace = "";
        } else if (ch !== " " && ch !== "\t" && ch !== "\n" && ch !== "\r") {
          lastNonSpace = ch;
        }
        i += 1;
        continue;
      }

      const lt = text.indexOf("<", i);
      if (lt === -1) return;
      // Hold back short tails so multi-character tokens split across chunks stay intact.
      if (!isFinal && text.length - lt < 9) {
        pending = text.slice(lt);
        return;
      }
      if (text.startsWith("<!--", lt)) {
        inComment = true;
        i = lt + 4;
      } else if (text.startsWith("<![CDATA[", lt)) {
        inCdata = true;
        i = lt + 9;
      } else if (text.startsWith("<?", lt)) {
        inPI = true;
        i = lt + 2;
      } else if (text.startsWith("<!", lt)) {
        inDeclaration = true;
        declarationBrackets = 0;
        quote = "";
        i = lt + 2;
      } else if (text.startsWith("</", lt)) {
        inTag = true;
        isClosing = true;
        quote = "";
        lastNonSpace = "";
        i = lt + 2;
      } else {
        inTag = true;
        isClosing = false;
        quote = "";
        lastNonSpace = "";
        i = lt + 1;
      }
    }
  }

  return {
    push(chunk) {
      if (chunk.length === 0) return;
      let data = chunk;
      if (!decoder) {
        if (bomLead !== null) {
          const merged = new Uint8Array(bomLead.length + data.length);
          merged.set(bomLead, 0);
          merged.set(data, bomLead.length);
          data = merged;
          bomLead = null;
        }
        if (data.length === 1) {
          bomLead = data.slice();
          return;
        }
        let encoding = "utf-8";
        if (data.length >= 2) {
          if (data[0] === 0xff && data[1] === 0xfe) encoding = "utf-16le";
          else if (data[0] === 0xfe && data[1] === 0xff) encoding = "utf-16be";
        }
        decoder = new TextDecoder(encoding);
      }
      if (data.length > 0) {
        scanText(decoder.decode(data, { stream: true }), false);
      }
    },
    finish() {
      if (!decoder) {
        if (bomLead !== null) {
          decoder = new TextDecoder("utf-8");
          scanText(decoder.decode(bomLead, { stream: false }), true);
          bomLead = null;
        }
        return;
      }
      scanText(decoder.decode(new Uint8Array(), { stream: false }), true);
    },
  };
}

function decodeXmlBytes(bytes) {
  let encoding = "utf-8";
  if (bytes.length >= 2) {
    if (bytes[0] === 0xff && bytes[1] === 0xfe) encoding = "utf-16le";
    else if (bytes[0] === 0xfe && bytes[1] === 0xff) encoding = "utf-16be";
  }
  return new TextDecoder(encoding).decode(bytes);
}

function parseXmlStrict(xmlText, entryName) {
  const doc = new DOMParser().parseFromString(xmlText, "application/xml");
  if (
    doc.getElementsByTagName("parsererror").length > 0 ||
    doc.getElementsByTagNameNS("*", "parsererror").length > 0
  ) {
    throw new Error(`Malformed XML in DOCX metadata part: ${entryName}`);
  }
  return doc;
}

function isXmlContentType(value) {
  return /(?:^|\/|\+)xml(?:\s*;|$)/i.test(String(value || "").trim());
}

function normalizeArchivePath(rawPath, { baseDir = "", stripFragment = false } = {}) {
  let value = String(rawPath ?? "").trim().replace(/\\/g, "/");
  if (stripFragment) {
    value = value.split("#")[0];
  }
  if (!value) return null;

  let decoded;
  try {
    decoded = decodeURIComponent(value);
  } catch {
    return null;
  }
  // Convert %5c (decoded backslashes) to POSIX separators before resolving segments.
  decoded = decoded.replace(/\\/g, "/");

  const combined = decoded.startsWith("/")
    ? decoded.slice(1)
    : `${baseDir}${decoded}`;
  const parts = [];
  for (const segment of combined.split("/")) {
    if (!segment || segment === ".") continue;
    if (segment === "..") {
      if (parts.length === 0) return null;
      parts.pop();
    } else {
      parts.push(segment);
    }
  }
  return parts.length > 0 ? parts.join("/").toLowerCase() : null;
}

function resolveOoxmlTarget(relsEntryName, rawTarget) {
  const normalizedRels = normalizeArchivePath(relsEntryName) || "";
  const relsMarker = normalizedRels.lastIndexOf("/_rels/");
  const baseDir =
    relsMarker !== -1 ? normalizedRels.slice(0, relsMarker + 1) : "";
  return normalizeArchivePath(rawTarget, { baseDir, stripFragment: true });
}

function inspectEntryStream(
  entry,
  { maxEntryBytes, remainingTotal, scanXml, isMedia, collectBytes = false },
) {
  return new Promise((resolve, reject) => {
    const stream = entry.internalStream("uint8array");
    const scanner = scanXml ? createXmlDepthScanner(MAX_DOCX_XML_DEPTH) : null;
    const chunks = collectBytes ? [] : null;
    let entryBytes = 0;
    let settled = false;

    function fail(err) {
      if (settled) return;
      settled = true;
      if (typeof stream.pause === "function") {
        stream.pause();
      }
      reject(err);
    }

    stream
      .on("data", (chunk) => {
        if (settled) return;
        entryBytes += chunk.byteLength;
        if (entryBytes > remainingTotal) {
          fail(
            new Error(
              "DOCX archive exceeds the maximum uncompressed size limit.",
            ),
          );
          return;
        }
        if (entryBytes > maxEntryBytes) {
          fail(
            new Error(
              scanXml
                ? "DOCX XML entry exceeds the safe size limit."
                : isMedia
                  ? "DOCX embedded images exceed the 25 MB import limit."
                  : "DOCX entry exceeds the safe size limit.",
            ),
          );
          return;
        }
        if (scanner) {
          try {
            scanner.push(chunk);
          } catch (err) {
            fail(err);
            return;
          }
        }
        if (chunks) chunks.push(chunk);
      })
      .on("error", (err) => {
        fail(err);
      })
      .on("end", () => {
        if (settled) return;
        if (scanner) {
          try {
            scanner.finish();
          } catch (err) {
            fail(err);
            return;
          }
        }
        let bytes = null;
        if (chunks) {
          bytes = new Uint8Array(entryBytes);
          let offset = 0;
          for (const chunk of chunks) {
            bytes.set(chunk, offset);
            offset += chunk.byteLength;
          }
        }
        settled = true;
        resolve({ entryBytes, bytes });
      })
      .resume();
  });
}

function collectXmlTargetsFromMetadata(contentTypesTexts, relsEntries) {
  const xmlExtensions = new Set();
  const xmlTargetPaths = new Set();

  for (const { name, text } of contentTypesTexts) {
    const doc = parseXmlStrict(text, name);
    for (const el of doc.getElementsByTagNameNS("*", "Default")) {
      const ext = (el.getAttribute("Extension") || "")
        .trim()
        .replace(/^\.+/, "")
        .toLowerCase();
      if (ext && isXmlContentType(el.getAttribute("ContentType"))) {
        xmlExtensions.add(ext);
      }
    }
    for (const el of doc.getElementsByTagNameNS("*", "Override")) {
      const partName = normalizeArchivePath(el.getAttribute("PartName"));
      if (partName && isXmlContentType(el.getAttribute("ContentType"))) {
        xmlTargetPaths.add(partName);
      }
    }
  }

  for (const { name, text } of relsEntries) {
    const doc = parseXmlStrict(text, name);
    for (const rel of doc.getElementsByTagNameNS("*", "Relationship")) {
      const mode = (rel.getAttribute("TargetMode") || "").trim().toLowerCase();
      if (mode === "external") continue;
      const type = (rel.getAttribute("Type") || "").trim().toLowerCase();
      if (type.endsWith("/image")) continue;
      const resolved = resolveOoxmlTarget(name, rel.getAttribute("Target"));
      if (resolved) xmlTargetPaths.add(resolved);
    }
  }

  return { xmlExtensions, xmlTargetPaths };
}

function isXmlExtensionMatch(normalizedPath, xmlExtensions) {
  for (const ext of xmlExtensions) {
    if (normalizedPath.endsWith(`.${ext}`)) return true;
  }
  return false;
}

async function inspectDocxArchive(arrayBuffer) {
  const byteLength = Number(arrayBuffer?.byteLength);
  if (!Number.isFinite(byteLength) || byteLength > MAX_DOCX_COMPRESSED_BYTES) {
    throw new Error("This .docx file exceeds the 25 MB import limit.");
  }

  assertZipEocdEntryCount(new Uint8Array(arrayBuffer));
  const zip = await JSZip.loadAsync(arrayBuffer);
  const entries = Object.values(zip.files);
  if (entries.length > MAX_DOCX_ENTRIES) {
    throw new Error(
      `DOCX archive contains too many entries (limit: ${MAX_DOCX_ENTRIES}).`,
    );
  }

  let declaredTotal = 0;
  for (const entry of entries) {
    if (entry.dir) continue;
    const declaredSize = Number(entry._data?.uncompressedSize);
    if (!Number.isFinite(declaredSize) || declaredSize < 0) continue;
    const normalized =
      normalizeArchivePath(entry.name) ||
      entry.name.replace(/\\/g, "/").toLowerCase();
    if (
      (normalized.endsWith(".xml") || normalized.endsWith(".rels")) &&
      declaredSize > MAX_DOCX_XML_BYTES
    ) {
      throw new Error("DOCX XML entry exceeds the safe size limit.");
    }
    declaredTotal += declaredSize;
    if (declaredTotal > MAX_DOCX_UNCOMPRESSED_BYTES) {
      throw new Error(
        "DOCX archive exceeds the maximum uncompressed size limit.",
      );
    }
  }

  let totalUncompressedBytes = 0;
  let totalImageBytes = 0;
  const inspected = new Set();
  const contentTypesTexts = [];
  const relsEntries = [];

  // Pass 1: inspect known .xml and .rels parts and collect metadata XML.
  for (const entry of entries) {
    if (entry.dir) continue;
    const normalized =
      normalizeArchivePath(entry.name) ||
      entry.name.replace(/\\/g, "/").toLowerCase();
    const isContentTypes = normalized === "[content_types].xml";
    const isRels = normalized.endsWith(".rels");
    if (!normalized.endsWith(".xml") && !isRels) continue;

    const remainingTotal = MAX_DOCX_UNCOMPRESSED_BYTES - totalUncompressedBytes;
    const maxEntryBytes = Math.min(MAX_DOCX_XML_BYTES, remainingTotal);
    const { entryBytes, bytes } = await inspectEntryStream(entry, {
      maxEntryBytes,
      remainingTotal,
      scanXml: true,
      isMedia: false,
      collectBytes: isContentTypes || isRels,
    });
    inspected.add(entry.name);
    totalUncompressedBytes += entryBytes;
    if (isContentTypes && bytes) {
      contentTypesTexts.push({ name: entry.name, text: decodeXmlBytes(bytes) });
    } else if (isRels && bytes) {
      relsEntries.push({ name: entry.name, text: decodeXmlBytes(bytes) });
    }
  }

  const { xmlExtensions, xmlTargetPaths } = collectXmlTargetsFromMetadata(
    contentTypesTexts,
    relsEntries,
  );

  // Pass 2: inspect remaining entries, applying XML caps to metadata targets.
  for (const entry of entries) {
    if (entry.dir || inspected.has(entry.name)) continue;
    const normalized =
      normalizeArchivePath(entry.name) ||
      entry.name.replace(/\\/g, "/").toLowerCase();
    const scanXml =
      xmlTargetPaths.has(normalized) ||
      isXmlExtensionMatch(normalized, xmlExtensions);
    const declaredSize = Number(entry._data?.uncompressedSize);
    if (
      scanXml &&
      Number.isFinite(declaredSize) &&
      declaredSize > MAX_DOCX_XML_BYTES
    ) {
      throw new Error("DOCX XML entry exceeds the safe size limit.");
    }
    const isMedia = normalized.startsWith("word/media/");
    const remainingTotal = MAX_DOCX_UNCOMPRESSED_BYTES - totalUncompressedBytes;
    const maxEntryBytes = scanXml
      ? Math.min(MAX_DOCX_XML_BYTES, remainingTotal)
      : isMedia
        ? Math.min(MAX_DOCX_IMAGE_BYTES - totalImageBytes, remainingTotal)
        : remainingTotal;

    const { entryBytes } = await inspectEntryStream(entry, {
      maxEntryBytes,
      remainingTotal,
      scanXml,
      isMedia,
    });

    totalUncompressedBytes += entryBytes;
    if (isMedia) {
      totalImageBytes += entryBytes;
      if (totalImageBytes > MAX_DOCX_IMAGE_BYTES) {
        throw new Error(
          "DOCX embedded images exceed the 25 MB import limit.",
        );
      }
    }
  }
}

function estimateBase64DecodedBytes(base64) {
  const len = base64.length;
  if (len === 0) return 0;
  let padding = 0;
  if (base64[len - 1] === "=") padding += 1;
  if (len >= 2 && base64[len - 2] === "=") padding += 1;
  return Math.max(0, Math.floor((len * 3) / 4) - padding);
}

// Browsers cannot render EMF/WMF (Word's vector fallback pair) and mammoth
// resolves unknown extensions to a null content type, so trust the bytes,
// not the docx's declared content types.
function sniffImageMime(bytes) {
  if (bytes.length >= 8 && hasSignature(bytes, 0, PNG_SIG)) return "image/png";
  if (bytes.length >= 3 && hasSignature(bytes, 0, JPEG_SIG))
    return "image/jpeg";
  if (
    bytes.length >= 6 &&
    hasSignature(bytes, 0, GIF_SIG) &&
    (bytes[4] === 0x37 || bytes[4] === 0x39) &&
    bytes[5] === 0x61
  ) {
    return "image/gif";
  }
  if (
    bytes.length >= 12 &&
    hasSignature(bytes, 0, WEBP_SIG) &&
    hasSignature(bytes, 8, [0x57, 0x45, 0x42, 0x50])
  ) {
    return "image/webp";
  }
  if (bytes.length >= 2 && hasSignature(bytes, 0, BMP_SIG)) return "image/bmp";
  return null;
}

function sniffImageMimeFromBase64(base64) {
  // 16 base64 chars decode to 12 bytes, covering every signature checked above.
  const bin = atob(base64.slice(0, 16));
  const bytes = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i += 1) bytes[i] = bin.charCodeAt(i);
  return sniffImageMime(bytes);
}

// Drop <img> elements without a src (e.g. EMF/WMF blips we chose not to
// embed) so the HTML is directly feedable to the editor schema.
function stripSrcLessImages(html) {
  return html.replace(/<img(?![^>]*\bsrc=)[^>]*\/?>/gi, "");
}

export async function docxToHtml(arrayBuffer) {
  await inspectDocxArchive(arrayBuffer);
  let convertedImageBytes = 0;
  const result = await mammoth.convertToHtml(
    // browser build reads `arrayBuffer`; the node build reads `buffer`
    { arrayBuffer, buffer: arrayBuffer },
    {
      convertImage: mammoth.images.imgElement(async (image) => {
        // "base64" is the only read mode supported by both mammoth builds
        const base64 = await image.read("base64");
        convertedImageBytes += estimateBase64DecodedBytes(base64);
        if (convertedImageBytes > MAX_DOCX_IMAGE_BYTES) {
          throw new Error(
            "DOCX embedded images exceed the 25 MB import limit.",
          );
        }
        const mime = sniffImageMimeFromBase64(base64);
        if (!mime) return {};
        return { src: `data:${mime};base64,${base64}` };
      }),
      ignoreEmptyParagraphs: false,
    }
  );
  return { html: stripSrcLessImages(result.value) };
}
