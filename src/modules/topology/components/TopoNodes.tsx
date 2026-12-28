// Nodes of the topology canvas: site frames, LAN areas, peers/resources.
import TruncatedText from "@components/ui/TruncatedText";
import { cn } from "@utils/helpers";
import { Handle, NodeProps, Position } from "@xyflow/react";
import { GlobeIcon, NetworkIcon, RouteIcon, ServerIcon } from "lucide-react";
import * as React from "react";
import { ResourceIcon } from "@/assets/icons/ResourceIcon";
import { OSLogo } from "@/modules/peers/PeerOSCell";
import { CHIP_GAP, CHIP_H } from "@/modules/topology/model/layout";
import { TopoNode } from "@/modules/topology/model/placement";
import { formatBytes } from "@/modules/topology/model/traffic";

const HIDDEN_HANDLE = "!opacity-0 !pointer-events-none !w-1 !h-1 !min-w-0 !min-h-0 !border-0";

export type SiteNodeData = {
  title: string;
  subtitle: string;
  outside: boolean;
  online?: boolean;
  highlighted?: boolean;
};

export const SiteNode = ({ data }: NodeProps & { data: SiteNodeData }) => (
  <div
    className={cn(
      "h-full w-full rounded-2xl border bg-nb-gray-900/[0.08] px-4 py-3",
      data.outside ? "border-dashed border-nb-gray-800" : "border-nb-gray-850",
      data.highlighted && "!border-netbird-400 border-[1.5px]",
    )}
    data-testid={"topo-site"}
  >
    {/* trunks (site-to-site traffic) attach to the box; the path is routed, the handles only make the edge valid */}
    <Handle type={"target"} position={Position.Left} className={HIDDEN_HANDLE} />
    <Handle type={"source"} position={Position.Right} className={HIDDEN_HANDLE} />
    <div className={"flex items-center gap-2"}>
      <span className={"text-[13px] font-semibold text-nb-gray-100"}>{data.title}</span>
      {!data.outside && (
        <span
          className={cn(
            "ml-auto h-2 w-2 rounded-full",
            data.online ? "bg-green-500" : "bg-nb-gray-600",
          )}
        />
      )}
    </div>
    <div className={"text-[11px] text-nb-gray-400 truncate"}>{data.subtitle}</div>
  </div>
);

export type LanNodeData = { label: string };

export const LanNode = ({ data }: NodeProps & { data: LanNodeData }) => (
  <div
    className={
      "h-full w-full rounded-[10px] border border-dashed border-nb-gray-850 bg-nb-gray-900/[0.04] px-2.5 pt-2"
    }
  >
    <div className={"truncate text-[10px] leading-none tracking-wider text-nb-gray-500 uppercase"}>{data.label}</div>
  </div>
);

/** A reverse-proxy service with a target on this node, drawn as a chip inside the card. */
export type CardService = {
  id: string;
  domain: string;
  /** Ports of its targets on this node (or the L4 mode). */
  port: string;
  access: "netbird" | "sso" | "password" | "open" | "mixed" | "l4";
  /** Bytes in the current window. */
  live: number;
  /** Part of the current selection. */
  picked?: boolean;
};

export type CardNodeData = {
  node: TopoNode;
  /** Extra classes: sel, dim, src, dst, mem. */
  state: string;
  badge?: number;
  subtitle: string;
  /** Service chips (shown with the resources); `more` = services not listed. */
  services?: CardService[];
  more?: number;
  /** Height of the header row (the rest of the card holds the chips). */
  headH: number;
};

const ACCESS_DOT: Record<CardService["access"], string> = {
  netbird: "bg-netbird-400",
  sso: "bg-sky-400",
  mixed: "bg-yellow-400",
  l4: "bg-purple-400",
  open: "bg-nb-gray-400",
  password: "bg-nb-gray-400",
};
const ACCESS_TITLE: Record<CardService["access"], string> = {
  netbird: "NetBird only",
  sso: "NetBird SSO",
  mixed: "SSO with open paths",
  l4: "TCP/UDP relay",
  open: "no NetBird auth",
  password: "password / PIN",
};

