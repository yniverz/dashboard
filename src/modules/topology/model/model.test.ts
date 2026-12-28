import { describe, expect, it } from "vitest";
import { syntheticApi } from "@/modules/topology/fixtures/synthetic";
import { buildInput, toFlow } from "./adapters";
import { cidr, inCidr, splitAddress } from "./ip";
import { computeLayout } from "./layout";
import { buildModel, currentProxyPeers, INTERNET, lanNodeId, placementSummary, proxyNodeId, resNodeId } from "./placement";
import {
  buildServices,
  filterItems,
  groupServices,
  liveByService,
  policyLegs,
  policyMatches,
  segmentServices,
  selectorItems,
  servicePath,
} from "./selection";
import { parseSseBlock } from "./sse";
import { aggregateWindow, buildSegments, minuteRange } from "./traffic";

const NOW = Date.parse("2026-12-07T12:00:30Z");
const api = syntheticApi(NOW);
const input = buildInput(api);
const model = buildModel(input);
const flows = api.events.map(toFlow).filter((f): f is NonNullable<typeof f> => !!f);
const segs = buildSegments(model, flows);
const sv = buildServices(model, input.services);
const svcOf = (s: (typeof segs)[number]) => segmentServices(sv, s);
const [, last] = minuteRange(segs)!;
const W = { end: last, span: 2 };
const groups = new Map(input.groups.map((g) => [g.id, g]));
const site = (name: string) => model.sites.find((s) => s.name === name)!.id;

describe("ip helpers", () => {
  it("matches prefixes and splits addresses", () => {
    expect(inCidr("10.20.4.9", cidr("10.20.0.0/16"))).toBe(true);
    expect(inCidr("10.21.4.9", cidr("10.20.0.0/16"))).toBe(false);
    expect(splitAddress("10.0.0.1:443")).toEqual({ ip: "10.0.0.1", port: 443 });
    expect(splitAddress("[fd00::1]:22")).toEqual({ ip: "fd00::1", port: 22 });
    expect(splitAddress("fd00::1")).toEqual({ ip: "fd00::1" });
  });
});

describe("placement", () => {
  it("rule 1: routing peers are in their network's site", () => {
    expect(model.nodes["p-gw-b1"].siteId).toBe(site("Branch"));
    expect(model.nodes["p-gw-b1"].router).toBe(true);
    expect(model.nodes["p-gw-b1"].why[0]).toMatch(/routing peer of network Branch/);
  });

  it("rule 2: a connection IP inside a subnet resource places the peer, inside a /32 resource names the parent", () => {
    const sidecar = model.nodes["p-sidecar"];
    expect(sidecar.siteId).toBe(site("Office"));
    expect(sidecar.parent).toBe("Docker host");
    expect(model.nodes["p-probe"].siteId).toBe(site("Branch"));
    expect(model.nodes["p-probe"].inLan).toBe(true);
  });

  it("rule 3: same public IP as the routers – strong with a LAN address, weak without", () => {
    expect(model.nodes["p-alex-mac"].siteId).toBe(site("Branch"));
    expect(model.nodes["p-alex-mac"].strength).toBe("strong");
    expect(model.nodes["p-alex-phone"].siteId).toBe(site("Branch"));
    expect(model.nodes["p-alex-phone"].strength).toBe("weak");
  });

  it("rule 4: a hidden proxy peer on the same host as a peer is in that peer's site", () => {
    const px = model.nodes[proxyNodeId("x-office")];
    expect(px.siteId).toBe(site("Office"));
    expect(px.sameHostOf).toBe("p-control");
    expect(px.inLan).toBe(true);
  });

  it("everything else is not in a site", () => {
    const { unplaced, weak } = placementSummary(model);
    expect(unplaced.map((n) => n.name).sort()).toEqual(["edge-vps", "sam-laptop"]);
    expect(weak.map((n) => n.name)).toEqual(["alex-phone"]);
  });

  it("a resource with a peer's own LAN address merges into the peer", () => {
    expect(model.nodes[resNodeId("r-control")]).toBeUndefined();
    expect(model.nodes["p-control"].alsoRes).toEqual([{ id: "r-control", name: "control host" }]);
    expect(model.nodeOf("10.20.4.187")).toBe("p-control");
    expect(model.byRef["r-control"]).toBe("p-control");
  });

  it("maps addresses to nodes, LAN areas and the internet", () => {
    expect(model.nodeOf("10.20.4.185")).toBe(resNodeId("r-nas"));
    expect(model.nodeOf("10.20.9.9")).toBe(lanNodeId(site("Office")));
    expect(model.nodeOf("198.51.100.200")).toBe(INTERNET);
    expect(model.nodeOf("192.168.1.1")).toBeNull();
    expect(model.nodeOf("239.255.255.250")).toBeNull();
  });
});

