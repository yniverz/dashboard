// [custom] Orthogonal edge routing for the topology canvas: lines run around
// the node cards instead of under them.
//
// 1. A sparse grid from the card outlines (each card inflated by MARGIN, its
//    centre lines, and the middle of wide gaps). With GAP = 12 px between
//    cards and MARGIN = 6 px, the inflated outlines of neighbours meet in the
//    middle of the gap, so lines can pass between any two cards.
// 2. A* over (grid point, direction) with a cost per bend; each card has four
//    ports (middle of each side, MARGIN outside).
//    Costs per px follow the hierarchy (sites → LAN → cards, like hierarchical edge
//    bundling, Holten 2006): crossing a site that is neither end costs FOREIGN_COST,
//    so site-to-site traffic travels in the corridors between the boxes; site titles
//    and LAN labels cost SOFT_COST; squeezing between two cards TIGHT_COST; running
//    right along one card HUG_COST (a wider channel nearby wins).
// 3. Nudging: segments of different routes that lie on the same line and
//    overlap are spread across the free space of their channel, in a fixed order
//    (by the routes' keys), so a line keeps its lane when others come and go.
// 4. Rounded corners.
import { Rect } from "./layout";

export type Pt = [number, number];

const MARGIN = 6;
const BEND = 36;
/** Extra cost for a port that doesn't face the way the route leaves. */
const PORT_TURN = BEND / 2;
const WIDE_GAP = 26;
/** Lines between two cards (a gap narrower than TIGHT on both sides) cost this much more per px. */
const TIGHT = 9;
const TIGHT_COST = 1.8;
/** Running right along a single card (when no other card is near). */
const HUG = 9;
const HUG_COST = 1.25;
/** Through a site title/subtitle or a LAN label. */
const SOFT_COST = 4;
/** Through a site box that contains neither end of the route. */
const FOREIGN_COST = 3;
/** Corridor lines this far outside every site box. */
const BOX_LANE = 14;
const LANE_MAX = 6;
const RADIUS = 7;

// directions: 0 east, 1 south, 2 west, 3 north
const DX = [1, 0, -1, 0];
const DY = [0, 1, 0, -1];

type Grid = {
  xs: number[];
  ys: number[];
  /** blocked[j * xs.length + i] for point (xs[i], ys[j]). */
  blocked: Uint8Array;
  /** Segment from point k in direction d is free (only d = 0 east and 1 south stored). */
  freeE: Uint8Array;
  freeS: Uint8Array;
  /** Cost factor of the segment (tight gap, hugging, labels; only E and S stored). */
  mulE: Float32Array;
  mulS: Float32Array;
  /** Site box the segment lies in (index into the zones' boxes, -1 = between boxes). */
  boxE: Int16Array;
  boxS: Int16Array;
  xi: Map<number, number>;
  yi: Map<number, number>;
};

const r2 = (v: number) => Math.round(v * 2) / 2;

function uniq(vs: number[]): number[] {
  const s = Array.from(new Set(vs.map(r2))).sort((a, b) => a - b);
  const out: number[] = [];
  for (const v of s) {
    const last = out[out.length - 1];
    if (last !== undefined && v - last > WIDE_GAP) out.push(r2((last + v) / 2));
    out.push(v);
  }
  return out;
}

function inside(rects: Rect[], x: number, y: number): boolean {
  for (const r of rects)
    if (
      x > r.x - MARGIN + 0.25 &&
      x < r.x + r.w + MARGIN - 0.25 &&
      y > r.y - MARGIN + 0.25 &&
      y < r.y + r.h + MARGIN - 0.25
    )
      return true;
  return false;
}

/** Cards within `d` of a point (0, 1 or 2 = "two or more"). */
function near(rects: Rect[], x: number, y: number, d: number): number {
  let n = 0;
  for (const r of rects)
    if (x > r.x - d && x < r.x + r.w + d && y > r.y - d && y < r.y + r.h + d && ++n >= 2) return 2;
  return n;
}

const within = (r: Rect, x: number, y: number) => x > r.x && x < r.x + r.w && y > r.y && y < r.y + r.h;

