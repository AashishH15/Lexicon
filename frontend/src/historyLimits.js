// Shared history cap and lock-limit helpers. Reserving one unlocked slot
// guarantees new saves are never silently discarded, even when legacy storage
// already contains MAX_HISTORY_ITEMS or more locked entries.

export const MAX_HISTORY_ITEMS = 20;
export const MAX_LOCKED_HISTORY_ITEMS = MAX_HISTORY_ITEMS - 1;

/**
 * Prepend newEntry to unlocked items while preserving all locked items and
 * keeping at least one slot for newEntry even when locked items exceed max.
 */
export function capHistory(list, newEntry, max = MAX_HISTORY_ITEMS) {
  const items = Array.isArray(list) ? list : [];
  const locked = items.filter((entry) => entry?.locked);
  const unlocked = [newEntry, ...items.filter((entry) => !entry?.locked)];
  const keepUnlocked = Math.max(1, max - locked.length);
  return [...locked, ...unlocked.slice(0, keepUnlocked)];
}

/**
 * Toggle lock state for an entry. Refuses locking additional entries once
 * max - 1 items are locked, while always allowing unlocks.
 */
export function toggleHistoryLock(list, id, max = MAX_HISTORY_ITEMS) {
  const items = Array.isArray(list) ? list : [];
  const target = items.find((entry) => entry?.id === id);
  if (!target) {
    return { list: items, blocked: false, maxLocked: Math.max(0, max - 1) };
  }

  const maxLocked = Math.max(0, max - 1);
  if (!target.locked) {
    const lockedCount = items.filter((entry) => entry?.locked).length;
    if (lockedCount >= maxLocked) {
      return { list: items, blocked: true, maxLocked };
    }
  }

  return {
    list: items.map((entry) =>
      entry?.id === id ? { ...entry, locked: !entry.locked } : entry
    ),
    blocked: false,
    maxLocked,
  };
}
