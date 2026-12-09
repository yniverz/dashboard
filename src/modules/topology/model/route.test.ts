import { describe, expect, it } from "vitest";
import { drawRoute, makeRouter, nudge, Pt, simplify } from "./route";

const rects = {
  a: { x: 0, y: 0, w: 100, h: 40 },
  wall: { x: 200, y: -100, w: 40, h: 240 },
  b: { x: 400, y: 0, w: 100, h: 40 },
  c: { x: 0, y: 52, w: 100, h: 40 },
};

/** A segment crosses a rectangle's interior. */
const crosses = (p: Pt, q: Pt, r: { x: number; y: number; w: number; h: number }) => {
  const [x0, x1] = [Math.min(p[0], q[0]), Math.max(p[0], q[0])];
  const [y0, y1] = [Math.min(p[1], q[1]), Math.max(p[1], q[1])];
  return x1 > r.x && x0 < r.x + r.w && y1 > r.y && y0 < r.y + r.h;
};

describe("edge routing", () => {
  it("goes around a card in the way, orthogonally", () => {
    const pts = makeRouter(rects).route("a", "b")!;
    expect(pts).toBeTruthy();
    for (let i = 1; i < pts.length; i++) {
      const [p, q] = [pts[i - 1], pts[i]];
      expect(p[0] === q[0] || p[1] === q[1]).toBe(true);
      expect(crosses(p, q, rects.wall)).toBe(false);
    }
    // starts on a's outline, ends on b's
    expect(pts[0][0]).toBeLessThanOrEqual(100);
    expect(pts[pts.length - 1][0]).toBeGreaterThanOrEqual(400);
  });

  it("returns the reversed route for the other direction", () => {
    const r = makeRouter(rects);
    expect(r.route("b", "a")).toEqual([...r.route("a", "b")!].reverse());
  });

  it("nudging never changes the cached routes", () => {
    const r = makeRouter(rects);
    const before = JSON.stringify([r.route("a", "b"), r.route("b", "a")]);
    for (let i = 0; i < 5; i++) nudge([r.route("a", "b")!, r.route("b", "a")!, r.route("c", "b")!], r.rects);
    expect(JSON.stringify([r.route("a", "b"), r.route("b", "a")])).toBe(before);
  });

  it("spreads overlapping routes apart", () => {
    const r = makeRouter(rects);
    const one = r.route("a", "b")!;
    const two = r.route("c", "b")!;
    nudge([one, two], r.rects);
    const lines = (pts: Pt[]) =>
      pts.slice(1).map((q, i) => [pts[i], q] as const).filter(([p, q]) => p[1] === q[1] && Math.abs(p[0] - q[0]) > 50);
    for (const [p] of lines(one)) for (const [q] of lines(two)) expect(p[1]).not.toBe(q[1]);
  });

  it("gives a route the same lane whatever order the routes come in", () => {
    const r = makeRouter(rects);
    const run = (order: string[]) => {
      const routes: Record<string, Pt[]> = { ab: r.route("a", "b")!, cb: r.route("c", "b")!, ba: r.route("b", "a")! };
      nudge(order.map((k) => routes[k]), r.rects, order);
      return JSON.stringify(routes.ab);
    };
    expect(run(["ab", "cb", "ba"])).toBe(run(["ba", "ab", "cb"]));
    expect(run(["cb", "ba", "ab"])).toBe(run(["ab", "cb", "ba"]));
  });

  it("goes around a site box that holds neither end", () => {
    // three sites in a row; a route from the left one to the right one should not cut through the middle one
    const cards = {
      l: { x: 20, y: 60, w: 100, h: 40 },
      m: { x: 220, y: 60, w: 100, h: 40 },
      r: { x: 420, y: 60, w: 100, h: 40 },
    };
    const boxes = [
      { x: 0, y: 0, w: 140, h: 120 },
      { x: 200, y: 0, w: 140, h: 120 },
      { x: 400, y: 0, w: 140, h: 120 },
    ];
    const box: Record<string, number> = { l: 0, m: 1, r: 2 };
    const pts = makeRouter(cards, { boxes, soft: [] }, (id) => box[id]).route("l", "r")!;
    const inMiddle = pts.slice(1).some((q, i) => {
      const p = pts[i];
      const mx = (p[0] + q[0]) / 2;
      const my = (p[1] + q[1]) / 2;
      return mx > 200 && mx < 340 && my > 0 && my < 120;
    });
    expect(inMiddle).toBe(false);
  });

  it("keeps the ends of many lines from one card on that card's side", () => {
    // a busy hub (like the reverse proxy) with 30 targets to its left: all lines leave the same port
    const cards: Record<string, { x: number; y: number; w: number; h: number }> = {
      hub: { x: 600, y: 300, w: 180, h: 40 },
    };
    for (let i = 0; i < 30; i++) cards[`t${i}`] = { x: 0, y: i * 60, w: 180, h: 40 };
    const r = makeRouter(cards);
    const keys = Object.keys(cards).filter((k) => k !== "hub");
    const routes = keys.map((k) => r.route("hub", k)!);
    nudge(routes, r.rects, keys);
    const hub = cards.hub;
    for (const pts of routes) {
      const [x, y] = pts[0];
      const onSide =
        ((x === hub.x || x === hub.x + hub.w) && y >= hub.y && y <= hub.y + hub.h) ||
        ((y === hub.y || y === hub.y + hub.h) && x >= hub.x && x <= hub.x + hub.w);
      expect(onSide).toBe(true);
    }
  });

  it("simplifies and draws", () => {
    expect(
      simplify([
        [0, 0],
        [5, 0],
        [10, 0],
        [10, 10],
      ]),
    ).toEqual([
      [0, 0],
      [10, 0],
      [10, 10],
    ]);
    const d = drawRoute([
      [0, 0],
      [20, 0],
      [20, 20],
    ]);
    expect(d.d).toContain("Q20,0");
    expect(d.mid).toEqual([20, 0]);
  });
});
