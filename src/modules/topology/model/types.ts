// Input of the topology model: NetBird data reduced to what placement,
// selection and traffic need. `adapters.ts` builds it from API responses.

export type TopoPeer = {
  id: string;
  name: string;
  ip: string;
  os: string;
  connected: boolean;
  connection_ip?: string;
  city_name?: string;
  country_code?: string;
  /** "a.b.c.d/nn" as the peer reports its interfaces. */
  network_addresses: string[];
  /** Group IDs. */
  groups: string[];
};

/** Hidden reverse-proxy peer (only in `/api/topology`). */
export type TopoProxyPeer = {
  id: string;
  name: string;
  ip: string;
  cluster: string;
  connection_ip?: string;
  country_code?: string;
  city_name?: string;
  network_addresses: string[];
  connected?: boolean;
};

export type TopoResource = {
  id: string;
  name: string;
  address: string;
  type?: string;
};

export type TopoNetwork = {
  id: string;
  name: string;
  description?: string;
  /** Peer IDs of the routing peers (peer groups resolved). */
  routers: string[];
  resources: TopoResource[];
};

export type TopoGroup = {
  id: string;
  name: string;
  peers: string[];
  resources: string[];
};

export type TopoRule = {
  enabled: boolean;
  sources: string[];
  destinations: string[];
  srcResource?: string;
  dstResource?: string;
  bidirectional: boolean;
  protocol: string;
  ports: string[];
  port_ranges: { start: number; end: number }[];
  action: string;
};

export type TopoPolicy = {
  id: string;
  name: string;
  description?: string;
  enabled: boolean;
  rules: TopoRule[];
};

export type TopoTarget = {
  type: string;
  targetId?: string;
  host: string;
  port: number;
  protocol: string;
  path: string;
  access: string;
  direct: boolean;
  preserve: boolean;
  enabled: boolean;
};

export type TopoService = {
  id: string;
  domain: string;
  enabled: boolean;
  /** "http" or an L4 mode (tcp, udp, tls). */
  mode: string;
  listen_port?: number;
  private: boolean;
  cluster: string;
  status: string;
  sso: boolean;
  ssoGroups: string[];
  /** NetBird-only services: groups whose peers may open it. */
  accessGroups: string[];
  password: boolean;
  pin: boolean;
  allowedCidrs: string[];
  targets: TopoTarget[];
};

export type TopologyInput = {
  peers: TopoPeer[];
  proxyPeers: TopoProxyPeer[];
  networks: TopoNetwork[];
  groups: TopoGroup[];
  policies: TopoPolicy[];
  services: TopoService[];
};

/** One traffic event, reduced. */
export type TopoFlow = {
  /** Window start, ms since epoch. */
  t: number;
  srcIp: string;
  dstIp: string;
  dstPort?: number;
  protocol: number;
  reporter: string;
  direction: string;
  bytes: number;
  starts: number;
  ends: number;
  drops: number;
  srcId?: string;
  srcType?: string;
  dstId?: string;
  dstType?: string;
  policyId?: string;
};

/** [custom] One time bucket's traffic to one destination (`/events/network-traffic/timeline`). */
export type TimelineRow = {
  /** Bucket start, unix ms. */
  t: number;
  dst_ip: string;
  dst_id?: string;
  dst_type?: string;
  bytes: number;
  conns: number;
  drops: number;
};