/** Site boxes (route ends inside one may cross it freely) and label areas (costly to cross). */
export type Zones = { boxes: Rect[]; soft: Rect[] };

function segCost(rects: Rect[], zones: Zones, x: number, y: number): [mul: number, box: number] {
  const n = near(rects, x, y, TIGHT);
  let mul = n >= 2 ? TIGHT_COST : n === 1 || near(rects, x, y, HUG) === 1 ? HUG_COST : 1;
  if (zones.soft.some((r) => within(r, x, y))) mul *= SOFT_COST;
  return [mul, zones.boxes.findIndex((b) => within(b, x, y))];
}

function buildGrid(rects: Rect[], zones: Zones): Grid {
  const xsRaw: number[] = [];
  const ysRaw: number[] = [];
  let x0 = Infinity,
    y0 = Infinity,
    x1 = -Infinity,
    y1 = -Infinity;
  for (const r of rects) {
    xsRaw.push(r.x - MARGIN, r.x + r.w + MARGIN, r.x + r.w / 2);
    ysRaw.push(r.y - MARGIN, r.y + r.h + MARGIN, r.y + r.h / 2);
    x0 = Math.min(x0, r.x);
    y0 = Math.min(y0, r.y);
    x1 = Math.max(x1, r.x + r.w);
    y1 = Math.max(y1, r.y + r.h);
  }
  for (const b of zones.boxes) {
    xsRaw.push(b.x - BOX_LANE, b.x + b.w + BOX_LANE);
    ysRaw.push(b.y - BOX_LANE, b.y + b.h + BOX_LANE);
    x0 = Math.min(x0, b.x);
    y0 = Math.min(y0, b.y);
    x1 = Math.max(x1, b.x + b.w);
    y1 = Math.max(y1, b.y + b.h);
  }
  xsRaw.push(x0 - 40, x1 + 40);
  ysRaw.push(y0 - 40, y1 + 40);
  const xs = uniq(xsRaw);
  const ys = uniq(ysRaw);
  const W = xs.length;
  const blocked = new Uint8Array(W * ys.length);
  for (let j = 0; j < ys.length; j++)
    for (let i = 0; i < W; i++) blocked[j * W + i] = inside(rects, xs[i], ys[j]) ? 1 : 0;
  const freeE = new Uint8Array(W * ys.length);
  const freeS = new Uint8Array(W * ys.length);
  const mulE = new Float32Array(W * ys.length);
  const mulS = new Float32Array(W * ys.length);
  const boxE = new Int16Array(W * ys.length).fill(-1);
  const boxS = new Int16Array(W * ys.length).fill(-1);
  for (let j = 0; j < ys.length; j++)
    for (let i = 0; i < W; i++) {
      const k = j * W + i;
      if (blocked[k]) continue;
      if (i + 1 < W && !blocked[k + 1] && !inside(rects, (xs[i] + xs[i + 1]) / 2, ys[j])) {
        freeE[k] = 1;
        [mulE[k], boxE[k]] = segCost(rects, zones, (xs[i] + xs[i + 1]) / 2, ys[j]);
      }
      if (j + 1 < ys.length && !blocked[k + W] && !inside(rects, xs[i], (ys[j] + ys[j + 1]) / 2)) {
        freeS[k] = 1;
        [mulS[k], boxS[k]] = segCost(rects, zones, xs[i], (ys[j] + ys[j + 1]) / 2);
      }
    }
  return {
    xs,
    ys,
    blocked,
    freeE,
    freeS,
    mulE,
    mulS,
    boxE,
    boxS,
    xi: new Map(xs.map((v, i) => [v, i])),
    yi: new Map(ys.map((v, i) => [v, i])),
  };
}

