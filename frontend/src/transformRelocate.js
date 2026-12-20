// Resolves stored transform { from, to, sourceText } ranges against the live
// ProseMirror document so re-applying history entries or open cards never
// throws RangeError or overwrites unrelated text after earlier edits.

function buildPositionMap(doc, blockSeparator) {
  let text = "";
  const startMap = [];
  const endMap = [];

  doc.descendants((node, pos) => {
    if (node.isText) {
      for (let i = 0; i < node.text.length; i += 1) {
        startMap.push(pos + i);
        endMap.push(pos + i + 1);
        text += node.text[i];
      }
      return true;
    }
    if (node.type?.name === "hardBreak") {
      if (text.length > 0 && !text.endsWith("\n")) {
        startMap.push(pos);
        endMap.push(pos + 1);
        text += "\n";
      }
      return false;
    }
    if (node.isBlock && text.length > 0 && !text.endsWith(blockSeparator)) {
      for (let i = 0; i < blockSeparator.length; i += 1) {
        startMap.push(pos);
        endMap.push(pos);
        text += blockSeparator[i];
      }
    }
    return true;
  });

  return { text, startMap, endMap };
}

function findOccurrences(haystack, needle) {
  const hits = [];
  let index = haystack.indexOf(needle, 0);
  while (index !== -1) {
    hits.push(index);
    index = haystack.indexOf(needle, index + 1);
  }
  return hits;
}

function matchesAtRange(doc, from, to, needle) {
  if (doc.textBetween(from, to, "\n\n") === needle) {
    return true;
  }
  return doc.textBetween(from, to, " ") === needle;
}

/**
 * Resolve a stored transform range against the live ProseMirror document.
 * Returns { status: "exact" | "relocated", from, to }, { status: "ambiguous", matchCount },
 * or { status: "missing" }.
 */
export function resolveTransformRange(doc, { from, to, sourceText } = {}) {
  if (!doc || !doc.content) {
    return { status: "missing" };
  }

  const docSize = doc.content.size;
  const hasValidRange =
    Number.isInteger(from) &&
    Number.isInteger(to) &&
    from >= 0 &&
    to >= from &&
    to <= docSize;
  const needle = typeof sourceText === "string" ? sourceText : "";

  if (!needle) {
    return hasValidRange ? { status: "exact", from, to } : { status: "missing" };
  }

  // Trust stored coordinates only when the exact source passage still sits there.
  if (hasValidRange && matchesAtRange(doc, from, to, needle)) {
    return { status: "exact", from, to };
  }

  // Whole-doc runs join blocks with "\n\n"; selection runs join blocks with " ".
  const separators = needle.includes("\n") ? ["\n\n"] : ["\n\n", " "];
  for (const separator of separators) {
    const { text, startMap, endMap } = buildPositionMap(doc, separator);
    const hits = findOccurrences(text, needle);
    if (hits.length === 0) {
      continue;
    }
    if (hits.length > 1) {
      return { status: "ambiguous", matchCount: hits.length };
    }
    const startIdx = hits[0];
    const endIdx = startIdx + needle.length - 1;
    const mappedFrom = startMap[startIdx];
    const mappedTo = endMap[endIdx];
    if (
      Number.isInteger(mappedFrom) &&
      Number.isInteger(mappedTo) &&
      mappedFrom >= 0 &&
      mappedTo >= mappedFrom &&
      mappedTo <= docSize
    ) {
      return { status: "relocated", from: mappedFrom, to: mappedTo };
    }
  }

  return { status: "missing" };
}
