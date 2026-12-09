// Places every peer, hidden proxy peer and network resource into a "site"
// (= a NetBird network) using only NetBird data, and records why.
//
// Rules, strongest first:
//  1. a routing peer of network N is in site N;
//  2. a connection IP inside one of N's subnet resources puts the peer in N
//     (and "inside resource X" when that IP is a /32 resource of N);
//  3. the same public connection IP as N's routing peers puts it in N –
//     strong with a LAN address in N's subnets, weak (amber) without;
//  4. hidden proxy peers only: a private connection IP inside exactly one
//     peer's own (non-site) range = same host as that peer → that peer's site.
// Everything else is "not in a site".
import {
  Cidr,
  cidr,
  hostAddrs,
  inCidr,
  ip4,
  isMulticast,
  isPrivate,
} from "./ip";
import { TopologyInput, TopoPeer, TopoResource } from "./types";

export type Strength = "strong" | "weak" | "none";

export type Site = {
  id: string;
  networkId: string;
  name: string;
  description?: string;
  subnets: (Cidr & { resource: string; resourceId: string })[];
  routerIds: string[];
  routerConnIps: string[];
  cities: string[];
  hosts: TopoResource[];
};

export type NodeKind = "peer" | "proxy" | "res" | "lan" | "internet";

export type TopoNode = {
  id: string;
  kind: NodeKind;
  name: string;
  /** Second line: mesh IP, resource address or ranges. */
  sub: string;
  siteId: string | null;
  strength: Strength;
  why: string[];
  os?: string;
  online?: boolean;
  groups?: string[];
  router?: boolean;
  conn?: string;
  geo?: string;
  addrs: string[];
  /** Name of the resource/host this one runs inside. */
  parent?: string;
  sameHostOf?: string;
  /** Drawn inside the site's LAN area. */
  inLan?: boolean;
  /** Resources merged into this peer (same LAN address). */
  alsoRes?: { id: string; name: string }[];
  cluster?: string;
  /** Peer/proxy/resource ID in NetBird. */
  refId?: string;
};

export type TopoModel = {
  sites: Site[];
  nodes: Record<string, TopoNode>;
  /** peer id → site id for routing peers. */
  routerOf: Record<string, string>;
  /** NetBird IDs (peer, hidden proxy peer, resource) → node id. */
  byRef: Record<string, string>;
  /** Node for an IP, or null. */
  nodeOf: (ip: string) => string | null;
};

export const peerNodeId = (id: string) => id;
export const proxyNodeId = (id: string) => `proxy:${id}`;
export const resNodeId = (id: string) => `res:${id}`;
export const lanNodeId = (siteId: string) => `lan:${siteId}`;
export const INTERNET = "internet";

const isSubnetResource = (r: TopoResource) =>
  !!r.address && !r.address.endsWith("/32") && cidr(r.address) !== null &&
  r.address.includes("/");
const isHostResource = (r: TopoResource) =>
  !!r.address &&
  (r.address.endsWith("/32") || (!r.address.includes("/") && ip4(r.address) !== null));
const hostIp = (r: TopoResource) => r.address.split("/")[0];

export function buildSites(input: TopologyInput): Site[] {
  const peerById = new Map(input.peers.map((p) => [p.id, p]));
  return input.networks.map((n) => {
    const subnets = n.resources
      .filter(isSubnetResource)
      .map((r) => ({ ...(cidr(r.address) as Cidr), resource: r.name, resourceId: r.id }))
      .sort((a, b) => b.bits - a.bits);
    const routers = n.routers
      .map((id) => peerById.get(id))
      .filter((p): p is TopoPeer => !!p);
    return {
      id: `net:${n.id}`,
      networkId: n.id,
      name: n.name,
      description: n.description,
      subnets,
      routerIds: routers.map((r) => r.id),
      routerConnIps: Array.from(
        new Set(routers.map((r) => r.connection_ip).filter((x): x is string => !!x)),
      ),
      cities: Array.from(
        new Set(routers.map((r) => r.city_name).filter((x): x is string => !!x)),
      ),
      hosts: n.resources.filter(isHostResource),
    };
  });
}

type Placement = Pick<TopoNode, "siteId" | "strength" | "why" | "parent">;