/** Ports of a card: [point index, outward direction, side point on the card]. */
function ports(g: Grid, r: Rect): { k: number; d: number; side: Pt }[] {
  const cx = r2(r.x + r.w / 2);
  const cy = r2(r.y + r.h / 2);
  const W = g.xs.length;
  const out: { k: number; d: number; side: Pt }[] = [];
  const add = (x: number, y: number, d: number, side: Pt) => {
    const i = g.xi.get(r2(x));
    const j = g.yi.get(r2(y));
    if (i === undefined || j === undefined) return;
    const k = j * W + i;
    if (!g.blocked[k]) out.push({ k, d, side });
  };
  add(r.x + r.w + MARGIN, cy, 0, [r.x + r.w, cy]);
  add(cx, r.y + r.h + MARGIN, 1, [cx, r.y + r.h]);
  add(r.x - MARGIN, cy, 2, [r.x, cy]);
  add(cx, r.y - MARGIN, 3, [cx, r.y]);
  return out;
}

/** Binary heap of [f, state]. */
class Heap {
  private f: number[] = [];
  private s: number[] = [];
  get size() {
    return this.f.length;
  }
  push(f: number, s: number) {
    const a = this.f;
    const b = this.s;
    let i = a.length;
    a.push(f);
    b.push(s);
    while (i > 0) {
      const p = (i - 1) >> 1;
      if (a[p] <= f) break;
      a[i] = a[p];
      b[i] = b[p];
      i = p;
    }
    a[i] = f;
    b[i] = s;
  }
  peek() {
    return this.f[0];
  }
  pop(): number {
    const a = this.f;
    const b = this.s;
    const top = b[0];
    const lf = a.pop()!;
    const ls = b.pop()!;
    const n = a.length;
    if (n) {
      let i = 0;
      for (;;) {
        let c = 2 * i + 1;
        if (c >= n) break;
        if (c + 1 < n && a[c + 1] < a[c]) c++;
        if (a[c] >= lf) break;
        a[i] = a[c];
        b[i] = b[c];
        i = c;
      }
      a[i] = lf;
      b[i] = ls;
    }
    return top;
  }
}

/** Route from card A to card B; ends inside boxes `ba` / `bb` (zone indices, -1 = none). */
function search(g: Grid, A: Rect, B: Rect, ba = -1, bb = -1): Pt[] | null {
  const f = (m: number, box: number) => (box >= 0 && box !== ba && box !== bb ? m * FOREIGN_COST : m);
  const W = g.xs.length;
  const N = W * g.ys.length;
  const src = ports(g, A);
  const dst = ports(g, B);
  if (!src.length || !dst.length) return null;
  const goal = new Map(dst.map((p) => [p.k, p]));
  const bcx = B.x + B.w / 2;
  const bcy = B.y + B.h / 2;
  const h = (k: number) => {
    const x = g.xs[k % W];
    const y = g.ys[(k / W) | 0];
    return Math.max(0, Math.abs(x - bcx) - B.w / 2 - MARGIN) + Math.max(0, Math.abs(y - bcy) - B.h / 2 - MARGIN);
  };
  const cost = new Float64Array(N * 4).fill(Infinity);
  const prev = new Int32Array(N * 4).fill(-1);
  const heap = new Heap();
  for (const p of src) {
    const s = p.k * 4 + p.d;
    cost[s] = 0;
    heap.push(h(p.k), s);
  }
  let best = Infinity;
  let bestState = -1;
  while (heap.size) {
    if (heap.peek() >= best) break;
    const s = heap.pop();
    const k = s >> 2;
    const d = s & 3;
    const c = cost[s];
    const gp = goal.get(k);
    if (gp) {
      // arriving straight into the card is free, turning in costs a little
      const inward = (gp.d + 2) & 3;
      const total = c + (d === inward ? 0 : PORT_TURN);
      if (total < best) {
        best = total;
        bestState = s;
      }
    }
    const i = k % W;
    const j = (k / W) | 0;
    for (let nd = 0; nd < 4; nd++) {
      if (nd === ((d + 2) & 3)) continue; // no U-turns
      let nk: number;
      let len: number;
      if (nd === 0) {
        if (!g.freeE[k]) continue;
        nk = k + 1;
        len = (g.xs[i + 1] - g.xs[i]) * f(g.mulE[k], g.boxE[k]);
      } else if (nd === 2) {
        if (i === 0 || !g.freeE[k - 1]) continue;
        nk = k - 1;
        len = (g.xs[i] - g.xs[i - 1]) * f(g.mulE[k - 1], g.boxE[k - 1]);
      } else if (nd === 1) {
        if (!g.freeS[k]) continue;
        nk = k + W;
        len = (g.ys[j + 1] - g.ys[j]) * f(g.mulS[k], g.boxS[k]);
      } else {
        if (j === 0 || !g.freeS[k - W]) continue;
        nk = k - W;
        len = (g.ys[j] - g.ys[j - 1]) * f(g.mulS[k - W], g.boxS[k - W]);
      }
      const ns = nk * 4 + nd;
      const nc = c + len + (nd === d ? 0 : BEND);
      if (nc < cost[ns]) {
        cost[ns] = nc;
        prev[ns] = s;
        heap.push(nc + h(nk), ns);
      }
    }
  }
  if (bestState < 0) return null;
  const pts: Pt[] = [];
  let s = bestState;
  let first = s;
  while (s >= 0) {
    const k = s >> 2;
    pts.push([g.xs[k % W], g.ys[(k / W) | 0]]);
    first = s;
    s = prev[s];
  }
  pts.reverse();
  const startPort = src.find((p) => p.k === first >> 2)!;
  const endPort = goal.get(bestState >> 2)!;
  return simplify([startPort.side, ...pts, endPort.side]);
}

