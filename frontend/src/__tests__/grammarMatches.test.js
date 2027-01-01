import { describe, expect, it } from "vitest";
import { assignMatchIds } from "../grammarMatches.js";

function match(identityKey, offset = 0) {
  return { identityKey, offset, length: 3 };
}

describe("assignMatchIds", () => {
  it("keeps each survivor's id when an earlier neighbor is removed", () => {
    const first = assignMatchIds([match("a"), match("b", 5), match("c", 9)], []);
    const next = assignMatchIds([match("b", 4), match("c", 8)], first.slice(1));

    expect(next.map((m) => m.id)).toEqual([first[1].id, first[2].id]);
    expect(next.map((m) => m.offset)).toEqual([4, 8]);
  });

  it("does not hand a removed id to an identical twin", () => {
    const first = assignMatchIds([match("twin"), match("twin", 20)], []);
    expect(first[0].id).not.toBe(first[1].id);

    const next = assignMatchIds([match("twin", 19)], [first[1]]);
    expect(next[0].id).toBe(first[1].id);
  });

  it("never reissues an id to a match that was not in the previous list", () => {
    const first = assignMatchIds([match("a")], []);
    const cleared = assignMatchIds([], first);
    const again = assignMatchIds([match("a"), match("z", 7)], cleared);

    const ids = [...first, ...again].map((m) => m.id);
    expect(new Set(ids).size).toBe(ids.length);
  });
});
