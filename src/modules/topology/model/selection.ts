// Services, policies and groups on the topology: which nodes they touch,
// which paths they take and which traffic they match.
import { cidr, inCidr } from "./ip";
import { INTERNET, lanNodeId, Site, TopoModel } from "./placement";
import { inWindow, Segment } from "./traffic";
import { TopoGroup, TopologyInput, TopoPolicy, TopoRule, TopoService, TopoTarget } from "./types";

/* ---------------- services ---------------- */

export type Access = "netbird" | "sso" | "password" | "open" | "mixed" | "l4";

export type ServiceTarget = TopoTarget & { node: string | null };

export type ServiceView = TopoService & {
  tg: ServiceTarget[];
  access: Access;
  /** Proxy nodes of the service's cluster. */
  proxies: string[];
  /** LAN nodes of an L4 service's allowed ranges. */
  clients: string[];
  l4: boolean;
};

export function targetNode(model: TopoModel, t: TopoTarget): string | null {
  if (t.direct) return INTERNET;
  if (t.targetId && model.byRef[t.targetId]) {
    const n = model.nodes[model.byRef[t.targetId]];
    if (n && n.kind !== "lan") return n.id;
  }
  return t.host ? model.nodeOf(t.host) : null;
}

export function accessOf(s: TopoService): Access {
  if (s.mode && s.mode !== "http") return "l4";
  if (s.private) return "netbird";
  if (!s.sso) return s.password || s.pin ? "password" : "open";
  return s.targets.some((t) => t.access === "bypass") ? "mixed" : "sso";
}

export function buildServices(model: TopoModel, services: TopoService[]): ServiceView[] {
  const proxiesOf = (cluster: string) =>
    Object.values(model.nodes)
      .filter((n) => n.kind === "proxy" && n.cluster === cluster)
      .map((n) => n.id);
  return services.map((s) => {
    const l4 = !!s.mode && s.mode !== "http";
    const tg = s.targets.map((t) => ({
      ...t,
      port: t.port || (t.protocol === "https" ? 443 : 80),
      node: targetNode(model, t),
    }));
    const clients = l4
      ? Array.from(
          new Set(
            s.allowedCidrs
              .map((c) => {
                const cc = cidr(c);
                if (!cc) return null;
                const site = model.sites.find(
                  (x) =>
                    x.subnets.some((sn) => sn.net === cc.net && sn.bits === cc.bits) ||
                    x.subnets.some((sn) => inCidr(c.split("/")[0], sn)),
                );
                return site && model.nodes[lanNodeId(site.id)] ? lanNodeId(site.id) : null;
              })
              .filter((x): x is string => !!x),
          ),
        )
      : [];
    return { ...s, tg, access: accessOf(s), proxies: proxiesOf(s.cluster), clients, l4 };
  });
}

export const accessLabel = (s: ServiceView) =>
  s.access === "l4"
    ? s.mode.toUpperCase()
    : s.access === "netbird"
    ? "NETBIRD"
    : s.access === "sso"
    ? "SSO"
    : s.access === "password"
    ? "PASSWORD"
    : s.access === "mixed"
    ? "MIXED"
    : "OPEN";

/**
 * Groups a service is limited to: the peer's groups for NetBird-only services, the user's groups
 * for SSO. null = not limited by group (no NetBird auth, L4, or SSO for every signed-in user).
 */
export function serviceGroups(s: TopoService): string[] | null {
  if (s.mode && s.mode !== "http") return null;
  if (s.private) return s.accessGroups; // empty = nobody, the server refuses
  return s.sso && s.ssoGroups.length ? s.ssoGroups : null;
}

export type GroupServices<S> = {
  /** Services that name the group. */
  own: S[];
  /** Services that name the group "All", which every peer is in. */
  viaAll: S[];
  /** SSO without a group list: every signed-in user. */
  anyUser: S[];
  /** Web services without NetBird auth (own login, password or none). */
  open: S[];
};

