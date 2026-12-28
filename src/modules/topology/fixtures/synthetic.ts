// Synthetic NetBird account for the topology page: made-up names, documentation
// (RFC 5737) public addresses, RFC 1918 site ranges, 100.64/10 mesh addresses.
// API-shaped, so it feeds the adapters, the unit tests and the Storybook story.
import { TrafficEvent } from "@/cloud/traffic-events/interfaces/TrafficEvent";
import { Group } from "@/interfaces/Group";
import { Network, NetworkResource, NetworkRouter } from "@/interfaces/Network";
import { Peer } from "@/interfaces/Peer";
import { Policy } from "@/interfaces/Policy";
import { ReverseProxy } from "@/interfaces/ReverseProxy";
import { TopologyResponse } from "@/modules/topology/model/adapters";

type P = [id: string, name: string, ip: string, os: string, conn: string, city: string, addrs: string[], groups: string[], connected?: boolean];

const PEERS: P[] = [
  ["p-gw-o1", "gw-office-1", "100.64.0.11", "linux", "10.20.4.244", "", ["10.20.4.244/24"], ["g-gateways"]],
  ["p-gw-o2", "gw-office-2", "100.64.0.12", "linux", "10.20.4.242", "", ["10.20.4.242/24"], ["g-gateways"]],
  ["p-gw-b1", "gw-branch", "100.64.0.21", "linux", "198.51.100.7", "Springfield", ["10.30.1.111/16"], ["g-gateways"]],
  ["p-gw-l1", "gw-lab-1", "100.64.0.31", "linux", "203.0.113.20", "Rivertown", ["192.168.50.24/24"], ["g-gateways"]],
  ["p-gw-l2", "gw-lab-2", "100.64.0.32", "linux", "203.0.113.20", "Rivertown", ["192.168.50.53/24"], ["g-gateways"]],
  ["p-control", "control", "100.64.0.10", "linux", "10.20.4.187", "", ["10.20.4.187/24", "172.30.0.1/24"], ["g-control"]],
  ["p-monitor", "monitor", "100.64.0.40", "linux", "10.20.4.30", "", ["10.20.4.30/24"], ["g-monitoring"]],
  ["p-probe", "probe-branch", "100.64.0.41", "linux", "10.30.1.115", "", ["10.30.1.115/16"], ["g-monitoring"]],
  ["p-sidecar", "app-sidecar", "100.64.0.50", "linux", "10.20.4.181", "", ["172.18.0.4/16"], []],
  ["p-edge", "edge-vps", "100.64.0.2", "linux", "192.0.2.10", "Frankfurt", ["192.0.2.10/24"], ["g-edge"]],
  ["p-alex-mac", "alex-laptop", "100.64.0.60", "darwin", "198.51.100.7", "Springfield", ["10.30.1.50/16"], ["g-admins"]],
  ["p-alex-phone", "alex-phone", "100.64.0.61", "ios", "198.51.100.7", "Springfield", [], ["g-admins"]],
  ["p-sam-mac", "sam-laptop", "100.64.0.70", "darwin", "192.0.2.99", "Lakeside", ["192.168.1.20/24"], ["g-guests"], false],
];

const RES: [id: string, name: string, address: string, type: "host" | "subnet", net: string][] = [
  ["r-office-lan", "office-lan", "10.20.0.0/16", "subnet", "n-office"],
  ["r-office-srv", "office-servers", "10.20.4.0/24", "subnet", "n-office"],
  ["r-docker", "Docker host", "10.20.4.181/32", "host", "n-office"],
  ["r-nas", "NAS", "10.20.4.185/32", "host", "n-office"],
  ["r-siem", "SIEM", "10.20.4.21/32", "host", "n-office"],
  ["r-control", "control host", "10.20.4.187/32", "host", "n-office"],
  ["r-branch-lan", "branch-lan", "10.30.0.0/16", "subnet", "n-branch"],
  ["r-pbx", "PBX", "10.30.1.82/32", "host", "n-branch"],
  ["r-ha", "Home automation", "10.30.1.100/32", "host", "n-branch"],
  ["r-lab-lan", "lab-lan", "192.168.50.0/24", "subnet", "n-lab"],
  ["r-blade1", "blade-1", "192.168.50.10/32", "host", "n-lab"],
  ["r-blade2", "blade-2", "192.168.50.11/32", "host", "n-lab"],
];

