// Loads everything the topology needs from the management API: the account's
// peers, groups, policies, networks, reverse-proxy services, the hidden
// proxy peers (`/topology`) and the last hour of traffic events, plus the
// live stream (`/events/network-traffic/stream`) when the server offers it.
import useFetchApi, { useApiCall, useNetBirdFetch } from "@utils/api";
import loadConfig from "@utils/config";
import * as React from "react";
import useSWR from "swr";
import { TrafficEvent } from "@/cloud/traffic-events/interfaces/TrafficEvent";
import { usePermissions } from "@/contexts/PermissionsProvider";
import { Group } from "@/interfaces/Group";
import { Network, NetworkResource, NetworkRouter } from "@/interfaces/Network";
import { Peer } from "@/interfaces/Peer";
import { Policy } from "@/interfaces/Policy";
import { ReverseProxy } from "@/interfaces/ReverseProxy";
import { buildInput, toFlow, TopologyResponse } from "./model/adapters";
import { parseSseBlock } from "./model/sse";
import { TimelineRow, TopoFlow, TopologyInput } from "./model/types";

const config = loadConfig();

export const REPLAY_MINUTES = 60;
const PAGE_SIZE = 1000;
const MAX_PAGES = 30;

type TrafficPage = {
  data: TrafficEvent[];
  total_pages?: number;
};

export function useTopologyInput(): { input?: TopologyInput; isLoading: boolean } {
  const { permission } = usePermissions();
  const { data: peers } = useFetchApi<Peer[]>("/peers");
  const { data: groups } = useFetchApi<Group[]>("/groups");
  const { data: policies } = useFetchApi<Policy[]>("/policies", true);
  const { data: networks } = useFetchApi<Network[]>("/networks", true);
  const { data: resources } = useFetchApi<NetworkResource[]>(
    "/networks/resources",
    true,
  );
  const { data: services } = useFetchApi<ReverseProxy[]>(
    "/reverse-proxies/services",
    true,
    true,
    !!permission?.services?.read,
  );
  // Only the modified management server has this endpoint; without it the
  // hidden proxy peers are simply missing from the map.
  const { data: topology } = useFetchApi<TopologyResponse>(
    "/topology",
    true,
    false,
    true,
    { shouldRetryOnError: false },
  );

  const networkApi = useApiCall<NetworkRouter[]>("/networks", true);
  const networkIds = (networks ?? []).map((n) => n.id).join(",");
  const { data: routers } = useSWR(
    networks ? ["topology-routers", networkIds] : null,
    async () => {
      const lists = await Promise.all(
        (networks ?? []).map((n) =>
          networkApi.get(`/${n.id}/routers`).catch(() => [] as NetworkRouter[]),
        ),
      );
      return Object.fromEntries(
        (networks ?? []).map((n, i) => [n.id, Array.isArray(lists[i]) ? lists[i] : []]),
      ) as Record<string, NetworkRouter[]>;
    },
    { revalidateOnFocus: false },
  );

  const input = React.useMemo(() => {
    if (!peers || !groups) return undefined;
    return buildInput({
      peers,
      groups,
      policies: policies ?? [],
      networks: networks ?? [],
      routers: routers ?? {},
      resources: resources ?? [],
      services: Array.isArray(services) ? services : [],
      topology: topology && !Array.isArray(topology) ? topology : undefined,
    });
  }, [peers, groups, policies, networks, routers, resources, services, topology]);

  return { input, isLoading: !input };
}