/** Drops repeated and collinear points. */
export function simplify(pts: Pt[]): Pt[] {
  const out: Pt[] = [];
  for (const p of pts) {
    const a = out[out.length - 1];
    if (a && Math.abs(a[0] - p[0]) < 0.01 && Math.abs(a[1] - p[1]) < 0.01) continue;
    const b = out[out.length - 2];
    if (
      a &&
      b &&
      ((Math.abs(b[0] - a[0]) < 0.01 && Math.abs(a[0] - p[0]) < 0.01) ||
        (Math.abs(b[1] - a[1]) < 0.01 && Math.abs(a[1] - p[1]) < 0.01))
    ) {
      out[out.length - 1] = p;
      continue;
    }
    out.push(p);
  }
  return out;
}

/**
 * A router for one layout: keeps the grid and caches routes per node pair,
 * so moving the time window only routes the pairs that are new.
 */
export function makeRouter(
  rects: Record<string, Rect>,
  zones: Zones = { boxes: [], soft: [] },
  /** Site box (index into zones.boxes) of a card. */
  boxOf: (id: string) => number = () => -1,
) {
  const list = Object.values(rects);
  let grid: Grid | null = null;
  const cache = new Map<string, Pt[] | null>();
  const route = (a: string, b: string): Pt[] | null => {
    const A = rects[a];
    const B = rects[b];
    if (!A || !B) return null;
    const flip = a > b;
    const key = flip ? `${b}|${a}` : `${a}|${b}`;
    if (!cache.has(key)) {
      grid ??= list.length ? buildGrid(list, zones) : null;
      const [p, q] = flip ? [b, a] : [a, b];
      cache.set(key, grid ? search(grid, rects[p], rects[q], boxOf(p), boxOf(q)) : null);
    }
    const r = cache.get(key);
    if (!r) return null;
    // always fresh point arrays: nudge() moves points in place and must never touch the cache
    const copy = r.map((p) => [p[0], p[1]] as Pt);
    return flip ? copy.reverse() : copy;
  };
  return { route, rects: list };
}
export type Router = ReturnType<typeof makeRouter>;

/* ---------------- nudging ---------------- */

type Seg = {
  r: number;
  s: number;
  horiz: boolean;
  at: number;
  lo: number;
  hi: number;
  score: number;
  /** Room before/after `at` along the side of the card this segment ends on (first/last segment only). */
  port?: [number, number];
};

