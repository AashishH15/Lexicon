// Shared history cap and lock-limit helpers. Allowing 20 locked items while
// reserving 5 unlocked slots ensures recent changes are never dropped silently.

export const MAX_HISTORY_ITEMS = 20;
export const MAX_LOCKED_HISTORY_ITEMS = 20;
export const MIN_UNLOCKED_HISTORY_ITEMS = 5;

/** Compute how many unlocked entries to keep alongside lockedCount entries. */
export function unlockedSlotsFor(
  max = MAX_HISTORY_ITEMS,
  lockedCount = 0,
  minUnlocked = MIN_UNLOCKED_HISTORY_ITEMS
) {
  const floor = Math.min(Math.max(1, max), minUnlocked);
  return Math.max(floor, max - lockedCount);
}

/**
 * Prepend newEntry to unlocked items while preserving all locked items and
 * keeping at least MIN_UNLOCKED_HISTORY_ITEMS recent unlocked entries.
 */
export function capHistory(list, newEntry, max = MAX_HISTORY_ITEMS) {
  const items = Array.isArray(list) ? list : [];
  const locked = items.filter((entry) => entry?.locked);
  const unlocked = [newEntry, ...items.filter((entry) => !entry?.locked)];
  const keepUnlocked = unlockedSlotsFor(max, locked.length);
  return [...locked, ...unlocked.slice(0, keepUnlocked)];
}

/**
 * Toggle lock state for an entry. Refuses locking additional entries once
 * maxLocked items are locked, while always allowing unlocks.
 */
export function toggleHistoryLock(
  list,
  id,
  maxLocked = MAX_LOCKED_HISTORY_ITEMS
) {
  const items = Array.isArray(list) ? list : [];
  const limit = Math.max(0, maxLocked);
  const target = items.find((entry) => entry?.id === id);
  if (!target) {
    return { list: items, blocked: false, maxLocked: limit };
  }

  if (!target.locked) {
    const lockedCount = items.filter((entry) => entry?.locked).length;
    if (lockedCount >= limit) {
      return { list: items, blocked: true, maxLocked: limit };
    }
  }

  return {
    list: items.map((entry) =>
      entry?.id === id ? { ...entry, locked: !entry.locked } : entry
    ),
    blocked: false,
    maxLocked: limit,
  };
}