const NETS: [id: string, name: string, desc: string, routers: string[]][] = [
  ["n-office", "Office", "Head office", ["p-gw-o1", "p-gw-o2"]],
  ["n-branch", "Branch", "", ["p-gw-b1"]],
  ["n-lab", "Lab", "Test lab", ["p-gw-l1", "p-gw-l2"]],
];

const GROUPS: [id: string, name: string, resources: string[]][] = [
  ["g-all", "All", []],
  ["g-admins", "admins", []],
  ["g-gateways", "gateways", []],
  ["g-control", "control", []],
  ["g-monitoring", "monitoring", []],
  ["g-edge", "edge", []],
  ["g-guests", "guests", []],
  ["g-office-lan", "office-lan", ["r-office-lan", "r-office-srv"]],
  ["g-branch-lan", "branch-lan", ["r-branch-lan"]],
  ["g-lab-lan", "lab-lan", ["r-lab-lan"]],
  ["g-siem", "siem", ["r-siem"]],
];

const PROXIES: NonNullable<TopologyResponse["proxy_peers"]> = [
  { id: "x-office", name: "proxy-office", ip: "100.64.0.4", cluster: "office.proxy.example.net", connection_ip: "172.30.0.5", country_code: "", network_addresses: ["172.30.0.5/24"], connected: true },
  { id: "x-branch", name: "proxy-branch", ip: "100.64.0.5", cluster: "branch.proxy.example.net", connection_ip: "10.30.1.116", country_code: "", network_addresses: ["10.30.1.116/16"], connected: true },
  { id: "x-lab-1", name: "proxy-lab-1", ip: "100.64.0.6", cluster: "lab.proxy.example.net", connection_ip: "192.168.50.25", country_code: "", network_addresses: ["192.168.50.25/24"], connected: true },
  { id: "x-lab-2", name: "proxy-lab-2", ip: "100.64.0.7", cluster: "lab.proxy.example.net", connection_ip: "192.168.50.54", country_code: "", network_addresses: ["192.168.50.54/24"], connected: true },
];

