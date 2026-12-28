"use client";

// The topology canvas: sites from NetBird networks, peers placed from their
// own data, services/policies/groups selectable, traffic on the edges.
// Pure view: data comes in as props (see TopologyPage for the API wiring).
import "@xyflow/react/dist/style.css";
import "./topology.css";
import { SelectDropdown } from "@components/select/SelectDropdown";
import { cn } from "@utils/helpers";
import {
  Background,
  type Edge,
  EdgeTypes,
  type Node,
  NodeTypes,
  ReactFlow,
  useNodesInitialized,
  useReactFlow,
} from "@xyflow/react";
import {
  ChevronDownIcon,
  InfoIcon,
  LayersIcon,
  MaximizeIcon,
  MinusIcon,
  PlusIcon,
  WorkflowIcon,
} from "lucide-react";
import * as React from "react";
import { useTheme } from "@/contexts/ThemeProvider";
import { useLocalStorage } from "@/hooks/useLocalStorage";
import {
  canvasBackground,
  canvasDotColor,
} from "@/modules/control-center/utils/canvas-theme";
import { TopologyLegend } from "@/modules/topology/components/TopologyLegend";
import { TOPO_EDGE_TYPES } from "./components/TopoEdges";
import { TopologyPanel } from "./components/TopologyPanel";
import { KIND_LABEL, TopologySelector } from "./components/TopologySelector";
import { STRIP_HEIGHT, TopologyTimeStrip } from "./components/TopologyTimeStrip";
import { CardNodeData, TOPO_NODE_TYPES } from "./components/TopoNodes";
import { isPrivate } from "./model/ip";
import {
  chipRows,
  chipsHeight,
  computeLayout,
  LAN_LABEL_H,
  MAX_CHIPS,
  Rect,
  SITE_HEAD_H,
} from "./model/layout";
import { buildModel, placementSummary } from "./model/placement";
import { Drawn, drawRoute, makeRouter, nudge, Pt } from "./model/route";
import {
  buildServices,
  groupNodes,
  groupServices,
  Leg,
  liveByService,
  Pick,
  policyLegs,
  segmentServices,
  selectorItems,
  serviceIndex,
  servicePath,
} from "./model/selection";
import { completeMinute } from "./model/timeline";
import {
  aggregateWindow,
  buildSegments,
  formatBytes,
  Segment,
  TrafficEdge,
} from "./model/traffic";
import { bundleTrunks, Trunk, trunkKey } from "./model/trunks";
import { TopoFlow, TopologyInput } from "./model/types";
import { useAggregateFlows } from "./useTopologyData";

export const WINDOW_MINUTES = 2;
/** Minutes of raw traffic events the page keeps (older windows are summed by the server). */
export const REPLAY_SPAN = 60;
/** Room for the toolbar above the map (and the time strip below it). */
const fitPadding = (bottom: number) =>
  ({
    top: "128px",
    left: "24px",
    right: "24px",
    bottom: `${bottom}px`,
  }) as const;
/** Distance between neighbouring trunks in a corridor (they are up to 10 px thick). */
const TRUNK_LANE = 18;
/** Remembers whether site-to-site traffic is drawn as trunks. */
const TRUNKS_KEY = "netbird-topology-trunks";
/** Remembers the window length. */
const SPAN_KEY = "netbird-topology-window";
/** The info box collapses to a chip after this long. */
const INFO_COLLAPSE_MS = 3000;

type Props = {
  input: TopologyInput;
  flows: TopoFlow[];
  /** Controls on the left of the toolbar (e.g. the Control Center view tabs). */
  header?: React.ReactNode;
  /** Shown next to the live switch: stream / polling state. */
  liveHint?: string;
  /** Live (follow the newest minute) vs. replay; lifted so the page can pause the stream. */
  live: boolean;
  onLiveChange: (live: boolean) => void;
  /** Fixed "now" for the time axis, ms (tests); defaults to the clock. */
  now?: number;
  /** Seconds between a client's traffic reports (account setting, default 60): sets how far "live" lags. */
  reportIntervalSec?: number;
  /** Traffic events may be read: the time strip loads older traffic from the server. */
  trafficEnabled?: boolean;
};

const tf = (ms: number) =>
  new Date(ms).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" });

