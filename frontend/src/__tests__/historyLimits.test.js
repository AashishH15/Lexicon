import { describe, expect, it } from "vitest";
import {
  MAX_HISTORY_ITEMS,
  MAX_LOCKED_HISTORY_ITEMS,
  MIN_UNLOCKED_HISTORY_ITEMS,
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

describe("historyLimits (#24 25 total, up to 20 locked)", () => {
  it("caps total history at 25 with up to 20 locked and 5 unlocked reserved", () => {
    expect(MAX_HISTORY_ITEMS).toBe(25);
    expect(MAX_LOCKED_HISTORY_ITEMS).toBe(20);
    expect(MIN_UNLOCKED_HISTORY_ITEMS).toBe(5);
  });

  it("keeps 20 locked items plus the 5 latest unlocked entries", () => {
    const list = [
      ...makeEntries(20, { locked: true, startId: 1 }),
      ...[105, 104, 103, 102, 101].map((id) => ({
        id,
        html: `<p>Unlocked ${id}</p>`,
        locked: false,
      })),
    ];
    const next = capHistory(
      list,
      { id: 106, html: "<p>Newest 106</p>", locked: false },
      MAX_HISTORY_ITEMS
    );
    expect(next).toHaveLength(25);
    expect(next.filter((e) => e.locked)).toHaveLength(20);
    expect(next.filter((e) => !e.locked).map((e) => e.id)).toEqual([
      106, 105, 104, 103, 102,
    ]);
  });

  it("keeps 25 total when 10 items are locked (10 locked + 15 unlocked)", () => {
    const unlockedNewestFirst = Array.from({ length: 15 }, (_, i) => ({
      id: 215 - i,
      html: `<p>Unlocked ${215 - i}</p>`,
      locked: false,
    }));
    const list = [
      ...makeEntries(10, { locked: true, startId: 1 }),
      ...unlockedNewestFirst,
    ];
    const next = capHistory(
      list,
      { id: 216, html: "<p>Newest 216</p>", locked: false },
      MAX_HISTORY_ITEMS
    );
    expect(next).toHaveLength(25);
    expect(next.filter((e) => e.locked)).toHaveLength(10);
    expect(next.filter((e) => !e.locked)).toHaveLength(15);
    expect(next.filter((e) => !e.locked)[0].id).toBe(216);
    expect(next.some((e) => e.id === 201)).toBe(false);
  });

  it("trims unlocked items cleanly to 25 when nothing is locked", () => {
    const unlocked25 = makeEntries(25, { locked: false, startId: 1 });
    const next = capHistory(
      unlocked25,
      { id: 26, html: "<p>New 26</p>", locked: false },
      MAX_HISTORY_ITEMS
    );
    expect(next).toHaveLength(25);
    expect(next[0].id).toBe(26);
    expect(next.some((e) => e.id === 25)).toBe(false);
  });

  it("keeps all legacy locked items plus 5 latest unlocked when locked exceeds 20", () => {
    const list = [
      ...makeEntries(22, { locked: true, startId: 1 }),
      ...[205, 204, 203, 202, 201].map((id) => ({
        id,
        html: `<p>Unlocked ${id}</p>`,
        locked: false,
      })),
    ];
    const next = capHistory(
      list,
      { id: 206, html: "<p>Newest 206</p>", locked: false },
      MAX_HISTORY_ITEMS
    );
    expect(next).toHaveLength(27);
    expect(next.filter((e) => e.locked)).toHaveLength(22);
    expect(next.filter((e) => !e.locked).map((e) => e.id)).toEqual([
      206, 205, 204, 203, 202,
    ]);
  });

  it("blocks locking a 21st item while still allowing unlocks", () => {
    const list = [
      ...makeEntries(19, { locked: true, startId: 1 }),
      { id: 20, html: "<p>Lockable 20</p>", locked: false },
      { id: 21, html: "<p>Extra 21</p>", locked: false },
    ];

    const locked20 = toggleHistoryLock(list, 20, MAX_LOCKED_HISTORY_ITEMS);
    expect(locked20.blocked).toBe(false);
    expect(locked20.list.filter((e) => e.locked)).toHaveLength(20);

    const blocked21 = toggleHistoryLock(
      locked20.list,
      21,
      MAX_LOCKED_HISTORY_ITEMS
    );
    expect(blocked21).toEqual({
      list: locked20.list,
      blocked: true,
      maxLocked: 20,
    });
    expect(blocked21.list.find((e) => e.id === 21).locked).toBe(false);

    const unlocked = toggleHistoryLock(
      blocked21.list,
      1,
      MAX_LOCKED_HISTORY_ITEMS
    );
    expect(unlocked.blocked).toBe(false);
    expect(unlocked.list.filter((e) => e.locked)).toHaveLength(19);
  });
});