describe("traffic", () => {
  it("draws traffic to a resource through the routing peer that reported it", () => {
    const e = aggregateWindow(segs, W, svcOf);
    const viaRouter = e.find((x) => x.a === proxyNodeId("x-office") && x.b === "p-gw-o1");
    const toTarget = e.find((x) => x.a === "p-gw-o1" && x.b === resNodeId("r-docker"));
    expect(viaRouter?.via).toBe("p-gw-o1");
    expect(toTarget?.services).toContain("app.example.com");
  });

  it("quiets edges whose every source is in the quiet group", () => {
    const e = aggregateWindow(segs, { ...W, quietGroup: "g-monitoring" }, svcOf);
    expect(e.find((x) => x.a === "p-monitor" && x.b === "p-edge")?.quiet).toBe(true);
    expect(e.find((x) => x.a === "p-edge" && x.b === "p-control")?.quiet).toBe(false);
  });

  it("keeps one row per connection when both ends report it", () => {
    const f = flows.find((x) => x.reporter === "p-control" && x.srcIp === "100.64.0.2")!;
    const twice = buildSegments(model, [f, { ...f, reporter: "p-edge", direction: "EGRESS" }]);
    expect(twice).toHaveLength(1);
  });

  it("counts bytes per service once (router → target leg)", () => {
    const live = liveByService(segs, { end: last, span: 60 }, svcOf);
    expect(live["app.example.com"]).toBeGreaterThan(0);
    expect(live["siem-agent.branch.proxy.example.net"]).toBeGreaterThan(0);
  });
});

describe("services", () => {
  it("classifies access and finds proxies, clients and targets", () => {
    const files = sv.find((s) => s.domain === "files.example.com")!;
    expect(files.access).toBe("mixed");
    const siem = sv.find((s) => s.domain === "siem-agent.lab.proxy.example.net")!;
    expect(siem.access).toBe("l4");
    expect(siem.proxies).toEqual([proxyNodeId("x-lab-1"), proxyNodeId("x-lab-2")]);
    expect(siem.clients).toEqual([lanNodeId(site("Lab"))]);
    const api2 = sv.find((s) => s.domain === "api.example.com")!;
    expect(api2.tg[0].node).toBe(INTERNET);
  });

  it("path: public entry, peers sending to the proxy host, routing peer seen in the flows, target", () => {
    const app = sv.find((s) => s.domain === "app.example.com")!;
    const legs = servicePath(model, app, segs, W, svcOf);
    const px = proxyNodeId("x-office");
    expect(legs).toContainEqual(expect.objectContaining({ a: INTERNET, b: px, kind: "entry" }));
    expect(legs).toContainEqual(expect.objectContaining({ a: "p-edge", b: px, kind: "entry", live: true }));
    expect(legs).toContainEqual(expect.objectContaining({ a: px, b: "p-gw-o1", live: true }));
    expect(legs).toContainEqual(expect.objectContaining({ a: "p-gw-o1", b: resNodeId("r-docker") }));
    // the HA partner that carried nothing is not drawn when the flows show the router
    expect(legs.find((l) => l.b === "p-gw-o2")).toBeUndefined();
  });

  it("path without traffic falls back to every routing peer of the target's site", () => {
    const ha = sv.find((s) => s.domain === "home.example.com")!;
    const legs = servicePath(model, ha, segs, W, svcOf);
    expect(legs).toContainEqual(expect.objectContaining({ a: proxyNodeId("x-office"), b: "p-gw-b1", live: false }));
  });
});

