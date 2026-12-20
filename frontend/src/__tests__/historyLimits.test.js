import { describe, expect, it } from "vitest";
import {
  MAX_HISTORY_ITEMS,
  MAX_LOCKED_HISTORY_ITEMS,
  capHistory,
  toggleHistoryLock,
} from "../historyLimits.js";

function makeEntries(count, { locked = false, startId = 1 } = {}) {
  return Array.from({ length: count }, (_, idx) => ({
    id: startId + idx,
    html: `<p>Entry ${startId + idx}</p>`,
    locked,
  }));
}

describe("historyLimits (#24 locked-history cap)", () => {
  it("reserves one unlocked slot out of MAX_HISTORY_ITEMS", () => {
    expect(MAX_HISTORY_ITEMS).toBe(20);
    expect(MAX_LOCKED_HISTORY_ITEMS).toBe(19);
  });

  it("keeps newest unlocked entry alongside 19 locked items", () => {
    const list = [
      ...makeEntries(19, { locked: true, startId: 1 }),
      { id: 20, html: "<p>Old unlocked</p>", locked: false },
    ];
    const next = capHistory(
      list,
      { id: 21, html: "<p>Newest</p>", locked: false },
      MAX_HISTORY_ITEMS
    );
    expect(next).toHaveLength(20);
    expect(next.filter((e) => e.locked)).toHaveLength(19);
    expect(next.some((e) => e.id === 21)).toBe(true);
    expect(next.some((e) => e.id === 20)).toBe(false);
  });

  it("never drops the newest entry when legacy data already has 20 or more locked items", () => {
    const locked20 = makeEntries(20, { locked: true, startId: 1 });
    const after21 = capHistory(
      locked20,
      { id: 21, html: "<p>New 21</p>", locked: false },
      MAX_HISTORY_ITEMS
    );
    expect(after21).toHaveLength(21);
    expect(after21.some((e) => e.id === 21)).toBe(true);

    const locked22 = makeEntries(22, { locked: true, startId: 1 });
    const after23 = capHistory(
      locked22,
      { id: 23, html: "<p>New 23</p>", locked: false },
      MAX_HISTORY_ITEMS
    );
    expect(after23).toHaveLength(23);
    expect(after23.some((e) => e.id === 23)).toBe(true);
  });

  it("trims unlocked items cleanly to max when nothing is locked", () => {
    const unlocked20 = makeEntries(20, { locked: false, startId: 1 });
    const next = capHistory(
      unlocked20,
      { id: 21, html: "<p>New 21</p>", locked: false },
      MAX_HISTORY_ITEMS
    );
    expect(next).toHaveLength(20);
    expect(next[0].id).toBe(21);
    expect(next.some((e) => e.id === 20)).toBe(false);
  });

  it("blocks locking a 20th item while still allowing unlocks", () => {
    const list = [
      ...makeEntries(18, { locked: true, startId: 1 }),
      { id: 19, html: "<p>Lockable</p>", locked: false },
      { id: 20, html: "<p>Extra</p>", locked: false },
    ];

    const locked19 = toggleHistoryLock(list, 19, MAX_HISTORY_ITEMS);
    expect(locked19.blocked).toBe(false);
    expect(locked19.list.filter((e) => e.locked)).toHaveLength(19);

    const blocked20 = toggleHistoryLock(locked19.list, 20, MAX_HISTORY_ITEMS);
    expect(blocked20).toEqual({
      list: locked19.list,
      blocked: true,
      maxLocked: 19,
    });
    expect(blocked20.list.find((e) => e.id === 20).locked).toBe(false);

    const unlocked = toggleHistoryLock(blocked20.list, 1, MAX_HISTORY_ITEMS);
    expect(unlocked.blocked).toBe(false);
    expect(unlocked.list.filter((e) => e.locked)).toHaveLength(18);
  });
});