/** The last hour of traffic events (all pages), refreshed every minute. */
export function useTrafficHistory(enabled: boolean, paused: boolean) {
  const api = useApiCall<TrafficPage>("/events/network-traffic", true);
  const { data, isLoading, mutate } = useSWR(
    enabled ? ["topology-traffic"] : null,
    async () => {
      const end = new Date();
      const start = new Date(end.getTime() - REPLAY_MINUTES * 60000);
      const out: TopoFlow[] = [];
      for (let page = 1; page <= MAX_PAGES; page++) {
        const q = new URLSearchParams({
          page: String(page),
          page_size: String(PAGE_SIZE),
          start_date: start.toISOString(),
          end_date: end.toISOString(),
        });
        const res = await api.get(`?${q}`);
        for (const e of res?.data ?? []) {
          const f = toFlow(e);
          if (f) out.push(f);
        }
        if (!res?.total_pages || page >= res.total_pages) break;
      }
      return out;
    },
    {
      refreshInterval: paused ? 0 : 60000,
      revalidateOnFocus: false,
      keepPreviousData: true,
    },
  );
  return { flows: data, isLoading, refresh: mutate };
}

export type StreamState = "off" | "connecting" | "live" | "unsupported" | "error";

/**
 * Reads `GET /events/network-traffic/stream` (Server-Sent Events). Uses fetch
 * instead of EventSource so the bearer token can be sent. Each `traffic`
 * event carries an array of traffic events.
 */