export function placeEntity(
  sites: Site[],
  resByIp: Map<string, { r: TopoResource; siteId: string }>,
  ent: { conn?: string; addrs: string[]; routerOf?: string },
): Placement {
  if (ent.routerOf) {
    const s = sites.find((x) => x.id === ent.routerOf)!;
    return { siteId: s.id, strength: "strong", why: [`routing peer of network ${s.name}`] };
  }
  for (const s of sites) {
    const sub = s.subnets.find((c) => inCidr(ent.conn, c));
    if (sub) {
      const r = ent.conn ? resByIp.get(ent.conn) : undefined;
      const inside = r && r.siteId === s.id ? r.r.name : undefined;
      return {
        siteId: s.id,
        strength: "strong",
        parent: inside,
        why: [
          `connects from ${ent.conn}, inside ${sub.s} (resource ${sub.resource})`,
          ...(inside ? [`${ent.conn} is resource ${inside} → runs inside it`] : []),
        ],
      };
    }
  }
  for (const s of sites) {
    if (ent.conn && s.routerConnIps.includes(ent.conn)) {
      const lan = ent.addrs.find((a) => s.subnets.some((c) => inCidr(a, c)));
      if (lan) {
        const c = s.subnets.find((x) => inCidr(lan, x))!;
        return {
          siteId: s.id,
          strength: "strong",
          why: [
            `same public IP ${ent.conn} as the routing peer(s) of ${s.name}`,
            `has LAN address ${lan} in ${c.s}`,
          ],
        };
      }
      return {
        siteId: s.id,
        strength: "weak",
        why: [
          `same public IP ${ent.conn} as the routing peer(s) of ${s.name}`,
          "no LAN address in the site's subnets – could be guest Wi-Fi or another LAN behind the same router",
        ],
      };
    }
  }
  return {
    siteId: null,
    strength: "none",
    why: [
      ent.conn
        ? `connects from ${ent.conn}${
            isPrivate(ent.conn) ? " (private, matches no network)" : ""
          } – no network matches`
        : "no connection IP known",
    ],
  };
}