/** Which web services the members of a group can open, and why. L4 services know no groups. */
export function groupServices<S extends TopoService>(
  services: S[],
  groups: TopoGroup[],
  gid: string,
): GroupServices<S> {
  const all = groups.find((g) => g.name === "All")?.id;
  const out: GroupServices<S> = { own: [], viaAll: [], anyUser: [], open: [] };
  for (const s of [...services].sort((a, b) => a.domain.localeCompare(b.domain))) {
    if (s.mode && s.mode !== "http") continue;
    const allowed = serviceGroups(s);
    if (!allowed) (s.sso ? out.anyUser : out.open).push(s);
    else if (allowed.includes(gid)) out.own.push(s);
    else if (all && allowed.includes(all)) out.viaAll.push(s);
  }
  return out;
}

/** Index: "host:port" → services with a target there. */
export function serviceIndex(sv: ServiceView[]) {
  const byTarget = new Map<string, ServiceView[]>();
  const atNode = new Map<string, ServiceView[]>();
  for (const s of sv) {
    for (const t of s.tg) {
      const k = `${t.host}:${t.port}`;
      const l = byTarget.get(k) ?? [];
      if (!l.includes(s)) l.push(s);
      byTarget.set(k, l);
      if (t.node) {
        const n = atNode.get(t.node) ?? [];
        if (!n.includes(s)) n.push(s);
        atNode.set(t.node, n);
      }
    }
  }
  return { byTarget, atNode };
}

/**
 * Services a segment belongs to: the segment leaves a proxy of the service
 * (directly or via a routing peer) towards one of its targets.
 */
export function segmentServices(sv: ServiceView[], s: Segment): string[] {
  const out: string[] = [];
  for (const v of sv) {
    if (!v.proxies.includes(s.src)) continue;
    if (v.tg.some((t) => t.node === s.dst && (s.port === undefined || t.port === s.port)))
      out.push(v.domain);
  }
  return out;
}

export type Leg = {
  a: string;
  b: string;
  label: string;
  live: boolean;
  kind?: "entry" | "policy";
  /** Declared but never visible in traffic events (public clients, direct upstream). */
  unseen?: boolean;
};

function uniqLegs(legs: Leg[]): Leg[] {
  const m = new Map<string, Leg>();
  for (const l of legs) {
    const k = `${l.a}>${l.b}`;
    const o = m.get(k);
    if (!o) m.set(k, { ...l });
    else {
      if (l.label && !o.label.split(", ").includes(l.label))
        o.label += (o.label ? ", " : "") + l.label;
      o.live = o.live || l.live;
      o.kind = o.kind ?? l.kind;
      o.unseen = !!o.unseen && !!l.unseen;
    }
  }
  return Array.from(m.values());
}