/** Room along the card side a route's end point sits on: [towards smaller, towards larger] coordinate. */
function portRoom(rects: Rect[], p: Pt, horiz: boolean): [number, number] | undefined {
  const e = 0.6;
  for (const r of rects) {
    if (horiz) {
      // a horizontal end segment leaves a left/right side: it may move along y within that side
      if ((Math.abs(p[0] - r.x) < e || Math.abs(p[0] - (r.x + r.w)) < e) && p[1] >= r.y - e && p[1] <= r.y + r.h + e)
        return [p[1] - r.y - 4, r.y + r.h - p[1] - 4];
    } else if ((Math.abs(p[1] - r.y) < e || Math.abs(p[1] - (r.y + r.h)) < e) && p[0] >= r.x - e && p[0] <= r.x + r.w + e)
      return [p[0] - r.x - 4, r.x + r.w - p[0] - 4];
  }
  return undefined;
}

/** Free half-width of the channel around a segment (distance to the nearest card on either side). */
function channel(rects: Rect[], horiz: boolean, at: number, lo: number, hi: number): [number, number] {
  let before = 60;
  let after = 60;
  for (const r of rects) {
    const [a0, a1, b0, b1] = horiz ? [r.x, r.x + r.w, r.y, r.y + r.h] : [r.y, r.y + r.h, r.x, r.x + r.w];
    if (a1 <= lo || a0 >= hi) continue;
    if (b1 <= at + 0.5) before = Math.min(before, at - b1);
    else if (b0 >= at - 0.5) after = Math.min(after, b0 - at);
  }
  return [before, after];
}

/**
 * Spreads overlapping collinear segments of different routes apart (in place).
 * Routes keep their shape: moving a segment moves the ends of its neighbours.
 */
export function nudge(routes: Pt[][], rects: Rect[], keys?: string[], laneMax = LANE_MAX): void {
  // ties keep a fixed order by key (not by position in the list), so lanes don't swap
  const tie = (a: number, b: number) => (keys ? (keys[a] < keys[b] ? -1 : keys[a] > keys[b] ? 1 : 0) : a - b);
  for (const horiz of [true, false]) {
    const segs: Seg[] = [];
    routes.forEach((pts, r) => {
      for (let s = 0; s + 1 < pts.length; s++) {
        const [p, q] = [pts[s], pts[s + 1]];
        const h = Math.abs(p[1] - q[1]) < 0.01;
        if (h !== horiz) continue;
        const at = horiz ? p[1] : p[0];
        const a = horiz ? p[0] : p[1];
        const b = horiz ? q[0] : q[1];
        // which way the route bends at either end: towards smaller (-1) or larger (+1) coordinates
        const before = pts[s - 1];
        const after = pts[s + 2];
        const side = (o?: Pt) => (o ? Math.sign((horiz ? o[1] : o[0]) - at) : 0);
        // a route that turns away towards "smaller" at its later end belongs on the smaller side
        const forward = b >= a;
        const score = forward ? side(after) - side(before) : side(before) - side(after);
        // a segment that ends on a card may only spread along that card's side
        const ends = [s === 0 ? p : null, s + 2 === pts.length ? q : null].filter((x): x is Pt => !!x);
        let port: [number, number] | undefined;
        for (const pt of ends) {
          const room = portRoom(rects, pt, horiz);
          if (room) port = port ? [Math.min(port[0], room[0]), Math.min(port[1], room[1])] : room;
        }
        segs.push({ r, s, horiz, at, lo: Math.min(a, b), hi: Math.max(a, b), score, port });
      }
    });
    const byLine = new Map<number, Seg[]>();
    for (const sg of segs) {
      const k = Math.round(sg.at * 2);
      (byLine.get(k) ?? byLine.set(k, []).get(k)!).push(sg);
    }
    const moves: { sg: Seg; off: number }[] = [];
    for (const line of byLine.values()) {
      if (line.length < 2) continue;
      line.sort((a, b) => a.lo - b.lo);
      // clusters of overlapping segments
      let cl: Seg[] = [];
      let end = -Infinity;
      const flush = () => {
        const routesIn = new Set(cl.map((x) => x.r));
        if (routesIn.size > 1) {
          const lo = Math.min(...cl.map((x) => x.lo));
          const hi = Math.max(...cl.map((x) => x.hi));
          let [b, a] = channel(rects, cl[0].horiz, cl[0].at, lo, hi);
          for (const x of cl)
            if (x.port) {
              b = Math.min(b, x.port[0] + 2);
              a = Math.min(a, x.port[1] + 2);
            }
          const n = cl.length;
          const step = Math.min(laneMax, (2 * Math.min(a, b) - 4) / n);
          if (step > 0.5) {
            cl.sort((x, y) => x.score - y.score || tie(x.r, y.r));
            cl.forEach((sg, i) => moves.push({ sg, off: (i - (n - 1) / 2) * step }));
          }
        }
        cl = [];
      };
      for (const sg of line) {
        if (sg.lo >= end - 1) flush();
        cl.push(sg);
        end = Math.max(end, sg.hi);
      }
      flush();
    }
    for (const { sg, off } of moves) {
      const pts = routes[sg.r];
      const idx = horiz ? 1 : 0;
      for (const p of [pts[sg.s], pts[sg.s + 1]]) p[idx] += off;
    }
  }
}