export function TopologyView({
  input,
  flows,
  header,
  liveHint,
  live,
  onLiveChange,
  now,
  trafficEnabled = true,
  reportIntervalSec = 60,
}: Props) {
  const { resolvedTheme } = useTheme();
  const rf = useReactFlow();
  const containerRef = React.useRef<HTMLDivElement>(null);
  /** False until the first fit after the container settled: the canvas stays invisible meanwhile. */
  const [ready, setReady] = React.useState(false);
  const [aspect, setAspect] = React.useState(1.6);
  const [showResources, setShowResources] = React.useState(true);
  const [quiet, setQuiet] = React.useState("");
  const [pick, setPick] = React.useState<Pick | null>(null);
  const [node, setNode] = React.useState<string | null>(null);
  const [pos, setPos] = React.useState<number | null>(null);
  const [tip, setTip] = React.useState<{
    x: number;
    y: number;
    e?: TrafficEdge;
    t?: Trunk;
  } | null>(null);
  /** Site-to-site traffic as one trunk per site pair (remembered). */
  const [bundleStored, setBundle] = useLocalStorage<boolean>(TRUNKS_KEY, true);
  const bundle = bundleStored !== false;
  /** Trunks expanded into their connections (by trunk key). */
  const [openTrunks, setOpenTrunks] = React.useState<ReadonlySet<string>>(() => new Set());
  const fitRef = React.useRef<(duration?: number) => void>(() => {});
  const [spanStored, setSpan] = useLocalStorage<number>(SPAN_KEY, WINDOW_MINUTES);
  const span = Math.max(1, Math.round(Number(spanStored) || WINDOW_MINUTES));
  /** Distance of the bottom controls from the canvas edge (above the time strip). */
  const bottomOff = STRIP_HEIGHT + 28;
  const [infoOpen, setInfoOpen] = React.useState(true);
  const infoHover = React.useRef(false);
  const infoDue = React.useRef(false);
  React.useEffect(() => {
    const t = setTimeout(() => {
      if (infoHover.current) infoDue.current = true;
      else setInfoOpen(false);
    }, INFO_COLLAPSE_MS);
    return () => clearTimeout(t);
  }, []);

  /* ---------- model ---------- */
  const model = React.useMemo(() => buildModel(input), [input]);
  const services = React.useMemo(
    () => buildServices(model, input.services),
    [model, input.services],
  );
  const { atNode: servicesAt } = React.useMemo(
    () => serviceIndex(services),
    [services],
  );
  const segs = React.useMemo(() => buildSegments(model, flows), [model, flows]);
  const svcMap = React.useMemo(
    () => new Map(segs.map((s) => [s, segmentServices(services, s)] as const)),
    [segs, services],
  );
  const servicesOf = React.useCallback(
    (s: Segment) => svcMap.get(s) ?? [],
    [svcMap],
  );
  const groupsById = React.useMemo(
    () => new Map(input.groups.map((g) => [g.id, g])),
    [input.groups],
  );

  /* ---------- time ---------- */
  // "Live" is the newest *complete* minute: every client sends a minute's traffic only once its
  // own report window (reportIntervalSec, any phase) has closed, so the last minutes are always
  // missing part of the network. Minute m is complete at (m + 1) min + interval + delivery.
  const [tick, setTick] = React.useState(() => Date.now());
  React.useEffect(() => {
    if (now !== undefined) return;
    const t = setInterval(() => setTick(Date.now()), 5000);
    return () => clearInterval(t);
  }, [now]);
  const clock = now ?? tick;
  const newest = completeMinute(clock, reportIntervalSec);
  /** First minute the raw events (last hour + stream) cover. */
  const rawFrom = newest - REPLAY_SPAN + 1;
  const end = live || pos === null ? newest : Math.min(pos, newest);
  const w = React.useMemo(() => ({ end, span }), [end, span]);
  // the part of the window before the raw hour is summed by the server
  const start = end - span + 1;
  // long windows are asked for in coarser steps (fewer requests while scrubbing, better cache hits)
  const q = Math.max(1, Math.floor(span / 60));
  const aggTo = Math.min(end + 1, rawFrom);
  const agg = useAggregateFlows(
    start < rawFrom ? [Math.floor(start / q) * q, Math.min(Math.ceil(aggTo / q) * q, rawFrom)] : null,
  );
  // the summed part counts as "the start of the window", also while a newer range is loading
  const aggSegs = React.useMemo(
    () => buildSegments(model, agg.flows.map((f) => ({ ...f, t: start * 60000 }))),
    [agg.flows, model, start],
  );
  const winSegs = React.useMemo(
    () => (aggSegs.length ? [...aggSegs, ...segs] : segs),
    [aggSegs, segs],
  );
  const winSvcMap = React.useMemo(
    () =>
      winSegs === segs
        ? svcMap
        : new Map(winSegs.map((s) => [s, svcMap.get(s) ?? segmentServices(services, s)] as const)),
    [winSegs, segs, svcMap, services],
  );
  const winServicesOf = React.useCallback((s: Segment) => winSvcMap.get(s) ?? [], [winSvcMap]);
  const edges = React.useMemo(
    () =>
      aggregateWindow(
        winSegs,
        { ...w, quietGroup: quiet || undefined },
        winServicesOf,
      ),
    [winSegs, w, quiet, winServicesOf],
  );
  const scrubTo = React.useCallback(
    (v: number) => {
      if (v >= newest) {
        setPos(null);
        onLiveChange(true);
      } else {
        setPos(v);
        onLiveChange(false);
      }
    },
    [newest, onLiveChange],
  );
  const live$ = React.useMemo(
    () => liveByService(winSegs, w, winServicesOf),
    [winSegs, w, winServicesOf],
  );

  /* ---------- layout ---------- */
  React.useEffect(() => {
    const el = containerRef.current;
    if (!el) return;
    let t: ReturnType<typeof setTimeout> | undefined;
    const ro = new ResizeObserver(() => {
      const r = el.getBoundingClientRect();
      if (!r.width || !r.height) return;
      const a = r.width / Math.max(1, r.height - 80);
      setAspect((old) => (Math.abs(a - old) > 0.15 ? a : old));
      // the page settles its height after the first paint: fit again
      if (t) clearTimeout(t);
      t = setTimeout(() => {
        fitRef.current();
        // show the canvas only after this settle fit has been applied
        requestAnimationFrame(() => setReady(true));
      }, 120);
    });
    ro.observe(el);
    return () => {
      ro.disconnect();
      if (t) clearTimeout(t);
    };
  }, []);
  /** Extra card height for the service chips (only with the resources shown; proxies keep a count). */
  const chipExtra = React.useCallback(
    (id: string) => {
      const n = model.nodes[id];
      if (!showResources || !n || n.kind === "proxy") return 0;
      return chipsHeight(chipRows((servicesAt.get(id) ?? []).length));
    },
    [model, showResources, servicesAt],
  );
  const layout = React.useMemo(
    () => computeLayout(model, { showResources, aspect, extra: (n) => chipExtra(n.id) }),
    [model, showResources, aspect, chipExtra],
  );
  /** Display name of a site box ("Not in a site" for the outside box). */
  const boxName = (id: string) => {
    const sid = layout.boxes.find((x) => x.id === id)?.siteId;
    return (sid && model.sites.find((x) => x.id === sid)?.name) || "Not in a site";
  };

  /** Card rectangles in canvas coordinates, and a router for them. */
  const router = React.useMemo(() => {
    const abs: Record<string, Rect> = {};
    const boxAt = new Map(layout.boxes.map((b, i) => [b.id, i]));
    for (const [id, r] of Object.entries(layout.rel)) {
      const b = layout.boxes[boxAt.get(r.box) ?? -1];
      if (b) abs[id] = { x: b.x + r.x, y: b.y + r.y, w: r.w, h: r.h };
    }
    // site boxes (crossing a foreign one is costly) and their title / LAN label areas
    const boxes = layout.boxes.map((b) => ({ x: b.x, y: b.y, w: b.w, h: b.h }));
    const soft = layout.boxes.flatMap((b) => [
      { x: b.x, y: b.y, w: b.w, h: SITE_HEAD_H },
      ...(b.lan ? [{ x: b.x + b.lan.x, y: b.y + b.lan.y, w: b.lan.w, h: LAN_LABEL_H }] : []),
    ]);
    return makeRouter(abs, { boxes, soft }, (id) => boxAt.get(layout.rel[id]?.box ?? "") ?? -1);
  }, [layout]);
  /** Routes for a list of node pairs: around the cards, overlapping lines spread apart in a fixed order. */
  const routeAll = React.useCallback(
    (pairs: { a: string; b: string }[]): (Drawn | null)[] => {
      const pts = pairs.map((p) => router.route(p.a, p.b));
      const idx = pts.flatMap((x, i) => (x ? [i] : []));
      nudge(
        idx.map((i) => pts[i]!),
        router.rects,
        idx.map((i) => `${pairs[i].a}>${pairs[i].b}`),
      );
      return pts.map((x) => (x ? drawRoute(x) : null));
    },
    [router],
  );

  // Every traffic pair seen since the layout last changed is routed and given its lane once;
  // the time window only decides which of them are drawn, so lines never swap lanes while
  // scrubbing (new pairs re-plan the lanes once when they first appear).
  const pairsNow = React.useMemo(() => {
    const m = new Map<string, { a: string; b: string }>();
    for (const x of [segs, aggSegs])
      for (const sg of x) if (layout.rel[sg.a] && layout.rel[sg.b]) m.set(`${sg.a}>${sg.b}`, { a: sg.a, b: sg.b });
    return m;
  }, [segs, aggSegs, layout]);
  const [known, setKnown] = React.useState<{ layout: typeof layout; pairs: Map<string, { a: string; b: string }> }>(
    () => ({ layout, pairs: new Map() }),
  );
  if (known.layout !== layout || Array.from(pairsNow.keys()).some((k) => !known.pairs.has(k))) {
    // render-phase update ("storing information from previous renders"): grows the set, or restarts on a new layout
    const pairs = new Map(known.layout === layout ? known.pairs : []);
    pairsNow.forEach((v, k) => pairs.set(k, v));
    setKnown({ layout, pairs });
  }
  const lanes = React.useMemo(() => {
    const keys = Array.from(known.pairs.keys()).sort();
    const drawn = routeAll(keys.map((k) => known.pairs.get(k)!));
    return new Map(keys.map((k, i) => [k, drawn[i]] as const));
  }, [known, routeAll]);
  /** Trunks: routed between the site boxes (boxes are the obstacles), lanes fixed like the edges'. */
  const trunkLanes = React.useMemo(() => {
    const rects: Record<string, Rect> = {};
    for (const b of layout.boxes) rects[b.id] = { x: b.x, y: b.y, w: b.w, h: b.h };
    const r = makeRouter(rects);
    const pairs = new Map<string, { a: string; b: string }>();
    known.pairs.forEach(({ a, b }) => {
      const x = layout.rel[a]?.box;
      const y = layout.rel[b]?.box;
      if (x && y && x !== y) {
        const k = trunkKey(x, y);
        pairs.set(k, x < y ? { a: x, b: y } : { a: y, b: x });
      }
    });
    const keys = Array.from(pairs.keys()).sort();
    const pts = keys.map((k) => r.route(pairs.get(k)!.a, pairs.get(k)!.b));
    const idx = pts.flatMap((x, i) => (x ? [i] : []));
    // trunks are up to 10 px thick: lanes up to TRUNK_LANE apart so they lie side by side
    nudge(
      idx.map((i) => pts[i]!),
      r.rects,
      idx.map((i) => keys[i]),
      TRUNK_LANE,
    );
    return new Map(
      keys.map(
        (k, i) =>
          [
            k,
            pts[i]
              ? // labels at staggered points along the trunks, so parallel trunks don't stack them
                { drawn: drawRoute(pts[i]!), labelAt: 0.3 + 0.4 * ((i * 0.618) % 1) }
              : null,
          ] as const,
      ),
    );
  }, [known, layout]);

  /* ---------- selection ---------- */
  const selection = React.useMemo(() => {
    const ids = new Set<string>();
    const cls: Record<string, string> = {};
    let legs: Leg[] = [];
    let policy: ReturnType<typeof policyLegs> | undefined;
    let box: string | null = null;
    /** Services the picked group can open. */
    const opens = new Set<string>();
    if (pick?.t === "svc") {
      const s = services.find((x) => x.id === pick.id);
      if (s) legs = servicePath(model, s, winSegs, w, winServicesOf);
    } else if (pick?.t === "pol") {
      const p = input.policies.find((x) => x.id === pick.id);
      if (p) {
        policy = policyLegs(model, groupsById, p, winSegs, w);
        legs = policy.legs;
        policy.src.forEach((id) => ((cls[id] = "src"), ids.add(id)));
        policy.dst.forEach((id) => ((cls[id] = "dst"), ids.add(id)));
      }
    } else if (pick?.t === "grp") {
      for (const id of groupNodes(model, groupsById.get(pick.id))) {
        cls[id] = "mem";
        ids.add(id);
      }
      const access = groupServices(services, input.groups, pick.id);
      for (const s of [...access.own, ...access.viaAll]) {
        opens.add(s.id);
        for (const t of s.tg) {
          if (!t.node) continue;
          cls[t.node] = cls[t.node] ?? "dst";
          ids.add(t.node);
        }
      }
    } else if (pick?.t === "net") {
      for (const n of Object.values(model.nodes))
        if (n.siteId === pick.id) ids.add(n.id);
      box = pick.id;
    }
    for (const l of legs) {
      ids.add(l.a);
      ids.add(l.b);
    }
    return { ids, cls, legs, policy, box, opens, active: !!pick && pick.t !== "peer" };
  }, [pick, services, model, winSegs, w, winServicesOf, input.policies, input.groups, groupsById]);

  const selNode = pick?.t === "peer" ? pick.id : node;

  /* ---------- React Flow nodes ---------- */
  // Every node carries its size as `measured`: these objects are new on each step of the time
  // strip, and React Flow hides a new object without it (and its lines) until it has measured
  // the card again – the map then blinked now and then while scrubbing.
  const rfNodes = React.useMemo<Node[]>(() => {
    const out: Node[] = [];
    for (const b of layout.boxes) {
      const site = model.sites.find((s) => s.id === b.siteId);
      const anyRouterOnline = site?.routerIds.some(
        (id) => model.nodes[id]?.online,
      );
      out.push({
        id: b.id,
        type: "topoSite",
        className: "topo-box",
        position: { x: b.x, y: b.y },
        style: { width: b.w, height: b.h },
        measured: { width: b.w, height: b.h },
        selectable: false,
        draggable: false,
        focusable: false,
        zIndex: -2,
        data: {
          title: site ? site.name : "Not in a site",
          outside: !site,
          online: anyRouterOnline,
          highlighted: !!site && selection.box === site.id,
          subtitle: site
            ? [
                site.description || null,
                `${site.routerIds.length} routing peer${
                  site.routerIds.length === 1 ? "" : "s"
                }`,
                site.cities.length
                  ? site.cities.join(", ")
                  : site.routerConnIps.length &&
                    site.routerConnIps.every(isPrivate)
                  ? "routers connect over the LAN"
                  : null,
              ]
                .filter(Boolean)
                .join(" · ")
            : "where NetBird sees them connect from",
        },
      });
      if (b.lan)
        out.push({
          id: `${b.id}:lan`,
          type: "topoLan",
          className: "topo-lan",
          parentId: b.id,
          position: { x: b.lan.x, y: b.lan.y },
          style: { width: b.lan.w, height: b.lan.h },
          measured: { width: b.lan.w, height: b.lan.h },
          selectable: false,
          draggable: false,
          focusable: false,
          zIndex: -1,
          data: { label: b.lan.label },
        });
    }
    for (const n of Object.values(model.nodes)) {
      const r = layout.rel[n.id];
      if (!r) continue;
      const touches = edges.some(
        (e) =>
          (e.a === selNode && e.b === n.id) ||
          (e.b === selNode && e.a === n.id),
      );
      const state = cn(
        n.id === selNode && "sel",
        selection.cls[n.id],
        selection.active
          ? !selection.ids.has(n.id) && "dim"
          : !!selNode && n.id !== selNode && !touches && "dim",
      );
      const badge =
        n.kind === "proxy"
          ? services.filter((s) => s.proxies.includes(n.id)).length
          : (servicesAt.get(n.id) ?? []).length;
      const subtitle = n.parent
        ? `in ${n.parent} · ${n.sub}`
        : !n.siteId && n.kind !== "internet"
        ? n.geo
          ? `${n.geo} · ${n.conn ?? ""}`
          : n.conn ?? n.sub
        : n.sub;
      const extra = chipExtra(n.id);
      const all = extra
        ? [...(servicesAt.get(n.id) ?? [])].sort(
            (a, b) =>
              // what the picked group can open first, so it isn't hidden behind "+N more"
              Number(selection.opens.has(b.id)) - Number(selection.opens.has(a.id)) ||
              a.domain.localeCompare(b.domain),
          )
        : [];
      const listed = all.length > MAX_CHIPS ? all.slice(0, MAX_CHIPS) : all;
      const data: CardNodeData = {
        node: n,
        state,
        badge,
        subtitle,
        headH: r.h - extra,
        services: listed.map((sv) => ({
          id: sv.id,
          domain: sv.domain,
          port: sv.l4
            ? `${sv.mode} :${sv.listen_port ?? ""}`
            : Array.from(new Set(sv.tg.filter((t) => t.node === n.id).map((t) => `:${t.port}`))).join(" "),
          access: sv.access,
          live: live$[sv.domain] ?? 0,
          picked: (pick?.t === "svc" && pick.id === sv.id) || selection.opens.has(sv.id),
        })),
        more: all.length - listed.length,
      };
      out.push({
        id: n.id,
        type: "topoCard",
        parentId: r.box,
        position: { x: r.x, y: r.y },
        style: { width: r.w, height: r.h },
        measured: { width: r.w, height: r.h },
        draggable: false,
        data,
      });
    }
    return out;
  }, [layout, model, selection, selNode, edges, services, servicesAt, chipExtra, live$, pick]);

  /* ---------- React Flow edges ---------- */
  const rfEdges = React.useMemo<Edge[]>(() => {
    const out: Edge[] = [];
    const shown = (id: string) => !!layout.rel[id];
    const vis = edges.filter((e) => shown(e.a) && shown(e.b));
    // site-to-site traffic as trunks, except the selected node's own lines and expanded trunks
    const { single, trunks } = bundle
      ? bundleTrunks(
          vis,
          (id) => layout.rel[id]?.box,
          (e, key) => openTrunks.has(key) || (!!selNode && (e.a === selNode || e.b === selNode)),
        )
      : { single: vis, trunks: [] };
    for (const t of trunks)
      out.push({
        id: `k:${t.key}`,
        source: t.a,
        target: t.b,
        type: "topoTrunk",
        data: {
          trunk: t,
          dim: selection.active || !!selNode,
          paused: !live,
          path: trunkLanes.get(t.key)?.drawn ?? null,
          labelAt: trunkLanes.get(t.key)?.labelAt ?? 0.5,
        },
        selectable: false,
        zIndex: 1,
      });
    single.forEach((e) => {
      const dim =
        selection.active || (!!selNode && e.a !== selNode && e.b !== selNode);
      out.push({
        id: `t:${e.id}`,
        source: e.a,
        target: e.b,
        type: "topoTraffic",
        data: { edge: e, dim, paused: !live, path: lanes.get(e.id) ?? null },
        selectable: false,
      });
    });
    const legs = selection.legs.filter((l) => shown(l.a) && shown(l.b));
    const legPaths = routeAll(legs);
    legs.forEach((l, i) => {
      out.push({
        id: `l:${l.a}>${l.b}`,
        source: l.a,
        target: l.b,
        type: "topoLeg",
        data: {
          label: l.label,
          live: l.live,
          unseen: l.unseen,
          kind: l.kind ?? (pick?.t === "pol" ? "policy" : undefined),
          path: legPaths[i],
        },
        selectable: false,
        zIndex: 5,
      });
    });
    return out;
  }, [edges, selection, selNode, layout, live, pick, routeAll, lanes, bundle, openTrunks, trunkLanes]);

  /* ---------- fit ---------- */
  const initialized = useNodesInitialized();
  const fitKey = `${layout.boxes
    .map((b) => `${b.id}:${b.x},${b.y},${b.w},${b.h}`)
    .join("|")}`;
  const fitBottom = STRIP_HEIGHT + 40;
  const fit = React.useCallback(
    (duration = 0) =>
      rf.fitView({ padding: fitPadding(fitBottom), duration }),
    [rf, fitBottom],
  );
  React.useEffect(() => {
    fitRef.current = fit;
  }, [fit]);
  React.useEffect(() => {
    if (!initialized) return;
    // positions reach React Flow's store a frame after the render
    const t = requestAnimationFrame(() => fit());
    return () => cancelAnimationFrame(t);
  }, [initialized, fitKey, fit]);

  const clickNode = (id: string) => {
    const t = model.nodes[id];
    if (!t) return;
    if (t.kind === "peer" || t.kind === "proxy") {
      choosePick(pick?.t === "peer" && pick.id === id ? null : { t: "peer", id });
    } else {
      setPick(null);
      setNode(node === id ? null : id);
    }
  };
  const choosePick = (p: Pick | null) => {
    setPick(p);
    setNode(p?.t === "peer" ? p.id : null);
    if (p?.t === "net") {
      const b = layout.boxes.find((x) => x.siteId === p.id);
      if (b)
        rf.fitBounds(
          { x: b.x, y: b.y, width: b.w, height: b.h },
          { padding: 0.15, duration: 400 },
        );
    }
  };


  const items = React.useMemo(
    () => selectorItems(model, input, services, live$),
    [model, input, services, live$],
  );
  const pickLabel = (() => {
    if (!pick) return "Everything";
    const it = items[pick.t].find((i) => i.id === pick.id);
    return it?.title ?? KIND_LABEL[pick.t];
  })();

  const allGroups = React.useMemo(
    () =>
      input.groups
        .filter((g) => g.name !== "All")
        .sort((a, b) => a.name.localeCompare(b.name)),
    [input.groups],
  );
  const { unplaced, weak } = React.useMemo(
    () => placementSummary(model),
    [model],
  );
  const panelOpen = !!(pick && pick.t !== "net") || !!node;

  return (
    <div
      ref={containerRef}
      className={"topo-canvas relative h-full w-full"}
      data-testid={"topology"}
    >
      <div
        className={cn(
          "h-full w-full transition-opacity duration-200",
          ready ? "opacity-100" : "opacity-0",
        )}
      >
        <ReactFlow
          nodes={rfNodes}
          edges={rfEdges}
          nodeTypes={TOPO_NODE_TYPES as unknown as NodeTypes}
          edgeTypes={TOPO_EDGE_TYPES as unknown as EdgeTypes}
          proOptions={{ hideAttribution: true }}
          colorMode={resolvedTheme === "light" ? "light" : "dark"}
          nodesConnectable={false}
          nodesDraggable={false}
          elementsSelectable={false}
          minZoom={0.1}
          maxZoom={2.5}
          onNodeClick={(ev, n) => {
            // a service chip inside the card selects that service
            const chip = (ev.target as HTMLElement).closest<HTMLElement>("[data-svc]");
            const id = chip?.dataset.svc;
            if (id) choosePick(pick?.t === "svc" && pick.id === id ? null : { t: "svc", id });
            else clickNode(n.id);
          }}
          onPaneClick={() => {
            setNode(null);
            setOpenTrunks(new Set());
            if (pick?.t === "peer") setPick(null);
          }}
          onEdgeMouseMove={(ev, e) => {
            const d = e.data as { edge?: TrafficEdge; trunk?: Trunk } | undefined;
            const r = containerRef.current?.getBoundingClientRect();
            if ((d?.edge || d?.trunk) && r)
              setTip({
                x: ev.clientX - r.left + 14,
                y: ev.clientY - r.top + 14,
                e: d.edge,
                t: d.trunk,
              });
          }}
          onEdgeClick={(_, e) => {
            const t = (e.data as { trunk?: Trunk } | undefined)?.trunk;
            if (!t) return;
            setTip(null);
            setOpenTrunks((s) => {
              const n = new Set(s);
              if (n.has(t.key)) n.delete(t.key);
              else n.add(t.key);
              return n;
            });
          }}
          onEdgeMouseLeave={() => setTip(null)}
        >
          <Background
            bgColor={canvasBackground(resolvedTheme)}
            gap={20}
            color={canvasDotColor(resolvedTheme)}
          />
        </ReactFlow>
      </div>

      {/* toolbar */}
      <div
        className={
          "pointer-events-none absolute left-0 right-0 top-0 z-10 p-3 md:px-6 md:py-4"
        }
      >
        <div
          className={
            "pointer-events-auto flex flex-wrap items-center gap-3 text-sm"
          }
        >
          {header}
          <button
            type={"button"}
            onClick={() => {
              onLiveChange(!live);
              if (!live) setPos(null);
            }}
            data-testid={"topo-live"}
            className={cn(
              "flex h-[40px] w-[132px] shrink-0 items-center gap-2 rounded-md border border-nb-gray-800 bg-nb-gray-920 px-3 text-nb-gray-200",
              !live && "opacity-60",
            )}
            title={liveHint}
          >
            <span
              className={cn(
                "h-2 w-2 rounded-full",
                live ? "topo-pulse bg-green-500" : "bg-nb-gray-500",
              )}
            />
            {live ? "Live traffic" : "Replay"}
          </button>
          <TopologySelector
            items={items}
            value={pick}
            label={pickLabel}
            onChange={choosePick}
          />
          <div
            className={
              "flex h-[40px] items-center gap-2 rounded-md border border-nb-gray-800 bg-nb-gray-920 pl-3 text-nb-gray-300"
            }
            title={
              "Traffic started by peers of this group is drawn grey and faded – e.g. a monitoring group – so the rest stands out."
            }
          >
            <span className={"whitespace-nowrap text-xs"}>
              Dim traffic from
            </span>
            <div className={"min-w-[130px]"}>
              <SelectDropdown
                value={quiet || "none"}
                onChange={(v) => setQuiet(v === "none" ? "" : v)}
                showSearch={allGroups.length > 8}
                size={"xs"}
                variant={"secondary"}
                className={"!h-[38px] !border-0 !bg-transparent"}
                options={[
                  { value: "none", label: "none" },
                  ...allGroups.map((g) => ({ value: g.id, label: g.name })),
                ]}
                data-testid={"topo-quiet"}
              />
            </div>
          </div>
          <button
            type={"button"}
            onClick={() => setShowResources((v) => !v)}
            className={cn(
              "flex h-[40px] items-center gap-2 rounded-md border border-nb-gray-800 bg-nb-gray-920 px-3 text-nb-gray-200",
              !showResources && "opacity-60",
            )}
            data-testid={"topo-resources"}
          >
            <LayersIcon size={14} />
            Resources {showResources ? "shown" : "hidden"}
          </button>
          <button
            type={"button"}
            onClick={() => {
              setBundle(!bundle);
              setOpenTrunks(new Set());
            }}
            className={cn(
              "flex h-[40px] items-center gap-2 rounded-md border border-nb-gray-800 bg-nb-gray-920 px-3 text-nb-gray-200",
              !bundle && "opacity-60",
            )}
            title={
              "Traffic between two sites as one line between the boxes – hover for the connections, click to expand"
            }
            data-testid={"topo-trunks"}
          >
            <WorkflowIcon size={14} />
            Sites {bundle ? "bundled" : "unbundled"}
          </button>
        </div>
      </div>

      <TopologyLegend
        pick={pick?.t ?? null}
        quiet={!!quiet}
        trunks={bundle}
        bottom={bottomOff}
      />

      {/* zoom */}
      <div
        className={
          "absolute left-4 z-10 flex flex-col overflow-hidden rounded-md border border-nb-gray-800 bg-nb-gray-920"
        }
        style={{ bottom: bottomOff }}
      >
        {[
          [PlusIcon, () => rf.zoomIn({ duration: 150 }), "Zoom in"],
          [MinusIcon, () => rf.zoomOut({ duration: 150 }), "Zoom out"],
          [MaximizeIcon, () => fit(300), "Fit"],
        ].map(([Icon, fn, title], i) => {
          const I = Icon as typeof PlusIcon;
          return (
            <button
              key={i}
              type={"button"}
              title={title as string}
              onClick={fn as () => void}
              className={
                "flex h-7 w-8 items-center justify-center border-b border-nb-gray-800 text-nb-gray-300 last:border-0 hover:text-nb-gray-100"
              }
            >
              <I size={13} />
            </button>
          );
        })}
      </div>

      {/* summary: not on phones; on larger screens it folds into an "i" chip after a moment */}
      {!panelOpen && !infoOpen && (
        <button
          type={"button"}
          onClick={() => setInfoOpen(true)}
          className={
            "absolute right-4 z-10 hidden h-7 w-7 items-center justify-center rounded-full border border-nb-gray-800 bg-nb-gray-940 text-nb-gray-400 hover:text-nb-gray-100 md:flex"
          }
          style={{ bottom: bottomOff }}
          title={"How this map is built"}
          aria-label={"How this map is built"}
          data-testid={"topo-summary-chip"}
        >
          <InfoIcon size={14} />
        </button>
      )}
      {!panelOpen && infoOpen && (
        <div
          className={
            "absolute right-4 z-10 hidden max-w-[440px] rounded-lg border border-nb-gray-800 bg-nb-gray-940 py-2.5 pl-3 pr-8 text-[11.5px] text-nb-gray-400 md:block"
          }
          style={{ bottom: bottomOff }}
          onMouseEnter={() => (infoHover.current = true)}
          onMouseLeave={() => {
            infoHover.current = false;
            if (infoDue.current) {
              infoDue.current = false;
              setInfoOpen(false);
            }
          }}
          data-testid={"topo-summary"}
        >
          <button
            type={"button"}
            onClick={() => setInfoOpen(false)}
            className={
              "absolute right-2 top-2 text-nb-gray-500 hover:text-nb-gray-100"
            }
            title={"Fold away"}
            aria-label={"Fold away"}
          >
            <ChevronDownIcon size={14} />
          </button>
          <b className={"text-nb-gray-200"}>Built from NetBird data only</b> –
          networks, resources, routing peers, peers (LAN addresses, connection
          IP, geo), reverse-proxy services and traffic events. Click a node to
          see <b className={"text-nb-gray-200"}>why it is where it is</b>.
          <ul className={"mt-1.5 list-disc pl-4"}>
            <li>
              <b className={"text-nb-gray-200"}>{unplaced.length} not placed</b>{" "}
              (dashed red): {unplaced.map((n) => n.name).join(", ") || "none"}
            </li>
            <li>
              <b className={"text-nb-gray-200"}>{weak.length} weak guesses</b>{" "}
              (amber): {weak.map((n) => n.name).join(", ") || "none"}
            </li>
            {!input.proxyPeers.length && (
              <li>
                No reverse-proxy peers (the server offers no /api/topology).
              </li>
            )}
            {!flows.length && <li>No traffic events in the last hour.</li>}
            {agg.unsupported && (
              <li>Older traffic needs the server&apos;s timeline endpoints – only the last hour is shown.</li>
            )}
          </ul>
        </div>
      )}

      <TopologyPanel
        ctx={{
          model,
          input,
          services,
          servicesAt,
          edges,
          live: live$,
          policy: selection.policy,
        }}
        pick={pick}
        node={node}
        onPick={choosePick}
        onClose={() => {
          setNode(null);
          setPick(null);
        }}
        bottom={bottomOff}
      />

      <TopologyTimeStrip
        nowAt={clock / 60000}
        model={model}
        segs={segs}
        rawFrom={rawFrom}
        newest={newest}
        end={end}
        span={span}
        live={live}
        onChange={scrubTo}
        onSpanChange={(m, e) => {
          setSpan(m);
          scrubTo(e);
        }}
        busy={agg.loading}
        enabled={trafficEnabled}
      />

      {tip && (tip.e || tip.t) && (
        <div
          className={
            "pointer-events-none absolute z-20 max-w-[360px] rounded-lg border border-nb-gray-800 bg-nb-gray-950/95 px-2.5 py-2 text-xs text-nb-gray-200"
          }
          style={{ left: tip.x, top: tip.y }}
          data-testid={tip.t ? "topo-trunk-tip" : "topo-edge-tip"}
        >
          {tip.e && (
            <>
              <b>
                {model.nodes[tip.e.a]?.name} → {model.nodes[tip.e.b]?.name}
              </b>
              {tip.e.via && <span className={"text-nb-gray-400"}> via {model.nodes[tip.e.via]?.name}</span>}
              <br />
              {tip.e.conns} conn · {formatBytes(tip.e.bytes)}
              {tip.e.drops ? ` · ${tip.e.drops} blocked` : ""}
              <br />
              <span className={"text-nb-gray-400"}>{tip.e.ports.slice(0, 6).join(", ")}</span>
              {tip.e.services.length > 0 && (
                <>
                  <br />
                  <span className={"text-netbird-300"}>
                    serves {tip.e.services.slice(0, 4).join(", ")}
                    {tip.e.services.length > 4 ? " …" : ""}
                  </span>
                </>
              )}
            </>
          )}
          {tip.t && (
            <>
              <b>
                {boxName(tip.t.a)} ⇄ {boxName(tip.t.b)}
              </b>
              <br />
              {formatBytes(tip.t.bytes)} · {tip.t.conns} conn · {tip.t.members.length} pair
              {tip.t.members.length === 1 ? "" : "s"}
              {tip.t.drops ? ` · ${tip.t.drops} blocked` : ""}
              <br />
              <span className={"text-nb-gray-400"}>
                {boxName(tip.t.a)} → {formatBytes(tip.t.ab)} · {boxName(tip.t.b)} → {formatBytes(tip.t.ba)}
              </span>
              <div className={"mt-1.5 border-t border-nb-gray-850 pt-1.5"}>
                {tip.t.members.slice(0, 5).map((m) => (
                  <div key={m.id} className={"flex gap-3"}>
                    <span className={"min-w-0 flex-1 truncate"}>
                      {model.nodes[m.a]?.name} → {model.nodes[m.b]?.name}
                    </span>
                    <span className={"font-mono text-[11px] text-nb-gray-300"}>{formatBytes(m.bytes)}</span>
                  </div>
                ))}
                {tip.t.members.length > 5 && (
                  <div className={"text-nb-gray-500"}>+{tip.t.members.length - 5} more</div>
                )}
              </div>
              <div className={"mt-1 text-nb-gray-500"}>click to show each connection</div>
            </>
          )}
        </div>
      )}
    </div>
  );
}
