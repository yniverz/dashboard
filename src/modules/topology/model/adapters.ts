// Builds the topology model input from NetBird API responses.
import { TrafficEvent } from "@/cloud/traffic-events/interfaces/TrafficEvent";
import { Group } from "@/interfaces/Group";
import { Network, NetworkResource, NetworkRouter } from "@/interfaces/Network";
import { Peer } from "@/interfaces/Peer";
import { Policy } from "@/interfaces/Policy";
import { ReverseProxy, ReverseProxyTargetType } from "@/interfaces/ReverseProxy";
import { splitAddress } from "./ip";
import {
  TopoFlow,
  TopoGroup,
  TopologyInput,
  TopoNetwork,
  TopoPeer,
  TopoPolicy,
  TopoProxyPeer,
  TopoService,
} from "./types";

/** `GET /api/topology` (modified management server). */
export type TopologyResponse = {
  proxy_peers?: {
    id: string;
    name: string;
    ip: string;
    cluster: string;
    connection_ip?: string;
    country_code?: string;
    city_name?: string;
    network_addresses?: (string | { net_ip: string })[];
    connected?: boolean;
  }[];
};

const ids = (list: unknown[] | null | undefined): string[] =>
  (list ?? [])
    .map((x) => (typeof x === "string" ? x : (x as { id?: string })?.id))
    .filter((x): x is string => !!x);

const addrList = (list: (string | { net_ip: string })[] | undefined) =>
  (list ?? []).map((a) => (typeof a === "string" ? a : a.net_ip)).filter(Boolean);

export function toPeers(peers: Peer[]): TopoPeer[] {
  return peers
    .filter((p) => !!p.id)
    .map((p) => ({
      id: p.id as string,
      name: p.name,
      ip: p.ip,
      os: p.os,
      connected: p.connected,
      connection_ip: p.connection_ip,
      city_name: p.city_name,
      country_code: p.country_code,
      network_addresses: addrList(p.network_addresses),
      groups: ids(p.groups as unknown[]),
    }));
}

export function toGroups(groups: Group[]): TopoGroup[] {
  return groups
    .filter((g) => !!g.id)
    .map((g) => ({
      id: g.id as string,
      name: g.name,
      peers: ids(g.peers as unknown[]),
      resources: ids(g.resources as unknown[]),
    }));
}

export function toNetworks(
  networks: Network[],
  routers: Record<string, NetworkRouter[]>,
  resources: NetworkResource[],
  groups: TopoGroup[],
): TopoNetwork[] {
  const resById = new Map(resources.map((r) => [r.id, r]));
  const groupPeers = new Map(groups.map((g) => [g.id, g.peers]));
  return networks.map((n) => {
    const peerIds = new Set<string>();
    for (const r of routers[n.id] ?? []) {
      if (r.enabled === false) continue;
      if (r.peer) peerIds.add(r.peer);
      for (const g of r.peer_groups ?? []) for (const p of groupPeers.get(g) ?? []) peerIds.add(p);
    }
    return {
      id: n.id,
      name: n.name,
      description: n.description,
      routers: Array.from(peerIds),
      resources: (n.resources ?? [])
        .map((id) => resById.get(id))
        .filter((r): r is NetworkResource => !!r && r.enabled !== false)
        .map((r) => ({ id: r.id, name: r.name, address: r.address, type: r.type })),
    };
  });
}

export function toPolicies(policies: Policy[]): TopoPolicy[] {
  return policies
    .filter((p) => !!p.id)
    .map((p) => ({
      id: p.id as string,
      name: p.name,
      description: p.description,
      enabled: p.enabled,
      rules: (p.rules ?? []).map((r) => ({
        enabled: r.enabled !== false,
        sources: ids(r.sources as unknown[]),
        destinations: ids(r.destinations as unknown[]),
        srcResource: r.sourceResource?.id,
        dstResource: r.destinationResource?.id,
        bidirectional: !!r.bidirectional,
        protocol: r.protocol ?? "all",
        ports: r.ports ?? [],
        port_ranges: r.port_ranges ?? [],
        action: r.action ?? "accept",
      })),
    }));
}