/** Path legs of a service in a window: entry → proxy → routing peer → target. */
export function servicePath(
  model: TopoModel,
  s: ServiceView,
  segs: Segment[],
  w: { end: number; span: number },
  servicesOf: (seg: Segment) => string[],
): Leg[] {
  const used = segs.filter((x) => inWindow(x, w) && servicesOf(x).includes(s.domain));
  const legs: Leg[] = [];
  if (s.l4) {
    for (const c of s.clients)
      for (const p of s.proxies)
        legs.push({ a: c, b: p, label: `:${s.listen_port ?? ""}`, live: used.length > 0, kind: "entry" });
  } else {
    for (const p of s.proxies) {
      const host = model.nodes[p]?.sameHostOf ?? p;
      if (!s.private)
        legs.push({ a: INTERNET, b: p, label: s.sso ? "public · SSO" : "public", live: false, kind: "entry", unseen: true });
      const seen = new Set<string>();
      for (const x of segs) {
        if (!inWindow(x, w) || x.b !== host || x.a === p) continue;
        if (x.port !== 443 && x.port !== 80) continue;
        seen.add(x.a);
      }
      for (const a of seen)
        legs.push({ a, b: p, label: "→ proxy :443 (any service)", live: true, kind: "entry" });
    }
  }
  for (const t of s.tg) {
    const tn: string | null = t.node;
    if (!tn) continue;
    const label = `${t.protocol || ""} :${t.port}`.trim();
    for (const p of s.proxies) {
      if (t.direct) {
        legs.push({ a: p, b: tn, label: `direct ${t.host}:${t.port}`, live: false, unseen: true });
        continue;
      }
      const tSite: string | null = model.nodes[tn]?.siteId ?? null;
      const seenVia = Array.from(
        new Set(used.filter((x) => x.a === p && x.via).map((x) => x.via as string)),
      );
      const site: Site | undefined = model.sites.find((x) => x.id === tSite);
      const targetIsRouter = !!site?.routerIds.includes(tn);
      const vias: string[] = seenVia.length
        ? seenVia
        : site && !targetIsRouter && model.nodes[tn]?.kind !== "peer"
        ? site.routerIds.filter((id: string) => !!model.nodes[id])
        : [];
      if (vias.length) {
        for (const v of vias) {
          legs.push({ a: p, b: v, label: "", live: seenVia.length > 0 });
          legs.push({ a: v, b: tn, label, live: seenVia.length > 0 });
        }
      } else legs.push({ a: p, b: tn, label, live: used.length > 0 });
    }
  }
  return uniqLegs(legs);
}

/** Bytes per service domain in the window, counting the leg towards the target once. */
export function liveByService(
  segs: Segment[],
  w: { end: number; span: number },
  servicesOf: (seg: Segment) => string[],
): Record<string, number> {
  const out: Record<string, number> = {};
  for (const s of segs) {
    if (!inWindow(s, w)) continue;
    if (s.via && s.b === s.via) continue; // count the router → target leg only
    const d = servicesOf(s);
    for (const x of d) out[x] = (out[x] ?? 0) + s.bytes / d.length;
  }
  return out;
}

/* ---------------- groups and policies ---------------- */

export function resourceNode(model: TopoModel, id: string): string | null {
  const n = model.byRef[id];
  if (!n || !model.nodes[n]) return null;
  return n;
}

export function groupNodes(model: TopoModel, g: TopoGroup | undefined): string[] {
  if (!g) return [];
  const out = new Set<string>();
  for (const p of g.peers) if (model.nodes[p]) out.add(p);
  for (const r of g.resources) {
    const n = resourceNode(model, r);
    if (n) out.add(n);
  }
  return Array.from(out);
}

export function policySides(
  model: TopoModel,
  groups: Map<string, TopoGroup>,
  p: TopoPolicy,
): { src: Set<string>; dst: Set<string> } {
  const src = new Set<string>();
  const dst = new Set<string>();
  for (const r of p.rules) {
    if (r.enabled === false) continue;
    r.sources.forEach((g) => groupNodes(model, groups.get(g)).forEach((n) => src.add(n)));
    if (r.srcResource) {
      const n = resourceNode(model, r.srcResource);
      if (n) src.add(n);
    }
    r.destinations.forEach((g) => groupNodes(model, groups.get(g)).forEach((n) => dst.add(n)));
    if (r.dstResource) {
      const n = resourceNode(model, r.dstResource);
      if (n) dst.add(n);
    }
  }
  return { src, dst };
}

function ruleSides(model: TopoModel, groups: Map<string, TopoGroup>, r: TopoRule) {
  return policySides(model, groups, {
    id: "",
    name: "",
    enabled: true,
    rules: [r],
  });
}

/**
 * A node is on a policy side when the side names it, or when the side names a
 * site's LAN area (subnet resource) and the node has an address in that LAN.
 */
export function inSide(model: TopoModel, side: Set<string>, nodeId: string): boolean {
  if (side.has(nodeId)) return true;
  const n = model.nodes[nodeId];
  if (!n?.siteId || !side.has(lanNodeId(n.siteId))) return false;
  const site = model.sites.find((x) => x.id === n.siteId);
  const addrs = n.kind === "res" ? [n.sub] : n.addrs;
  return !!site && addrs.some((a) => site.subnets.some((c) => inCidr(a, c)));
}

