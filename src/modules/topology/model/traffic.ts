// Turns traffic events into node-to-node segments per minute and aggregates
// them for a time window.
import { TopoModel } from "./placement";
import { TopoFlow } from "./types";

export const PROTO: Record<number, string> = { 1: "ICMP", 6: "TCP", 17: "UDP", 58: "ICMPv6" };

export type Segment = {
  /** Minute index (ms / 60000). */
  m: number;
  a: string;
  b: string;
  bytes: number;
  conns: number;
  drops: number;
  port?: number;
  proto: string;
  /** Group IDs of the source peer (for the quiet filter). */
  srcGroups: string[];
  /** Nodes of the original source and destination (before splitting at a routing peer). */
  src: string;
  dst: string;
  reporter: string;
  /** Routing peer node the traffic went through. */
  via?: string;
  policyId?: string;
};

const minute = (t: number) => Math.floor(t / 60000);

/** Node of a flow endpoint: by NetBird ID first, else by address. */
export function endpointNode(
  model: TopoModel,
  id: string | undefined,
  ip: string,
): string | null {
  if (id && model.byRef[id] && model.nodes[model.byRef[id]]) {
    const n = model.nodes[model.byRef[id]];
    // a subnet resource ID only says "somewhere in the LAN": a known host wins
    if (n.kind !== "lan") return n.id;
    const byIp = model.nodeOf(ip);
    return byIp ?? n.id;
  }
  return model.nodeOf(ip);
}

/**
 * Both ends of a mesh connection report it, routing peers report forwarded
 * traffic too. One row per (minute, src, dst, port, protocol) is kept: the
 * one reported by a routing peer as ingress when there is one, with the
 * largest byte and connection counts seen.
 */
export function dedupeFlows(model: TopoModel, flows: TopoFlow[]): TopoFlow[] {
  const out = new Map<string, TopoFlow>();
  for (const x of flows) {
    const k = [minute(x.t), x.srcIp, x.dstIp, x.dstPort ?? "", x.protocol].join("|");
    const o = out.get(k);
    const isRouter = !!model.routerOf[x.reporter];
    if (!o) {
      out.set(k, { ...x });
      continue;
    }
    const keepNew = isRouter && x.direction === "INGRESS";
    const base = keepNew ? { ...x } : o;
    base.bytes = Math.max(o.bytes, x.bytes);
    base.starts = Math.max(o.starts, x.starts);
    base.ends = Math.max(o.ends, x.ends);
    base.drops = Math.max(o.drops, x.drops);
    base.srcId ??= o.srcId ?? x.srcId;
    base.dstId ??= o.dstId ?? x.dstId;
    base.policyId ??= o.policyId ?? x.policyId;
    out.set(k, base);
  }
  return Array.from(out.values());
}

export function buildSegments(model: TopoModel, flows: TopoFlow[]): Segment[] {
  const segs: Segment[] = [];
  for (const x of dedupeFlows(model, flows)) {
    const a = endpointNode(model, x.srcId, x.srcIp);
    const b = endpointNode(model, x.dstId, x.dstIp);
    if (!a || !b || a === b) continue;
    const A = model.nodes[a];
    const B = model.nodes[b];
    const base = {
      m: minute(x.t),
      bytes: x.bytes,
      conns: Math.max(x.starts, x.ends, x.drops ? 1 : 0),
      drops: x.drops,
      port: x.dstPort,
      proto: PROTO[x.protocol] ?? String(x.protocol),
      srcGroups: A.groups ?? [],
      src: a,
      dst: b,
      reporter: x.reporter,
      policyId: x.policyId,
    };
    const rep = model.byRef[x.reporter];
    // traffic forwarded by a routing peer to a non-peer is drawn through it
    if (
      rep &&
      model.routerOf[x.reporter] &&
      rep !== a &&
      rep !== b &&
      B.kind !== "peer" &&
      B.kind !== "proxy"
    ) {
      segs.push({ ...base, a, b: rep, via: rep });
      segs.push({ ...base, a: rep, b, via: rep });
    } else {
      segs.push({ ...base, a, b });
    }
  }
  return segs;
}

export type TrafficEdge = {
  id: string;
  a: string;
  b: string;
  bytes: number;
  conns: number;
  drops: number;
  ports: string[];
  via?: string;
  /** Every segment comes from a peer of the quiet group. */
  quiet: boolean;
  services: string[];
};

export type WindowOptions = {
  /** Last minute of the window (inclusive). */
  end: number;
  /** Window length in minutes. */
  span: number;
  quietGroup?: string;
};

export const inWindow = (s: Segment, w: { end: number; span: number }) =>
  s.m > w.end - w.span && s.m <= w.end;

export function aggregateWindow(
  segs: Segment[],
  w: WindowOptions,
  servicesOf: (s: Segment) => string[] = () => [],
): TrafficEdge[] {
  const agg = new Map<string, TrafficEdge & { _ports: Set<string>; _svc: Set<string> }>();
  for (const s of segs) {
    if (!inWindow(s, w)) continue;
    const k = `${s.a}>${s.b}`;
    let o = agg.get(k);
    if (!o) {
      o = {
        id: k,
        a: s.a,
        b: s.b,
        bytes: 0,
        conns: 0,
        drops: 0,
        ports: [],
        via: s.via,
        quiet: true,
        services: [],
        _ports: new Set(),
        _svc: new Set(),
      };
      agg.set(k, o);
    }
    o.bytes += s.bytes;
    o.conns += s.conns;
    o.drops += s.drops;
    if (s.port != null) o._ports.add(`${s.proto} ${s.port}`);
    else o._ports.add(s.proto);
    for (const d of servicesOf(s)) o._svc.add(d);
    o.quiet = o.quiet && !!w.quietGroup && s.srcGroups.includes(w.quietGroup);
  }
  return Array.from(agg.values()).map(({ _ports, _svc, ...e }) => ({
    ...e,
    ports: Array.from(_ports),
    services: Array.from(_svc),
  }));
}

/** Stroke width from bytes (log scale, 1.2–7 px). */
export const edgeWidth = (bytes: number) =>
  Math.min(7, 1.2 + Math.log10(1 + bytes / 2000));

/** Dash animation duration from connections (more = faster). */
export const edgeDuration = (conns: number) =>
  Math.max(0.35, 2.4 - Math.log2(1 + conns) * 0.35);

export function minuteRange(segs: Segment[]): [number, number] | null {
  if (!segs.length) return null;
  let lo = Infinity;
  let hi = -Infinity;
  for (const s of segs) {
    if (s.m < lo) lo = s.m;
    if (s.m > hi) hi = s.m;
  }
  return [lo, hi];
}

export const formatBytes = (b: number) =>
  b >= 1e9
    ? `${(b / 1e9).toFixed(1)} GB`
    : b >= 1e6
    ? `${(b / 1e6).toFixed(1)} MB`
    : b >= 1e3
    ? `${(b / 1e3).toFixed(1)} kB`
    : `${Math.round(b)} B`;