export function toServices(services: ReverseProxy[]): TopoService[] {
  return services
    .filter((s) => !!s.id)
    .map((s) => ({
      id: s.id as string,
      domain: s.domain,
      enabled: s.enabled,
      mode: s.mode ?? "http",
      listen_port: s.listen_port,
      private: !!s.private,
      cluster: s.proxy_cluster ?? "",
      status: s.meta?.status ?? "",
      sso: !!s.auth?.bearer_auth?.enabled,
      ssoGroups: s.auth?.bearer_auth?.distribution_groups ?? [],
      accessGroups: s.access_groups ?? [],
      password: !!s.auth?.password_auth?.enabled,
      pin: !!s.auth?.pin_auth?.enabled,
      allowedCidrs: s.access_restrictions?.allowed_cidrs ?? [],
      targets: (s.targets ?? []).map((t) => ({
        type: t.target_type,
        targetId:
          t.target_type === ReverseProxyTargetType.CLUSTER ? undefined : t.target_id,
        host: t.host ?? "",
        port: t.port,
        protocol: t.protocol,
        path: t.path || "/",
        access: t.access_action ?? "inherit",
        direct: !!t.options?.direct_upstream,
        preserve: t.options?.path_rewrite === "preserve",
        enabled: t.enabled !== false,
      })),
    }));
}

export function toProxyPeers(res: TopologyResponse | undefined): TopoProxyPeer[] {
  return (res?.proxy_peers ?? []).map((x) => ({
    id: x.id,
    name: x.name,
    ip: x.ip,
    cluster: x.cluster,
    connection_ip: x.connection_ip,
    country_code: x.country_code,
    city_name: x.city_name,
    network_addresses: addrList(x.network_addresses),
    connected: x.connected,
  }));
}

/** Endpoint types that carry a NetBird ID we can resolve. */
const ID_TYPES = new Set(["PEER", "HOST_RESOURCE", "SUBNET_RESOURCE", "DOMAIN_RESOURCE"]);

export function toFlow(e: TrafficEvent): TopoFlow | null {
  const src = splitAddress(e.source?.address);
  const dst = splitAddress(e.destination?.address);
  const t = Date.parse(e.window_start ?? e.events?.[0]?.timestamp ?? "");
  if (!src.ip || !dst.ip || Number.isNaN(t)) return null;
  const proto = Number(e.protocol);
  return {
    t,
    srcIp: src.ip,
    dstIp: dst.ip,
    dstPort: dst.port,
    protocol: Number.isFinite(proto) ? proto : 0,
    reporter: e.reporter_id,
    direction: String(e.direction ?? ""),
    bytes: (e.rx_bytes ?? 0) + (e.tx_bytes ?? 0),
    starts: e.num_of_starts ?? 0,
    ends: e.num_of_ends ?? 0,
    drops: e.num_of_drops ?? 0,
    srcId: e.source && ID_TYPES.has(e.source.type) ? e.source.id || undefined : undefined,
    srcType: e.source?.type,
    dstId:
      e.destination && ID_TYPES.has(e.destination.type) ? e.destination.id || undefined : undefined,
    dstType: e.destination?.type,
    policyId: e.policy?.id || undefined,
  };
}

export function buildInput(parts: {
  peers?: Peer[];
  groups?: Group[];
  policies?: Policy[];
  networks?: Network[];
  routers?: Record<string, NetworkRouter[]>;
  resources?: NetworkResource[];
  services?: ReverseProxy[];
  topology?: TopologyResponse;
}): TopologyInput {
  const groups = toGroups(parts.groups ?? []);
  return {
    peers: toPeers(parts.peers ?? []),
    proxyPeers: toProxyPeers(parts.topology),
    networks: toNetworks(parts.networks ?? [], parts.routers ?? {}, parts.resources ?? [], groups),
    groups,
    policies: toPolicies(parts.policies ?? []),
    services: toServices(parts.services ?? []),
  };
}
