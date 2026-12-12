/**
 * #734: the flash rule, pinned so "it flashes because it changed" is a test rather than a screenshot.
 *
 * The failure this guards is the opposite of a dead page: a poll that returns the same numbers must leave the DOM
 * still. If `changedKeys` ever reports an unchanged frame as changed, every 3-second poll becomes a scheduled flicker.
 */
import { describe, expect, it } from "vitest";

import { changedKeys, frameValues, newIds } from "../src/lib/arena-flash";

const row = (id: string) => ({ id });

describe("the client flashes only changed values", () => {
  it("reports nothing when the frame is identical", () => {
    const frame = frameValues(8123456, [row("8123456:4"), row("8123456:2")]);
    expect(changedKeys(frame, { ...frame })).toEqual([]);
  });

  it("flashes the block only when the height moved", () => {
    const prev = frameValues(8123456, [row("8123456:4")]);
    const next = frameValues(8123457, [row("8123456:4")]);
    expect(changedKeys(prev, next)).toEqual(["block"]);
  });

  it("flashes the settlement edge only when a newer settlement arrived", () => {
    const prev = frameValues(8123456, [row("8123456:4")]);
    const next = frameValues(8123456, [row("8123456:9"), row("8123456:4")]);
    expect(changedKeys(prev, next)).toEqual(["newest"]);
  });

  it("treats the first frame as a change, because unknown → a number is one", () => {
    expect(changedKeys(null, frameValues(8123456, []))).toEqual(["block", "newest"]);
  });

  it("does not animate a block that advanced with no settlement, or a settlement with no block", () => {
    expect(changedKeys(frameValues(100, []), frameValues(101, []))).toEqual(["block"]);
    expect(changedKeys(frameValues(100, [row("100:0")]), frameValues(100, [row("100:1"), row("100:0")]))).toEqual([
      "newest",
    ]);
  });
});

describe("only genuinely new rows get the row flash", () => {
  it("returns the ids that were not on screen", () => {
    expect(newIds([row("100:0")], [row("101:1"), row("100:0")])).toEqual(["101:1"]);
  });

  it("returns nothing for a re-created array with the same ids", () => {
    expect(newIds([row("100:0"), row("099:3")], [row("100:0"), row("099:3")])).toEqual([]);
  });
});
