let nextMatchId = 0;

// Carry ids over from the previous list so a re-check does not renumber the
// matches that survive it. Review cards use the id as their React key: a
// reused id would give one match the card state of another.
// `identityKey` must describe the match without its offset, because an
// accepted suggestion shifts every offset after it.
export function assignMatchIds(matches, previous) {
  const idsByKey = new Map();
  for (const match of previous) {
    const ids = idsByKey.get(match.identityKey);
    if (ids) ids.push(match.id);
    else idsByKey.set(match.identityKey, [match.id]);
  }
  return matches.map((match) => ({
    ...match,
    id: idsByKey.get(match.identityKey)?.shift() ?? `match-${nextMatchId++}`,
  }));
}

// Equations and images add no characters to the checked text, so a match can
// run across one without showing it. A replacement would delete that node.
// `map` comes from buildTextWithMap. A gap in its positions marks the node.
export function spansHiddenNode(map, { offset, length }) {
  const first = map[offset];
  const last = map[offset + length - 1];
  return first != null && last != null && last - first > length - 1;
}
