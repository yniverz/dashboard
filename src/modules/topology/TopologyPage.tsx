"use client";

// Topology page: wires the management API (REST + live stream) into the view.
import { useRouter } from "next/navigation";
import * as React from "react";
import Skeleton from "react-loading-skeleton";
import { usePermissions } from "@/contexts/PermissionsProvider";
import { useAccount } from "@/modules/account/useAccount";
import { FlowSelector, TOPOLOGY_VIEW } from "@/modules/control-center/header/FlowSelector";
import { TopoFlow } from "./model/types";
import { TopologyView } from "./TopologyView";
import {
  REPLAY_MINUTES,
  useTopologyInput,
  useTrafficHistory,
  useTrafficStream,
} from "./useTopologyData";

export function TopologyPage() {
  const router = useRouter();
  const { permission } = usePermissions();
  const canReadEvents = !!permission?.events?.read;
  const { input } = useTopologyInput();
  const account = useAccount();
  const [live, setLive] = React.useState(true);
  const { flows: history } = useTrafficHistory(canReadEvents, !live);
  const [streamed, setStreamed] = React.useState<TopoFlow[]>([]);

  const onStream = React.useCallback((f: TopoFlow[]) => {
    const cutoff = Date.now() - REPLAY_MINUTES * 60000;
    setStreamed((s) => [...s.filter((x) => x.t >= cutoff), ...f]);
  }, []);
  const stream = useTrafficStream(live && canReadEvents, onStream);

  const flows = React.useMemo(() => {
    const h = history ?? [];
    const newest = h.reduce((m, x) => Math.max(m, x.t), 0);
    // the history covers everything up to its newest window; the stream adds what came after
    return [...h, ...streamed.filter((x) => x.t >= newest)];
  }, [history, streamed]);

  const liveHint = !canReadEvents
    ? "no permission for traffic events"
    : stream === "live"
    ? "stream"
    : stream === "unsupported"
    ? "refresh 1 min"
    : stream === "connecting" || stream === "error"
    ? "connecting…"
    : undefined;

  const header = (
    <FlowSelector
      value={TOPOLOGY_VIEW}
      onChange={(v) => router.push(`/control-center?tab=${v}`)}
    />
  );

  if (!input)
    return (
      <div className={"p-default py-6"}>
        <Skeleton height={40} width={420} />
        <Skeleton height={480} className={"mt-4"} />
      </div>
    );

  return (
    <TopologyView
      input={input}
      flows={flows}
      header={header}
      live={live}
      onLiveChange={setLive}
      liveHint={live ? liveHint : undefined}
      trafficEnabled={canReadEvents}
      reportIntervalSec={account?.settings?.extra?.network_traffic_interval_seconds ?? 60}
    />
  );
}