function portAllowed(r: TopoRule, port: number | undefined) {
  if (!r.ports.length && !r.port_ranges.length) return true;
  if (port === undefined) return false;
  return (
    r.ports.some((p) => Number(p) === port) ||
    r.port_ranges.some((x) => port >= x.start && port <= x.end)
  );
}

/**
 * Does a segment fall under the policy? By the rule ID the reporter sent when
 * there is one, otherwise by sources, destinations, protocol and port – kernel
 * peers report no rule IDs, so this is inferred.
 */
export function policyMatches(
  model: TopoModel,
  groups: Map<string, TopoGroup>,
  p: TopoPolicy,
  s: Segment,
): boolean {
  if (s.policyId) return s.policyId === p.id;
  const src = s.src;
  return p.rules.some((r) => {
    if (r.enabled === false) return false;
    const sides = ruleSides(model, groups, r);
    const dstNode = s.dst;
    const fwd = inSide(model, sides.src, src) && inSide(model, sides.dst, dstNode);
    const back = r.bidirectional && inSide(model, sides.dst, src) && inSide(model, sides.src, dstNode);
    if (!fwd && !back) return false;
    const proto = r.protocol.toLowerCase();
    if (proto !== "all" && proto !== s.proto.toLowerCase()) return false;
    return portAllowed(r, s.port);
  });
}

export const MAX_POLICY_PAIRS = 40;

export const rulePorts = (r: TopoRule) =>
  r.protocol === "all"
    ? "all"
    : `${r.protocol}${r.ports.length ? " " + r.ports.join(",") : ""}${
        r.port_ranges.length ? " " + r.port_ranges.map((x) => `${x.start}-${x.end}`).join(",") : ""
      }`;

/** Legs of a policy: source → destination (via routing peers for LAN targets). */
export function policyLegs(
  model: TopoModel,
  groups: Map<string, TopoGroup>,
  p: TopoPolicy,
  segs: Segment[],
  w: { end: number; span: number },
): { legs: Leg[]; pairs: number; matching: Segment[]; src: Set<string>; dst: Set<string> } {
  const { src, dst } = policySides(model, groups, p);
  const matching = segs.filter((x) => inWindow(x, w) && policyMatches(model, groups, p, x));
  const pairs: [string, string][] = [];
  for (const a of Array.from(src)) for (const b of Array.from(dst)) if (a !== b) pairs.push([a, b]);
  const legs: Leg[] = [];
  if (pairs.length <= MAX_POLICY_PAIRS) {
    const label = p.rules.filter((r) => r.enabled !== false).map(rulePorts).join(" · ");
    for (const [a, b] of pairs) {
      const B = model.nodes[b];
      const routed = (B.kind === "res" || B.kind === "lan") && B.siteId;
      const live = matching.some(
        (x) => x.src === a && (x.dst === b || (!!routed && model.nodes[x.dst]?.siteId === B.siteId)),
      );
      const site = routed ? model.sites.find((s) => s.id === B.siteId) : undefined;
      if (site && site.routerIds.length) {
        for (const r of site.routerIds) {
          if (!model.nodes[r]) continue;
          legs.push({ a, b: r, label: "", live, kind: "policy" });
          legs.push({ a: r, b, label, live, kind: "policy" });
        }
      } else legs.push({ a, b, label, live, kind: "policy" });
    }
  } else {
    for (const x of matching)
      legs.push({ a: x.a, b: x.b, label: `${x.proto} ${x.port ?? ""}`.trim(), live: true, kind: "policy" });
  }
  return { legs: uniqLegs(legs), pairs: pairs.length, matching, src, dst };
}