export function buildModel(input: TopologyInput): TopoModel {
  const sites = buildSites(input);
  const siteById = new Map(sites.map((s) => [s.id, s]));
  const inAnySubnet = (a: string) => sites.some((s) => s.subnets.some((c) => inCidr(a, c)));
  const resByIp = new Map<string, { r: TopoResource; siteId: string }>();
  for (const s of sites) for (const r of s.hosts) resByIp.set(hostIp(r), { r, siteId: s.id });

  const nodes: Record<string, TopoNode> = {};
  const ipMap = new Map<string, string>();
  const byRef: Record<string, string> = {};
  const mapIps = (id: string, list: string[]) => {
    for (const a of list) if (a && !ipMap.has(a)) ipMap.set(a, id);
  };
  const routerOf: Record<string, string> = {};
  for (const s of sites) for (const r of s.routerIds) routerOf[r] ??= s.id;

  for (const p of input.peers) {
    const addrs = hostAddrs(p.network_addresses);
    const pl = placeEntity(sites, resByIp, {
      conn: p.connection_ip,
      addrs,
      routerOf: routerOf[p.id],
    });
    const id = peerNodeId(p.id);
    nodes[id] = {
      id,
      refId: p.id,
      kind: "peer",
      name: p.name,
      sub: p.ip,
      os: p.os,
      online: p.connected,
      groups: p.groups,
      router: !!routerOf[p.id],
      conn: p.connection_ip,
      geo: [p.city_name, p.country_code].filter(Boolean).join(", "),
      addrs,
      ...pl,
    };
    byRef[p.id] = id;
    // flows come from the mesh IP, a LAN address inside a site subnet, or a public address
    mapIps(id, [p.ip, ...addrs.filter((x) => inAnySubnet(x) || !isPrivate(x))]);
  }

  // same host: a private connection IP inside exactly one peer's own (non-site) range
  const sameHost = (conn?: string): TopoPeer | null => {
    if (!conn || !isPrivate(conn) || inAnySubnet(conn)) return null;
    const hits = input.peers.filter((p) =>
      p.network_addresses.some((a) => {
        const c = cidr(a);
        return !!c && a.includes("/") && c.bits >= 20 && c.bits < 32 && inCidr(conn, c);
      }),
    );
    return hits.length === 1 ? hits[0] : null;
  };

  // Every proxy restart registers a new hidden peer; the old one lingers until management removes it.
  // One node per cluster + host: the connected peer, else the newest (IDs are time-ordered xids).
  const proxyPeers = currentProxyPeers(input.proxyPeers);
  for (const x of proxyPeers) {
    const addrs = hostAddrs(x.network_addresses);
    const id = proxyNodeId(x.id);
    const same = proxyPeers.filter((y) => y.cluster === x.cluster);
    const num = same.length > 1 ? ` #${same.indexOf(x) + 1}` : "";
    let pl = placeEntity(sites, resByIp, { conn: x.connection_ip, addrs });
    let sameHostOf: string | undefined;
    const host = !pl.siteId ? sameHost(x.connection_ip) : null;
    if (host && nodes[host.id]?.siteId) {
      const range = host.network_addresses.find((z) => inCidr(x.connection_ip, cidr(z)));
      sameHostOf = host.id;
      pl = {
        siteId: nodes[host.id].siteId,
        strength: "strong",
        parent: host.name,
        why: [
          `connects from ${x.connection_ip}, inside ${host.name}'s own range ${range}`,
          `→ runs on the same host as ${host.name}`,
        ],
      };
    }
    nodes[id] = {
      id,
      refId: x.id,
      kind: "proxy",
      name: `proxy ${x.cluster.split(".")[0]}${num}`,
      cluster: x.cluster,
      sub: x.ip,
      conn: x.connection_ip,
      online: x.connected,
      addrs,
      geo: [x.city_name, x.country_code].filter(Boolean).join(", "),
      sameHostOf,
      ...pl,
    };
    byRef[x.id] = id;
    mapIps(id, [x.ip, ...addrs.filter(inAnySubnet)]);
  }

  for (const s of sites) {
    for (const r of s.hosts) {
      const id = resNodeId(r.id);
      const ip = hostIp(r);
      nodes[id] = {
        id,
        refId: r.id,
        kind: "res",
        name: r.name,
        sub: ip,
        siteId: s.id,
        strength: "strong",
        why: [`network resource of ${s.name}`],
        addrs: [ip],
      };
      byRef[r.id] ??= id;
      if (!ipMap.has(ip)) ipMap.set(ip, id);
    }
    if (s.subnets.length) {
      const lid = lanNodeId(s.id);
      const ranges = s.subnets.map((c) => c.s).join(", ");
      nodes[lid] = {
        id: lid,
        kind: "lan",
        name: "other hosts",
        sub: ranges,
        siteId: s.id,
        strength: "strong",
        why: [`addresses in ${ranges} that are no resource`],
        addrs: [],
      };
      for (const c of s.subnets) byRef[c.resourceId] ??= lid;
    }
  }

  // a peer with a LAN address in its site's subnets sits in that LAN;
  // a resource with the same address is that peer
  for (const n of Object.values(nodes)) {
    if ((n.kind !== "peer" && n.kind !== "proxy") || !n.siteId) continue;
    const subs = siteById.get(n.siteId)!.subnets;
    const own = [...n.addrs, n.conn].filter(
      (a): a is string => !!a && subs.some((c) => inCidr(a, c)),
    );
    n.inLan = !n.router && (own.length > 0 || !!n.sameHostOf);
    const mine = n.addrs.filter((a) => subs.some((c) => inCidr(a, c)));
    for (const r of Object.values(nodes)) {
      if (r.kind === "res" && r.siteId === n.siteId && mine.includes(r.sub)) {
        n.alsoRes = [...(n.alsoRes ?? []), { id: r.refId!, name: r.name }];
        delete nodes[r.id];
        ipMap.set(r.sub, n.id);
        byRef[r.refId!] = n.id;
        n.why.push(`network resource ${r.name} has its address ${r.sub} → shown as this peer`);
        if (n.parent === r.name) n.parent = undefined;
      }
    }
  }

  nodes[INTERNET] = {
    id: INTERNET,
    kind: "internet",
    name: "Internet",
    sub: "public addresses",
    siteId: null,
    strength: "none",
    why: ["any public address that is no peer"],
    addrs: [],
  };

  const nodeOf = (ip: string): string | null => {
    const hit = ipMap.get(ip);
    if (hit) return hit;
    for (const s of sites) if (s.subnets.some((c) => inCidr(ip, c))) return lanNodeId(s.id);
    if (ip4(ip) !== null && !isPrivate(ip) && !isMulticast(ip)) return INTERNET;
    return null;
  };

  return { sites, nodes, routerOf, byRef, nodeOf };
}

/** Peers and proxies that could not be placed, and weak guesses. */
export function placementSummary(model: TopoModel) {
  const all = Object.values(model.nodes);
  return {
    unplaced: all.filter((n) => (n.kind === "peer" || n.kind === "proxy") && !n.siteId),
    weak: all.filter((n) => n.strength === "weak"),
  };
}

/** Hidden proxy peers that stand for a running proxy: per cluster and host, the connected one, else the newest. */
export function currentProxyPeers<T extends { id: string; cluster: string; connected?: boolean; connection_ip?: string; network_addresses: string[] }>(list: T[]): T[] {
  const hostKey = (x: T) =>
    x.network_addresses.map((a) => a.split("/")[0]).filter((a) => !/^172\.1[7-9]\.|^172\.2\d\.|^172\.3[01]\./.test(a) || x.network_addresses.length === 1).sort().join(",") || x.connection_ip || x.id;
  const best = new Map<string, T>();
  for (const x of list) {
    const k = x.cluster + "|" + hostKey(x);
    const o = best.get(k);
    if (!o || (!!x.connected && !o.connected) || (!!x.connected === !!o.connected && x.id > o.id)) best.set(k, x);
  }
  return list.filter((x) => best.get(x.cluster + "|" + hostKey(x)) === x);
}