describe("services a group can open", () => {
  const names = (l: { domain: string }[]) => l.map((s) => s.domain);

  it("lists NetBird-only and SSO services that name the group, and what is open anyway", () => {
    const a = groupServices(sv, input.groups, "g-admins");
    expect(names(a.own)).toEqual(["app.example.com", "files.example.com", "notes.example.com", "pbx.example.com"]);
    expect(names(a.open)).toEqual(["api.example.com", "home.example.com"]); // no L4 services
    expect(sv.find((s) => s.domain === "notes.example.com")!.access).toBe("netbird");
    const m = groupServices(sv, input.groups, "g-monitoring");
    expect(m.own).toEqual([]);
    expect(names(m.open)).toEqual(names(a.open));
  });

  it("keeps apart: the group All, SSO without groups, NetBird-only without groups", () => {
    const base = input.services.find((s) => s.domain === "notes.example.com")!;
    const list = [
      { ...base, domain: "all", accessGroups: ["g-all"] },
      { ...base, domain: "nobody", accessGroups: [] },
      { ...base, domain: "any-user", private: false, sso: true, ssoGroups: [] },
      // leftover groups of a mode that is switched off don't count
      { ...base, domain: "leftover", private: false, accessGroups: ["g-admins"], ssoGroups: ["g-admins"] },
    ];
    const a = groupServices(list, input.groups, "g-admins");
    expect(a.own).toEqual([]);
    expect(names(a.viaAll)).toEqual(["all"]);
    expect(names(a.anyUser)).toEqual(["any-user"]);
    expect(names(a.open)).toEqual(["leftover"]);
    expect(names(groupServices(list, input.groups, "g-all").own)).toEqual(["all"]);
  });

  it("shows the number of services in the selector", () => {
    const items = selectorItems(model, input, sv, {});
    expect(items.grp.find((g) => g.id === "g-admins")?.meta).toContain("4 services");
    expect(items.grp.find((g) => g.id === "g-monitoring")?.meta).toContain("0 services");
  });
});