export function syntheticApi(now: number = Date.now()) {
  const peerById = new Map(PEERS.map((p) => [p[0], p]));
  const peers = PEERS.map(([id, name, ip, os, conn, city, addrs, groups, connected]) => ({
    id,
    name,
    ip,
    os: os === "darwin" ? "Darwin 15.2" : os === "ios" ? "iOS 18.1" : "Debian GNU/Linux 13",
    connected: connected !== false,
    connection_ip: conn,
    city_name: city,
    country_code: city ? "XX" : "",
    hostname: name,
    dns_label: `${name}.mesh.example`,
    version: "0.84.1",
    network_addresses: addrs.map((a) => ({ net_ip: a, mac: "" })),
    groups: ["g-all", ...groups].map((g) => ({ id: g, name: GROUPS.find((x) => x[0] === g)![1] })),
  })) as unknown as Peer[];

  const groups: Group[] = GROUPS.map(([id, name, resources]) => ({
    id,
    name,
    peers: PEERS.filter((p) => id === "g-all" || p[7].includes(id)).map((p) => ({ id: p[0], name: p[1] })),
    resources: resources.map((r) => ({ id: r, type: RES.find((x) => x[0] === r)![3] })),
  }));

  const resources: NetworkResource[] = RES.map(([id, name, address, type]) => ({
    id,
    name,
    address,
    type,
    enabled: true,
    groups: GROUPS.filter((g) => g[2].includes(id)).map((g) => g[0]),
  }));

  const networks: Network[] = NETS.map(([id, name, description, routers]) => ({
    id,
    name,
    description,
    resources: RES.filter((r) => r[4] === id).map((r) => r[0]),
    routers: routers.map((r) => `rt-${r}`),
    routing_peers_count: routers.length,
  }));
  const routers: Record<string, NetworkRouter[]> = Object.fromEntries(
    NETS.map(([id, , , rs]) => [
      id,
      rs.map((peer) => ({ id: `rt-${peer}`, peer, metric: 9999, masquerade: true, enabled: true })),
    ]),
  );

  const rule = (sources: string[], destinations: string[], protocol: string, ports: string[] = [], bidirectional = false) => ({
    name: "",
    description: "",
    enabled: true,
    sources,
    destinations,
    bidirectional,
    action: "accept",
    protocol,
    ports,
  });
  const policies = [
    { id: "pol-admins", name: "admins-to-lans", description: "Admins reach every LAN", enabled: true, rules: [rule(["g-admins"], ["g-office-lan", "g-branch-lan", "g-lab-lan"], "all")] },
    { id: "pol-monitor", name: "monitoring-icmp", description: "", enabled: true, rules: [rule(["g-monitoring"], ["g-all"], "icmp")] },
    { id: "pol-edge", name: "edge-to-control", description: "", enabled: true, rules: [rule(["g-edge"], ["g-control"], "tcp", ["443"])] },
    { id: "pol-siem", name: "siem-agents", description: "", enabled: true, rules: [rule(["g-gateways"], ["g-siem"], "tcp", ["1514", "1515"])] },
    { id: "pol-web", name: "web-direct", description: "", enabled: true, rules: [rule(["g-all"], ["g-control"], "tcp", ["80", "443"])] },
    { id: "pol-old", name: "legacy-default", description: "", enabled: false, rules: [rule(["g-all"], ["g-all"], "all", [], true)] },
  ] as unknown as Policy[];

  const tgt = (host: string, port: number, extra: Record<string, unknown> = {}) => ({
    target_type: "host",
    target_id: RES.find((r) => r[2] === `${host}/32`)?.[0],
    host,
    port,
    protocol: "http",
    path: "/",
    enabled: true,
    ...extra,
  });
  const svc = (id: string, domain: string, cluster: string, targets: unknown[], extra: Record<string, unknown> = {}) => ({
    id,
    name: domain,
    domain,
    proxy_cluster: cluster,
    enabled: true,
    mode: "http",
    targets,
    meta: { created_at: "2026-11-01T00:00:00Z", status: "active" },
    ...extra,
  });
  const sso = { auth: { bearer_auth: { enabled: true, distribution_groups: ["g-admins"] } } };
  const services = [
    svc("s-app", "app.example.com", "office.proxy.example.net", [tgt("10.20.4.181", 3009)], sso),
    svc("s-files", "files.example.com", "office.proxy.example.net", [tgt("10.20.4.185", 3000), tgt("10.20.4.185", 3000, { path: "/public", access_action: "bypass" })], sso),
    svc("s-pbx", "pbx.example.com", "office.proxy.example.net", [tgt("10.30.1.82", 443, { protocol: "https" })], sso),
    svc("s-ha", "home.example.com", "office.proxy.example.net", [tgt("10.30.1.100", 8123)]),
    svc("s-notes", "notes.example.com", "office.proxy.example.net", [tgt("10.20.4.181", 3010)], { private: true, access_groups: ["g-admins"] }),
    svc("s-api", "api.example.com", "office.proxy.example.net", [tgt("203.0.113.80", 443, { protocol: "https", target_id: undefined, options: { direct_upstream: true } })]),
    svc("s-siem-b", "siem-agent.branch.proxy.example.net", "branch.proxy.example.net", [tgt("10.20.4.21", 1514, { protocol: "tcp" })], { mode: "tcp", listen_port: 1514, access_restrictions: { allowed_cidrs: ["10.30.0.0/16"] } }),
    svc("s-siem-l", "siem-agent.lab.proxy.example.net", "lab.proxy.example.net", [tgt("10.20.4.21", 1514, { protocol: "tcp" })], { mode: "tcp", listen_port: 1514, access_restrictions: { allowed_cidrs: ["192.168.50.0/24"] } }),
  ] as unknown as ReverseProxy[];

  const topology: TopologyResponse = { proxy_peers: PROXIES };

  // ---- one hour of traffic, one event per (minute, flow) ----
  const ep = (id: string | null, type: string, address: string, name = "") => ({
    id: id ?? "",
    name,
    type,
    address,
    os: "",
    dns_label: "",
    geo_location: { city_name: "", country_code: "" },
  });
  const peer = (id: string, port = 0) => {
    const p = peerById.get(id);
    if (p) return ep(id, "PEER", `${p[2]}:${port}`, p[1]);
    const x = PROXIES.find((y) => y.id === id)!;
    return ep(id, "PEER", `${x.ip}:${port}`, `proxy ${x.cluster}`);
  };
  const res = (id: string, port: number) => {
    const r = RES.find((x) => x[0] === id)!;
    return ep(id, "HOST_RESOURCE", `${r[2].split("/")[0]}:${port}`, r[1]);
  };
  const raw = (address: string) => ep(null, "UNKNOWN", address);
  type F = { rep: string; src: ReturnType<typeof ep>; dst: ReturnType<typeof ep>; proto: number; bytes: number; conns: number; drops?: number; every?: number; policy?: string };
  const flows: F[] = [
    { rep: "p-control", src: peer("p-edge", 51000), dst: peer("p-control", 443), proto: 6, bytes: 2_400_000, conns: 40 },
    { rep: "p-control", src: peer("p-alex-mac", 52000), dst: peer("p-control", 443), proto: 6, bytes: 380_000, conns: 6 },
    { rep: "p-gw-o1", src: peer("x-office", 40000), dst: res("r-docker", 3009), proto: 6, bytes: 900_000, conns: 22 },
    { rep: "p-gw-o2", src: peer("x-office", 40001), dst: res("r-nas", 3000), proto: 6, bytes: 4_800_000, conns: 5, every: 3 },
    { rep: "p-gw-b1", src: peer("x-office", 40002), dst: res("r-pbx", 443), proto: 6, bytes: 120_000, conns: 3, every: 2 },
    { rep: "p-gw-o1", src: peer("x-branch", 40100), dst: res("r-siem", 1514), proto: 6, bytes: 60_000, conns: 2 },
    { rep: "p-gw-o2", src: peer("x-lab-1", 40200), dst: res("r-siem", 1514), proto: 6, bytes: 45_000, conns: 2 },
    { rep: "p-gw-o2", src: peer("p-alex-mac", 53000), dst: res("r-nas", 445), proto: 6, bytes: 1_500_000, conns: 4, every: 4 },
    { rep: "p-gw-l1", src: peer("p-alex-phone", 54000), dst: res("r-blade1", 22), proto: 6, bytes: 0, conns: 0, drops: 3, every: 5 },
    { rep: "p-edge", src: raw("192.0.2.200:61000"), dst: peer("p-edge", 443), proto: 6, bytes: 3_000_000, conns: 55 },
    { rep: "p-monitor", src: peer("p-monitor"), dst: peer("p-gw-b1"), proto: 1, bytes: 1_200, conns: 12 },
    { rep: "p-monitor", src: peer("p-monitor"), dst: peer("p-gw-l1"), proto: 1, bytes: 1_200, conns: 12 },
    { rep: "p-monitor", src: peer("p-monitor"), dst: peer("p-edge"), proto: 1, bytes: 1_200, conns: 12 },
    { rep: "p-probe", src: peer("p-probe"), dst: peer("p-edge"), proto: 1, bytes: 1_200, conns: 12 },
    { rep: "p-gw-b1", src: peer("p-monitor"), dst: res("r-ha", 0), proto: 1, bytes: 800, conns: 6 },
  ];
  const start = Math.floor(now / 60000) * 60000 - 60 * 60000;
  const events: TrafficEvent[] = [];
  for (let i = 0; i < 60; i++) {
    const ws = start + i * 60000;
    flows.forEach((f, j) => {
      if (f.every && i % f.every !== j % f.every) return;
      const wobble = 0.6 + (((i * 7 + j * 13) % 10) / 10) * 0.8;
      events.push({
        id: `ev-${i}-${j}`,
        flow_id: `fl-${j}`,
        reporter_id: f.rep,
        source: f.src,
        destination: f.dst,
        user: { id: "", email: "", name: "" },
        policy: { id: f.policy ?? "", name: "" },
        icmp: { code: 0, type: 0 },
        protocol: f.proto,
        direction: "INGRESS",
        rx_bytes: Math.round(f.bytes * wobble * 0.3),
        tx_bytes: Math.round(f.bytes * wobble * 0.7),
        rx_packets: 0,
        tx_packets: 0,
        num_of_starts: Math.round(f.conns * wobble),
        num_of_ends: Math.round(f.conns * wobble),
        num_of_drops: f.drops ?? 0,
        window_start: new Date(ws).toISOString(),
        window_end: new Date(ws + 60000).toISOString(),
        events: [],
      } as unknown as TrafficEvent);
    });
  }
  events.reverse(); // newest first, like the API

  return { peers, groups, resources, networks, routers, policies, services, topology, events };
}
