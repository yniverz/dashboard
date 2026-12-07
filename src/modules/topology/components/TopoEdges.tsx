// Edges of the topology canvas. They ignore handles and draw a curve between
// the two node rectangles (like the mockup), so lines leave on the side that
// faces the other node.
import { cn } from "@utils/helpers";
import { EdgeProps, useInternalNode } from "@xyflow/react";
import * as React from "react";
import { edgeDuration, edgeWidth, TrafficEdge } from "@/modules/topology/model/traffic";

type Box = { x: number; y: number; w: number; h: number };

export function curve(A: Box, B: Box): [string, number, number] {
  const acx = A.x + A.w / 2;
  const acy = A.y + A.h / 2;
  const bcx = B.x + B.w / 2;
  const bcy = B.y + B.h / 2;
  if (Math.abs(bcy - acy) > 70 && Math.abs(bcx - acx) < 300) {
    const dn = bcy > acy;
    const y1 = dn ? A.y + A.h : A.y;
    const y2 = dn ? B.y : B.y + B.h;
    const dy = Math.max(30, Math.abs(y2 - y1) / 2);
    return [
      `M${acx},${y1} C${acx},${dn ? y1 + dy : y1 - dy} ${bcx},${dn ? y2 - dy : y2 + dy} ${bcx},${y2}`,
      (acx + bcx) / 2,
      (y1 + y2) / 2,
    ];
  }
  const right = bcx >= acx;
  const x1 = right ? A.x + A.w : A.x;
  const x2 = right ? B.x : B.x + B.w;
  const dx = Math.max(50, Math.abs(x2 - x1) / 2);
  return [
    `M${x1},${acy} C${right ? x1 + dx : x1 - dx},${acy} ${right ? x2 - dx : x2 + dx},${bcy} ${x2},${bcy}`,
    (x1 + x2) / 2,
    (acy + bcy) / 2,
  ];
}

function useBoxes(source: string, target: string): [Box, Box] | null {
  const a = useInternalNode(source);
  const b = useInternalNode(target);
  if (!a || !b) return null;
  const box = (n: NonNullable<typeof a>): Box => ({
    x: n.internals.positionAbsolute.x,
    y: n.internals.positionAbsolute.y,
    w: n.measured?.width ?? n.width ?? 0,
    h: n.measured?.height ?? n.height ?? 0,
  });
  return [box(a), box(b)];
}

export type TrafficEdgeData = { edge: TrafficEdge; dim: boolean; paused: boolean };

export const TrafficEdgeView = ({ source, target, data }: EdgeProps & { data: TrafficEdgeData }) => {
  const boxes = useBoxes(source, target);
  if (!boxes) return null;
  const [d] = curve(boxes[0], boxes[1]);
  const e = data.edge;
  return (
    <>
      <path
        d={d}
        className={cn(
          "topo-edge base",
          e.quiet && "quiet",
          e.drops > 0 && e.conns === 0 && "blocked",
          data.dim && "dim",
          data.paused && "paused",
        )}
        strokeWidth={edgeWidth(e.bytes).toFixed(1)}
        style={{ ["--d" as string]: `${edgeDuration(e.conns).toFixed(2)}s` }}
      />
      <path d={d} fill={"none"} stroke={"transparent"} strokeWidth={14} className={"react-flow__edge-interaction"} />
    </>
  );
};

export type LegEdgeData = { label: string; live: boolean; kind?: "entry" | "policy" };

export const LegEdgeView = ({ source, target, data }: EdgeProps & { data: LegEdgeData }) => {
  const boxes = useBoxes(source, target);
  if (!boxes) return null;
  const [d, mx, my] = curve(boxes[0], boxes[1]);
  const label = data.label.length > 34 ? `${data.label.slice(0, 33)}…` : data.label;
  return (
    <>
      <path d={d} className={cn("topo-leg", data.kind, !data.live && "idle")} />
      {label && (
        <text x={mx} y={my - 6} textAnchor={"middle"} className={cn("topo-leg-label", data.kind)}>
          {label}
        </text>
      )}
    </>
  );
};

export const TOPO_EDGE_TYPES = {
  topoTraffic: TrafficEdgeView,
  topoLeg: LegEdgeView,
};