describe("policies and selector", () => {
  it("matches traffic by sources, destinations, protocol and port", () => {
    const edge = input.policies.find((p) => p.name === "edge-to-control")!;
    const seg = segs.find((s) => s.a === "p-edge" && s.b === "p-control")!;
    expect(policyMatches(model, groups, edge, seg)).toBe(true);
    const mon = input.policies.find((p) => p.name === "monitoring-icmp")!;
    expect(policyMatches(model, groups, mon, seg)).toBe(false);
    expect(policyMatches(model, groups, mon, segs.find((s) => s.a === "p-monitor" && s.b === "p-edge")!)).toBe(true);
  });

  it("a host inside a destination group's subnet resource matches", () => {
    const admins = input.policies.find((p) => p.name === "admins-to-lans")!;
    const toNas = segs.filter((s) => s.src === "p-alex-mac" && s.dst === resNodeId("r-nas"));
    expect(toNas.length).toBeGreaterThan(0);
    expect(toNas.every((s) => policyMatches(model, groups, admins, s))).toBe(true);
    const hour = policyLegs(model, groups, admins, segs, { end: last, span: 60 });
    expect(hour.legs.some((l) => l.a === "p-alex-mac" && l.live)).toBe(true);
  });

  it("uses the reporter's rule ID when present", () => {
    const edge = input.policies.find((p) => p.name === "edge-to-control")!;
    const seg = { ...segs.find((s) => s.a === "p-edge")!, policyId: "pol-other" };
    expect(policyMatches(model, groups, edge, seg)).toBe(false);
  });

  it("draws policy pairs via routing peers for LAN destinations, or only carried traffic when too many", () => {
    const admins = input.policies.find((p) => p.name === "admins-to-lans")!;
    const r = policyLegs(model, groups, admins, segs, W);
    expect(r.src.has("p-alex-mac")).toBe(true);
    expect(r.dst.has(lanNodeId(site("Lab")))).toBe(true);
    expect(r.legs).toContainEqual(expect.objectContaining({ a: "p-alex-mac", b: "p-gw-l1" }));
    const all = input.policies.find((p) => p.name === "web-direct")!;
    const many = policyLegs(model, groups, all, segs, W);
    expect(many.pairs).toBeLessThanOrEqual(40);
  });

  it("lists and filters selector items", () => {
    const items = selectorItems(model, input, sv, liveByService(segs, W, svcOf));
    expect(items.svc[0].live).toBeGreaterThan(0);
    expect(items.net.map((n) => n.title)).toEqual(["Office", "Branch", "Lab"]);
    expect(filterItems(items.pol, "siem").map((i) => i.title)).toEqual(["siem-agents"]);
    expect(items.pol.find((p) => p.title === "legacy-default")?.off).toBe(true);
  });
});

describe("layout", () => {
  it("is deterministic and puts every placed node into a box", () => {
    const a = computeLayout(model, { showResources: true, aspect: 1.6 });
    const b = computeLayout(model, { showResources: true, aspect: 1.6 });
    expect(a).toEqual(b);
    expect(a.boxes.map((x) => x.siteId)).toEqual([site("Office"), site("Branch"), site("Lab"), null]);
    for (const n of Object.values(model.nodes)) expect(a.rel[n.id]).toBeDefined();
    const hidden = computeLayout(model, { showResources: false, aspect: 1.6 });
    expect(hidden.rel[resNodeId("r-nas")]).toBeUndefined();
  });
});

describe("stream parsing", () => {
  it("reads traffic blocks and ignores pings and other events", () => {
    const ev = JSON.stringify([api.events[0]]);
    expect(parseSseBlock(`event: traffic\ndata: ${ev}`)).toHaveLength(1);
    expect(parseSseBlock(": ping")).toEqual([]);
    expect(parseSseBlock(`event: other\ndata: ${ev}`)).toEqual([]);
    expect(parseSseBlock("event: traffic\ndata: {broken")).toEqual([]);
  });
});

describe("current proxy peers", () => {
  const pp = (id: string, cluster: string, addr: string, connected: boolean) => ({
    id, cluster, connected, connection_ip: "198.51.100.7", network_addresses: [`${addr}/24`, "172.17.0.1/16"],
  });
  it("keeps the connected peer per cluster and host, else the newest", () => {
    const list = [
      pp("a1", "lab.proxy.example", "192.168.50.25", false), // stale instance 1
      pp("a3", "lab.proxy.example", "192.168.50.25", true), //  current instance 1
      pp("a2", "lab.proxy.example", "192.168.50.54", false), // stale instance 2
      pp("a4", "lab.proxy.example", "192.168.50.54", true), //  current instance 2
      pp("b1", "branch.proxy.example", "10.30.1.16", false), // only one, offline: kept (newest)
      pp("b0", "branch.proxy.example", "10.30.1.16", false),
    ];
    expect(currentProxyPeers(list).map((x) => x.id).sort()).toEqual(["a3", "a4", "b1"]);
  });
  it("keeps a single-address proxy (docker-internal) as its own host", () => {
    const one = [{ id: "c1", cluster: "office.proxy.example", connected: true, network_addresses: ["172.30.0.4/24"] }];
    expect(currentProxyPeers(one)).toHaveLength(1);
  });
});
