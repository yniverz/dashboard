import { describe, expect, it } from "vitest";
import {
  choicesWith,
  formatDays,
  icmpState,
  icmpUntilFromChoice,
  normalizeInterval,
} from "./trafficSettings";

const now = new Date("2026-12-07T10:00:00Z");

describe("icmpUntilFromChoice", () => {
  it("maps windows to an RFC 3339 time from now", () => {
    expect(icmpUntilFromChoice("1h", now)).toBe("2026-12-07T11:00:00.000Z");
    expect(icmpUntilFromChoice("7d", now)).toBe("2026-12-14T10:00:00.000Z");
  });
  it("uses the contract's special values", () => {
    expect(icmpUntilFromChoice("off", now)).toBe("");
    expect(icmpUntilFromChoice("forever", now)).toBe("forever");
  });
});

describe("icmpState", () => {
  it("treats empty, garbage and past times as off", () => {
    expect(icmpState(undefined, now)).toEqual({ kind: "off" });
    expect(icmpState("", now)).toEqual({ kind: "off" });
    expect(icmpState("soon", now)).toEqual({ kind: "off" });
    expect(icmpState("2026-12-07T09:59:59Z", now)).toEqual({ kind: "off" });
  });
  it("reads forever and future times", () => {
    expect(icmpState("forever", now)).toEqual({ kind: "forever" });
    const s = icmpState("2026-12-07T12:00:00Z", now);
    expect(s.kind).toBe("until");
  });
});

describe("normalizeInterval", () => {
  it("defaults and clamps to 10–600 s", () => {
    expect(normalizeInterval(undefined)).toBe(60);
    expect(normalizeInterval(0)).toBe(60);
    expect(normalizeInterval(3)).toBe(10);
    expect(normalizeInterval(9000)).toBe(600);
    expect(normalizeInterval(45)).toBe(45);
  });
});

describe("choicesWith / formatDays", () => {
  it("keeps a stored value that is not a preset", () => {
    expect(choicesWith([15, 30, 60], 45)).toEqual([15, 30, 45, 60]);
    expect(choicesWith([15, 30, 60], 30)).toEqual([15, 30, 60]);
  });
  it("formats days", () => {
    expect(formatDays(0)).toBe("Off");
    expect(formatDays(1)).toBe("1 day");
    expect(formatDays(365)).toBe("1 year");
    expect(formatDays(730)).toBe("2 years");
  });
});