export function policiesUsingGroup(policies: TopoPolicy[], gid: string) {
  return policies.filter((p) =>
    p.rules.some((r) => r.sources.includes(gid) || r.destinations.includes(gid)),
  );
}

/* ---------------- selector ---------------- */

export type PickKind = "svc" | "pol" | "grp" | "peer" | "net";
export type Pick = { t: PickKind; id: string };

export type SelectorItem = Pick & {
  title: string;
  meta: string;
  tag?: string;
  live?: number;
  off?: boolean;
};

export function selectorItems(
  model: TopoModel,
  input: TopologyInput,
  sv: ServiceView[],
  live: Record<string, number>,
): Record<PickKind, SelectorItem[]> {
  const groups = new Map(input.groups.map((g) => [g.id, g]));
  const gname = (id: string) => groups.get(id)?.name ?? id;
  const nodeName = (id: string | null) => (id && model.nodes[id] ? model.nodes[id].name : "");
  const tgtSummary = (s: ServiceView) => {
    const ns = Array.from(
      new Set(s.tg.map((t) => (t.node ? `${nodeName(t.node)} :${t.port}` : `${t.host}:${t.port}`))),
    );
    return ns.slice(0, 2).join(", ") + (ns.length > 2 ? " …" : "");
  };
  const svc = sv
    .map((s) => ({
      t: "svc" as const,
      id: s.id,
      title: s.domain,
      tag: accessLabel(s),
      meta: `→ ${tgtSummary(s)} · ${s.cluster.split(".")[0]}`,
      live: live[s.domain] ?? 0,
      off: !(s.enabled && s.status === "active"),
    }))
    .sort((a, b) => b.live - a.live || a.title.localeCompare(b.title));
  const pol = input.policies.map((p) => ({
    t: "pol" as const,
    id: p.id,
    title: p.name,
    tag: p.enabled ? undefined : "OFF",
    meta: p.rules
      .map(
        (r) =>
          `${r.sources.map(gname).join(", ") || "–"} → ${[
            ...r.destinations.map(gname),
            r.dstResource ? nodeName(resourceNode(model, r.dstResource)) || "resource" : null,
          ]
            .filter(Boolean)
            .join(", ")} · ${rulePorts(r)}`,
      )
      .join(" | "),
    off: !p.enabled,
  }));
  const grp = input.groups
    .map((g) => {
      const used = policiesUsingGroup(input.policies, g.id).length;
      const opens = groupServices(input.services, input.groups, g.id).own.length;
      return {
        t: "grp" as const,
        id: g.id,
        title: g.name,
        meta: `${g.peers.length} peer${g.peers.length === 1 ? "" : "s"} · ${g.resources.length} resource${
          g.resources.length === 1 ? "" : "s"
        } · ${used} polic${used === 1 ? "y" : "ies"} · ${opens} service${opens === 1 ? "" : "s"}`,
      };
    })
    .sort((a, b) => a.title.localeCompare(b.title));
  const siteName = (id: string | null) => model.sites.find((s) => s.id === id)?.name;
  const peer = Object.values(model.nodes)
    .filter((n) => n.kind === "peer" || n.kind === "proxy")
    .map((n) => ({
      t: "peer" as const,
      id: n.id,
      title: n.name,
      meta: `${n.sub} · ${siteName(n.siteId) ?? "not in a site"}`,
    }))
    .sort((a, b) => a.title.localeCompare(b.title));
  const net = model.sites.map((s) => ({
    t: "net" as const,
    id: s.id,
    title: s.name,
    meta: `${s.routerIds.length} routing peer${s.routerIds.length === 1 ? "" : "s"} · ${
      s.subnets.map((c) => c.s).join(", ") || "no subnet resources"
    }`,
  }));
  return { svc, pol, grp, peer, net };
}

export function filterItems(items: SelectorItem[], q: string) {
  const s = q.trim().toLowerCase();
  if (!s) return items;
  return items.filter((i) => `${i.title} ${i.meta}`.toLowerCase().includes(s));
}