export function useTrafficStream(
  enabled: boolean,
  onEvents: (flows: TopoFlow[]) => void,
): StreamState {
  const { fetch } = useNetBirdFetch(true);
  const [state, setState] = React.useState<StreamState>("off");
  const onEventsRef = React.useRef(onEvents);
  onEventsRef.current = onEvents;
  const fetchRef = React.useRef(fetch);
  fetchRef.current = fetch;
  const [visible, setVisible] = React.useState(
    typeof document === "undefined" || document.visibilityState === "visible",
  );

  React.useEffect(() => {
    const on = () => setVisible(document.visibilityState === "visible");
    document.addEventListener("visibilitychange", on);
    return () => document.removeEventListener("visibilitychange", on);
  }, []);

  React.useEffect(() => {
    if (!enabled || !visible || state === "unsupported") return;
    const ctrl = new AbortController();
    let retry: ReturnType<typeof setTimeout> | undefined;
    let attempt = 0;

    const run = async () => {
      setState("connecting");
      try {
        const res = await fetchRef.current(
          `${config.apiOrigin}/api/events/network-traffic/stream`,
          { signal: ctrl.signal },
        );
        if (res.status === 404 || res.status === 405 || res.status === 501) {
          setState("unsupported");
          return;
        }
        if (!res.ok || !res.body) throw new Error(`stream ${res.status}`);
        // a server without the stream answers with JSON (or the SPA's HTML)
        if (!(res.headers.get("content-type") ?? "").includes("text/event-stream")) {
          setState("unsupported");
          return;
        }
        setState("live");
        attempt = 0;
        const reader = res.body.getReader();
        const dec = new TextDecoder();
        let buf = "";
        for (;;) {
          const { value, done } = await reader.read();
          if (done) break;
          buf += dec.decode(value, { stream: true });
          let i: number;
          while ((i = buf.indexOf("\n\n")) !== -1) {
            const block = buf.slice(0, i);
            buf = buf.slice(i + 2);
            const flows = parseSseBlock(block);
            if (flows.length) onEventsRef.current(flows);
          }
        }
        throw new Error("stream ended");
      } catch {
        if (ctrl.signal.aborted) return;
        setState("error");
        attempt++;
        retry = setTimeout(run, Math.min(30000, 2000 * 2 ** Math.min(attempt, 4)));
      }
    };
    run();
    return () => {
      ctrl.abort();
      if (retry) clearTimeout(retry);
    };
    // state is read only to stop retrying an unsupported server
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [enabled, visible]);

  if (state === "unsupported") return state;
  return enabled && visible ? state : "off";
}

/* ---------------- [custom] long time ranges (server fork endpoints) ---------------- */

type TimelineResponse = {
  step: number;
  oldest: number;
  raw_since: number;
  data: TimelineRow[];
};
/** Buckets per timeline request. */
export const CHUNK_BUCKETS = 240;

export type TimelineChunk = {
  /** Step in minutes and chunk index: buckets start at (idx * CHUNK_BUCKETS + i) * step minutes. */
  step: number;
  idx: number;
  rows: TimelineRow[];
};

/** Chunks are asked for once zooming and scrolling pause this long (a zoom passes many steps). */
const SETTLE_MS = 100;

export type TimelineState = {
  /** Step of `chunks`: the asked one, or the one shown before while that is still loading. */
  step: number;
  /** Loaded chunks of that step, by index. */
  chunks: Map<number, TimelineChunk>;
  /** Oldest data the server has (minute), null = unknown yet. */
  oldest: number | null;
  /** First minute with raw rows (finer than an hour). */
  rawSince: number | null;
  /** The server has no timeline endpoint (upstream image): only the raw last hour exists. */
  unsupported: boolean;
  loading: boolean;
};

const chunkSpan = (step: number) => step * CHUNK_BUCKETS;

/**
 * Loads the timeline chunks of `step` (minutes) that cover [from, to] (minutes), keeps them
 * per step, and refreshes the newest chunk every minute while `live`.
 */
export function useTimeline(
  enabled: boolean,
  step: number,
  from: number,
  to: number,
  newest: number,
  live: boolean,
): TimelineState {
  const api = useApiCall<TimelineResponse>("/events/network-traffic", true);
  const [store, setStore] = React.useState<{
    chunks: Map<string, TimelineChunk & { at: number }>;
    oldest: number | null;
    rawSince: number | null;
  }>(() => ({ chunks: new Map(), oldest: null, rawSince: null }));
  /** Requests on the way (only read in effects and callbacks). */
  const inflight = React.useRef(new Set<string>());
  const [unsupported, setUnsupported] = React.useState(false);
  // the newest chunk goes stale every minute while live
  const [tick, setTick] = React.useState(0);
  React.useEffect(() => {
    if (!live || !enabled) return;
    const t = setInterval(() => setTick((x) => x + 1), 60000);
    return () => clearInterval(t);
  }, [live, enabled]);

  const span = chunkSpan(step);
  const first = Math.floor(from / span);
  const last = Math.floor(Math.min(to, newest) / span);
  const newestIdx = Math.floor(newest / span);

  const load = React.useEffectEvent((idx: number, key: string) => {
    inflight.current.add(key);
    const q = new URLSearchParams({
      start_date: new Date(idx * span * 60000).toISOString(),
      end_date: new Date((idx + 1) * span * 60000).toISOString(),
      step: String(step * 60),
    });
    api
      .get(`/timeline?${q}`)
      .then((res) =>
        setStore((s) => {
          const chunks = new Map(s.chunks);
          chunks.set(key, { step, idx, rows: res?.data ?? [], at: Date.now() });
          return {
            chunks,
            oldest: res?.oldest ? Math.floor(res.oldest / 60000) : s.oldest,
            rawSince: res?.raw_since ? Math.floor(res.raw_since / 60000) : s.rawSince,
          };
        }),
      )
      .catch((err: { code?: number }) => {
        if (err?.code === 404 || err?.code === 405 || err?.code === 501) setUnsupported(true);
      })
      .finally(() => inflight.current.delete(key));
  });

  React.useEffect(() => {
    if (!enabled || unsupported) return;
    const ask = () => {
      const now = Date.now();
      for (let idx = first; idx <= last; idx++) {
        const key = `${step}:${idx}`;
        const have = store.chunks.get(key);
        const stale = !!have && idx === newestIdx && live && now - have.at > 55000;
        if ((have && !stale) || inflight.current.has(key)) continue;
        // nothing before the oldest data
        if (store.oldest !== null && (idx + 1) * span < store.oldest) continue;
        load(idx, key);
      }
    };
    const t = setTimeout(ask, store.chunks.size ? SETTLE_MS : 0);
    return () => clearTimeout(t);
  }, [enabled, unsupported, step, first, last, newestIdx, live, span, store, tick]);

  // still missing a chunk that should be there
  let loading = false;
  if (enabled && !unsupported)
    for (let idx = first; idx <= last && !loading; idx++)
      loading = !store.chunks.has(`${step}:${idx}`) && !(store.oldest !== null && (idx + 1) * span < store.oldest);

  // the curve of the last complete step stays until the new step has loaded
  const [complete, setComplete] = React.useState(step);
  if (!loading && complete !== step) setComplete(step);
  const show = loading ? complete : step;
  const chunks = React.useMemo(() => {
    const m = new Map<number, TimelineChunk>();
    store.chunks.forEach((c) => c.step === show && m.set(c.idx, c));
    return m;
  }, [store.chunks, show]);

  return {
    step: show,
    chunks,
    oldest: store.oldest,
    rawSince: store.rawSince,
    unsupported,
    loading,
  };
}

/**
 * Traffic summed over [from, to) minutes (`/events/network-traffic/aggregate`). Null range =
 * nothing to load. While the range moves (scrubbing), one request runs at a time and the
 * newest range is asked for next, so the map follows the tape; results are cached, and the
 * last result stays until the next one arrives.
 */
export function useAggregateFlows(range: [number, number] | null): {
  flows: TopoFlow[];
  /** Range the flows belong to (may lag behind `range` while loading). */
  of: [number, number] | null;
  loading: boolean;
  unsupported: boolean;
} {
  const api = useApiCall<TrafficPage>("/events/network-traffic", true);
  const key = range ? `${range[0]}-${range[1]}` : "";
  const [result, setResult] = React.useState<{ key: string; flows: TopoFlow[] }>({ key: "", flows: [] });
  const [unsupported, setUnsupported] = React.useState(false);
  const cache = React.useRef(new Map<string, TopoFlow[]>());
  const busy = React.useRef(false);
  const wanted = React.useRef(key);

  const fetchRange = React.useEffectEvent(async (k: string): Promise<TopoFlow[] | null> => {
    const [a, b] = k.split("-").map(Number);
    const q = new URLSearchParams({
      start_date: new Date(a * 60000).toISOString(),
      end_date: new Date(b * 60000).toISOString(),
    });
    try {
      const res = await api.get(`/aggregate?${q}`);
      const out: TopoFlow[] = [];
      for (const e of res?.data ?? []) {
        const f = toFlow(e);
        if (f) out.push(f);
      }
      return out;
    } catch (err) {
      const c = (err as { code?: number })?.code;
      if (c === 404 || c === 405 || c === 501) setUnsupported(true);
      return null;
    }
  });

  React.useEffect(() => {
    wanted.current = key;
    if (!key || unsupported) return;
    const hit = cache.current.get(key);
    if (hit) {
      // a cached range shows at once (deferred: no state change inside the effect body)
      queueMicrotask(() => setResult({ key, flows: hit }));
      return;
    }
    if (busy.current) return; // the running request picks up `wanted` when it ends
    busy.current = true;
    (async () => {
      let k = key;
      while (k) {
        const flows = await fetchRange(k);
        if (flows) {
          cache.current.set(k, flows);
          if (cache.current.size > 40) cache.current.delete(cache.current.keys().next().value!);
          setResult({ key: k, flows });
        }
        const next = wanted.current;
        k = next && next !== k && !cache.current.has(next) ? next : "";
        if (next && cache.current.has(next)) setResult({ key: next, flows: cache.current.get(next)! });
      }
      busy.current = false;
    })();
  }, [key, unsupported]);

  const of = result.key ? (result.key.split("-").map(Number) as [number, number]) : null;
  return {
    flows: key ? result.flows : [],
    of: key ? of : null,
    loading: !!key && result.key !== key && !unsupported,
    unsupported,
  };
}
