// [custom] Site-to-site trunks: traffic between two site boxes ("Not in a site" counts as one)
// drawn as one line between the boxes, with the connections behind it shown on demand.
import { TrafficEdge } from "./traffic";

export type Trunk = {
  /** "<box>|<box>", boxes sorted. */
  key: string;
  /** Box ids, a < b. */
  a: string;
  b: string;
  bytes: number;
  conns: number;
  drops: number;
  /** Bytes from a's site to b's and back (by the side that started the connection). */
  ab: number;
  ba: number;
  /** The connections behind it, most bytes first. */
  members: TrafficEdge[];
  /** Every member comes from the dimmed group. */
  quiet: boolean;
};

export const trunkKey = (x: string, y: string) => (x < y ? `${x}|${y}` : `${y}|${x}`);

/**
 * Splits the window's edges into those drawn one by one and trunks. An edge between two
 * different boxes goes into its trunk unless `open(edge, trunkKey)` says to show it alone
 * (e.g. it touches the selected node, or its trunk was expanded).
 */
export function bundleTrunks(
  edges: TrafficEdge[],
  boxOf: (node: string) => string | undefined,
  open: (e: TrafficEdge, key: string) => boolean = () => false,
): { single: TrafficEdge[]; trunks: Trunk[] } {
  const single: TrafficEdge[] = [];
  const byKey = new Map<string, Trunk>();
  for (const e of edges) {
    const x = boxOf(e.a);
    const y = boxOf(e.b);
    if (!x || !y || x === y) {
      single.push(e);
      continue;
    }
    const key = trunkKey(x, y);
    if (open(e, key)) {
      single.push(e);
      continue;
    }
    let t = byKey.get(key);
    if (!t) {
      const [a, b] = x < y ? [x, y] : [y, x];
      t = { key, a, b, bytes: 0, conns: 0, drops: 0, ab: 0, ba: 0, members: [], quiet: true };
      byKey.set(key, t);
    }
    t.bytes += e.bytes;
    t.conns += e.conns;
    t.drops += e.drops;
    if (x === t.a) t.ab += e.bytes;
    else t.ba += e.bytes;
    t.members.push(e);
    t.quiet = t.quiet && e.quiet;
  }
  const trunks = Array.from(byKey.values()).sort((p, q) => (p.key < q.key ? -1 : 1));
  for (const t of trunks) t.members.sort((p, q) => q.bytes - p.bytes);
  return { single, trunks };
}

/** Stroke width of a trunk (wider than single edges: 2.5–10 px). */
export const trunkWidth = (bytes: number) => Math.min(10, 2.5 + 1.3 * Math.log10(1 + bytes / 2000));