/** Chips carry their service in data-svc; the canvas' node click handler reads it. */
const ServiceChip = ({ s }: { s: CardService }) => (
  <button
    type={"button"}
    data-svc={s.id}
    className={cn(
      "topo-chip flex w-full items-center gap-1.5 rounded-[5px] border px-1.5 text-left text-[10px] leading-none",
      s.picked
        ? "border-netbird-400/70 bg-netbird-400/10"
        : "border-nb-gray-850 bg-nb-gray-940/70 hover:border-nb-gray-700",
    )}
    style={{ height: CHIP_H }}
    title={`${s.domain} · ${ACCESS_TITLE[s.access]}${s.live ? ` · ${formatBytes(s.live)} in the window` : ""}`}
    data-testid={"topo-chip"}
  >
    <span className={cn("h-1.5 w-1.5 shrink-0 rounded-full", ACCESS_DOT[s.access])} aria-hidden />
    <span className={"min-w-0 flex-1 truncate text-nb-gray-200"}>{s.domain}</span>
    {s.live > 0 && <span className={"topo-pulse h-1.5 w-1.5 shrink-0 rounded-full bg-green-500"} aria-hidden />}
    <span className={"shrink-0 font-mono text-[9.5px] text-nb-gray-500"}>{s.port}</span>
  </button>
);


function NodeIcon({ n }: { n: TopoNode }) {
  if (n.kind === "res") return <ResourceIcon type={"host"} size={14} />;
  if (n.kind === "lan") return <NetworkIcon size={14} className={"text-nb-gray-300"} />;
  if (n.kind === "internet") return <GlobeIcon size={14} className={"text-nb-gray-300"} />;
  if (n.kind === "proxy") return <ServerIcon size={14} className={"text-nb-gray-300"} />;
  if (n.router) return <RouteIcon size={14} className={"text-nb-gray-300"} />;
  return (
    <div className={"h-[15px] w-[15px] grayscale contrast-[40%] flex items-center"}>
      <OSLogo os={n.os ?? ""} size={15} />
    </div>
  );
}

export const CardNode = ({ data }: NodeProps & { data: CardNodeData }) => {
  const n = data.node;
  const flat = n.kind === "res" || n.kind === "lan" || n.kind === "internet";
  const chips = data.services ?? [];
  return (
    <div
      className={cn(
        "topo-card relative h-full w-full rounded-lg border px-2 cursor-pointer",
        flat ? "bg-nb-gray-930 border-nb-gray-850" : "bg-nb-gray-920 border-nb-gray-800",
        n.strength === "weak" && "border-yellow-400/50",
        n.strength === "none" && (n.kind === "peer" || n.kind === "proxy") && "border-red-500/50 border-dashed",
        data.state,
      )}
      data-testid={`topo-node-${n.kind}`}
      data-node-id={n.id}
    >
      <Handle type={"target"} position={Position.Left} className={HIDDEN_HANDLE} />
      <Handle type={"source"} position={Position.Right} className={HIDDEN_HANDLE} />
      <div className={"flex items-center gap-2"} style={{ height: data.headH - 2 }}>
        <div className={"flex h-[26px] w-[26px] shrink-0 items-center justify-center rounded-md bg-nb-gray-850"}>
          <NodeIcon n={n} />
        </div>
        <div className={"min-w-0 flex-1 leading-tight"}>
          <div className={"text-[11.5px] font-medium text-nb-gray-100"}>
            <TruncatedText text={n.name} maxWidth={"128px"} hideTooltip />
          </div>
          <div className={"text-[10px] text-nb-gray-400 truncate"}>{data.subtitle}</div>
        </div>
      </div>
      {chips.length > 0 && (
        <div className={"flex flex-col"} style={{ gap: CHIP_GAP }} data-testid={"topo-chips"}>
          {chips.map((s) => (
            <ServiceChip key={s.id} s={s} />
          ))}
          {!!data.more && (
            <button
              type={"button"}
              data-more={""}
              className={"flex items-center px-1.5 text-left text-[10px] text-nb-gray-400 hover:text-nb-gray-100"}
              style={{ height: CHIP_H }}
            >
              +{data.more} more
            </button>
          )}
        </div>
      )}
      {n.kind === "peer" && (
        <span
          className={cn(
            "absolute right-2 top-2 h-2 w-2 rounded-full",
            n.online ? "bg-green-500" : "bg-nb-gray-600",
          )}
        />
      )}
      {!!data.badge && !chips.length && (
        <span
          className={
            "absolute bottom-1 right-2 rounded-full border border-netbird-400/50 bg-netbird-400/15 px-1.5 text-[9.5px] font-bold text-netbird-300"
          }
          title={"Reverse-proxy services"}
        >
          {data.badge}
        </span>
      )}
    </div>
  );
};

export const TOPO_NODE_TYPES = {
  topoSite: SiteNode,
  topoLan: LanNode,
  topoCard: CardNode,
};
