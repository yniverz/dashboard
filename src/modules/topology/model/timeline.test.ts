import { describe, expect, it } from "vitest";
import { syntheticApi } from "@/modules/topology/fixtures/synthetic";
import { buildInput, toFlow } from "./adapters";
import { buildModel } from "./placement";
import {
  byteGridlines,
  byteShare,
  completeMinute,
  countsOnce,
  OUTSIDE_KEY,
  rulerTicks,
  siteSeries,
  tickStep,
  visibleMax,
  wheelAxis,
  zoomedCentre,
} from "./timeline";
import { buildSegments, minuteRange, Segment } from "./traffic";

const NOW = Date.parse("2026-12-07T12:00:30Z");
const api = syntheticApi(NOW);
const model = buildModel(buildInput(api));
const flows = api.events.map(toFlow).filter((f): f is NonNullable<typeof f> => !!f);
const segs = buildSegments(model, flows);
const [lo, hi] = minuteRange(segs)!;

const seg = (p: Partial<Segment>): Segment => ({
  m: 100,
  a: "x",
  b: "y",
  bytes: 0,
  conns: 1,
  drops: 0,
  proto: "TCP",
  srcGroups: [],
  src: "x",
  dst: "y",
  reporter: "",
  ...p,
});

describe("time strip series", () => {
  it("counts a flow through a routing peer once", () => {
    const a = seg({ a: "src", b: "gw", via: "gw", dst: "lan" });
    const b = seg({ a: "gw", b: "lan", via: "gw", dst: "lan" });
    expect(countsOnce(a)).toBe(false);
    expect(countsOnce(b)).toBe(true);
    expect(countsOnce(seg({}))).toBe(true);
  });

  it("puts bytes into the destination's site per minute, unplaced last", () => {
    const office = model.sites.find((s) => s.name === "Office")!;
    const officeNode = Object.values(model.nodes).find((n) => n.siteId === office.id)!;
    const outsideNode = Object.values(model.nodes).find((n) => !n.siteId)!;
    const s = siteSeries(
      model,
      [
        seg({ m: 10, bytes: 100, dst: officeNode.id }),
        seg({ m: 10, bytes: 50, dst: officeNode.id, a: "r", b: "q", via: "q" }), // first half: skipped
        seg({ m: 11, bytes: 30, dst: outsideNode.id }),
        seg({ m: 12, bytes: 7, dst: officeNode.id }),
        seg({ m: 20, bytes: 999, dst: officeNode.id }), // outside the span
      ],
      10,
      12,
    );
    expect(s.keys.map((k) => k.name)).toEqual(["Office", "Not in a site"]);
    expect(s.keys[1].id).toBe(OUTSIDE_KEY);
    expect(s.keys[0].slot).toBe(model.sites.indexOf(office));
    expect(s.values).toEqual([
      [100, 0, 7],
      [0, 30, 0],
    ]);
    expect(s.totals).toEqual([100, 30, 7]);
    expect(s.max).toBe(100);
  });

  it("covers the synthetic hour without losing bytes", () => {
    const s = siteSeries(model, segs, lo, hi);
    expect(s.totals).toHaveLength(hi - lo + 1);
    const once = segs.filter(countsOnce).reduce((t, x) => t + x.bytes, 0);
    expect(s.totals.reduce((t, x) => t + x, 0)).toBe(once);
    expect(s.keys.length).toBeGreaterThan(1);
    // slots follow the networks, so colours don't change when a site has no traffic
    const slots = s.keys.filter((k) => k.slot >= 0).map((k) => k.slot);
    expect([...slots].sort((a, b) => a - b)).toEqual(slots);
  });

  it("puts live at the newest minute every client has reported", () => {
    const at = (hms: string) => Date.parse(`2026-12-09T${hms}Z`);
    const min = (hms: string) => Math.floor(at(hms) / 60000);
    // minute 10:03 ends 10:04; its last 60 s window is sent by 10:05:00 + 15 s delivery
    expect(completeMinute(at("10:05:15"), 60)).toBe(min("10:03:00"));
    expect(completeMinute(at("10:05:14"), 60)).toBe(min("10:02:00"));
    // longer report interval = further behind
    expect(completeMinute(at("10:05:15"), 120)).toBe(min("10:02:00"));
  });

  it("picks readable tick steps", () => {
    expect(tickStep(60)).toBe(1);
    expect(tickStep(20)).toBe(5);
    expect(tickStep(8)).toBe(10);
    expect(tickStep(1)).toBe(60);
  });

  it("spends the height on the powers of ten below max, not on bytes and kB", () => {
    expect(byteShare(0, 1e6)).toBe(0);
    expect(byteShare(1e6, 1e6)).toBe(1);
    expect(byteShare(5, 0)).toBe(0);
    expect(byteShare(1e3, 1e9)).toBeLessThan(0.01);
    expect(byteShare(45e6, 1.1e9)).toBeGreaterThan(0.5);
    expect(byteShare(45e6, 1.1e9)).toBeLessThan(0.7);
  });

  it("fits the scale to the largest single line in view", () => {
    const s = { from: 100, to: 130, step: 10, keys: [], values: [[900, 5, 7], [1, 6, 2]], totals: [], max: 901 };
    expect(visibleMax(s, 110, 130)).toBe(7);
    expect(visibleMax(s, 0, 500)).toBe(900);
    expect(visibleMax(s, 130, 200)).toBe(0);
  });

  it("labels powers of ten where there is room", () => {
    expect(byteGridlines(1.1e9, 52)).toEqual([1e7, 1e8, 1e9]);
    expect(byteGridlines(36e6, 52)).toEqual([1e5, 1e6, 1e7]);
    expect(byteGridlines(1000, 52)).toEqual([10, 100, 1000]);
    expect(byteGridlines(0, 52)).toEqual([]);
  });

  it("zooms around the cursor: the minute under it keeps its place", () => {
    const at = (centre: number, dx: number, ppm: number) => centre + dx / ppm;
    for (const [dx, from, to] of [[-300, 8, 20], [250, 8, 0.5], [0, 8, 100]]) {
      const c = zoomedCentre(1000, dx, from, to);
      expect(at(c, dx, to)).toBeCloseTo(at(1000, dx, from), 9);
    }
    expect(zoomedCentre(1000, 0, 8, 100)).toBe(1000);
  });

  it("keeps a wheel gesture on its axis until the other clearly takes over", () => {
    expect(wheelAxis(null, 5, 3)).toBe("x");
    expect(wheelAxis(null, 3, 5)).toBe("y");
    expect(wheelAxis("x", 3, 5)).toBe("x");
    expect(wheelAxis("x", 2, 5)).toBe("y");
    expect(wheelAxis("y", 5, 3)).toBe("y");
    expect(wheelAxis("y", 9, 3)).toBe("x");
  });

  it("lays out ruler ticks like a tape measure", () => {
    const t = rulerTicks(58, 70, 8, 10);
    expect(t.map((x) => x.m)).toEqual([58, 59, 60, 61, 62, 63, 64, 65, 66, 67, 68, 69, 70]);
    expect(t.filter((x) => x.size === "major").map((x) => x.m)).toEqual([60, 70]);
    expect(t.filter((x) => x.size === "mid").map((x) => x.m)).toEqual([65]);
    // too tight for every minute: only the 5-minute marks
    expect(rulerTicks(58, 70, 3, 10).map((x) => x.m)).toEqual([60, 65, 70]);
  });
});
