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
import { TopoFlow, TopologyInput } from "./model/types";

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
