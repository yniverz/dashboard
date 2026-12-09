import { describe, expect, it } from "vitest";
import { TrafficEdge } from "./traffic";
import { bundleTrunks, trunkKey, trunkWidth } from "./trunks";

const edge = (a: string, b: string, bytes: number, quiet = false): TrafficEdge => ({
  id: `${a}>${b}`,
  a,
  b,
  bytes,
  conns: 1,
  drops: 0,
  ports: [],
  quiet,
  services: [],
});

const box: Record<string, string> = { a1: "box:A", a2: "box:A", b1: "box:B", c1: "box:C" };

describe("site trunks", () => {
  it("bundles traffic between two boxes into one trunk per pair, both directions", () => {
    const { single, trunks } = bundleTrunks(
      [edge("a1", "a2", 5), edge("a1", "b1", 100), edge("b1", "a2", 40), edge("a1", "c1", 7)],
      (id) => box[id],
    );
    expect(single.map((e) => e.id)).toEqual(["a1>a2"]); // inside one site
    expect(trunks.map((t) => t.key)).toEqual(["box:A|box:B", "box:A|box:C"]);
    const ab = trunks[0];
    expect([ab.a, ab.b, ab.bytes, ab.ab, ab.ba, ab.conns]).toEqual(["box:A", "box:B", 140, 100, 40, 2]);
    expect(ab.members.map((m) => m.id)).toEqual(["a1>b1", "b1>a2"]); // most bytes first
  });

  it("leaves out what should be shown alone (selected node, expanded trunk)", () => {
    const edges = [edge("a1", "b1", 100), edge("a2", "b1", 30), edge("a1", "c1", 7)];
    const sel = bundleTrunks(edges, (id) => box[id], (e) => e.a === "a2" || e.b === "a2");
    expect(sel.single.map((e) => e.id)).toEqual(["a2>b1"]);
    expect(sel.trunks.map((t) => t.members.length)).toEqual([1, 1]);
    const open = bundleTrunks(edges, (id) => box[id], (_, key) => key === trunkKey("box:B", "box:A"));
    expect(open.single.map((e) => e.id)).toEqual(["a1>b1", "a2>b1"]);
    expect(open.trunks.map((t) => t.key)).toEqual(["box:A|box:C"]);
  });

  it("is quiet only when every member is, and grows with bytes", () => {
    const { trunks } = bundleTrunks([edge("a1", "b1", 1, true), edge("a2", "b1", 1, false)], (id) => box[id]);
    expect(trunks[0].quiet).toBe(false);
    expect(trunkWidth(0)).toBe(2.5);
    expect(trunkWidth(1e9)).toBeLessThanOrEqual(10);
    expect(trunkWidth(1e6)).toBeGreaterThan(trunkWidth(1e4));
  });
});