/* ---------------- drawing ---------------- */

export type Drawn = { d: string; mid: Pt; deg: number; pts: Pt[] };

/** Point and direction (degrees) at a fraction of the way along a route. */
export function pointAt(pts: Pt[], frac: number): { p: Pt; deg: number } {
  let total = 0;
  for (let i = 1; i < pts.length; i++) total += Math.hypot(pts[i][0] - pts[i - 1][0], pts[i][1] - pts[i - 1][1]);
  let left = total * Math.min(1, Math.max(0, frac));
  for (let i = 1; i < pts.length; i++) {
    const [p, q] = [pts[i - 1], pts[i]];
    const l = Math.hypot(q[0] - p[0], q[1] - p[1]);
    if (left <= l || i === pts.length - 1) {
      const t = l ? Math.min(1, left / l) : 0;
      return { p: [p[0] + (q[0] - p[0]) * t, p[1] + (q[1] - p[1]) * t], deg: (Math.atan2(q[1] - p[1], q[0] - p[0]) * 180) / Math.PI };
    }
    left -= l;
  }
  return { p: pts[0], deg: 0 };
}

/** SVG path with rounded corners, plus the point and direction halfway along it. */
export function drawRoute(pts: Pt[]): Drawn {
  let d = `M${pts[0][0]},${pts[0][1]}`;
  for (let i = 1; i < pts.length - 1; i++) {
    const [p, c, n] = [pts[i - 1], pts[i], pts[i + 1]];
    const lin = Math.hypot(c[0] - p[0], c[1] - p[1]);
    const lout = Math.hypot(n[0] - c[0], n[1] - c[1]);
    const r = Math.min(RADIUS, lin / 2, lout / 2);
    const a: Pt = [c[0] - ((c[0] - p[0]) / (lin || 1)) * r, c[1] - ((c[1] - p[1]) / (lin || 1)) * r];
    const b: Pt = [c[0] + ((n[0] - c[0]) / (lout || 1)) * r, c[1] + ((n[1] - c[1]) / (lout || 1)) * r];
    d += ` L${a[0]},${a[1]} Q${c[0]},${c[1]} ${b[0]},${b[1]}`;
  }
  const last = pts[pts.length - 1];
  d += ` L${last[0]},${last[1]}`;
  let total = 0;
  for (let i = 1; i < pts.length; i++) total += Math.hypot(pts[i][0] - pts[i - 1][0], pts[i][1] - pts[i - 1][1]);
  let half = total / 2;
  for (let i = 1; i < pts.length; i++) {
    const [p, q] = [pts[i - 1], pts[i]];
    const l = Math.hypot(q[0] - p[0], q[1] - p[1]);
    if (half <= l || i === pts.length - 1) {
      const t = l ? Math.min(1, half / l) : 0;
      return {
        d,
        mid: [p[0] + (q[0] - p[0]) * t, p[1] + (q[1] - p[1]) * t],
        deg: (Math.atan2(q[1] - p[1], q[0] - p[0]) * 180) / Math.PI,
        pts,
      };
    }
    half -= l;
  }
  return { d, mid: pts[0], deg: 0, pts };
}
