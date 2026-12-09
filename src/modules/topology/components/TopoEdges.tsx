// Edges of the topology canvas. They ignore handles and draw a curve between
// the two node rectangles (like the mockup), so lines leave on the side that
// faces the other node.
import { cn } from "@utils/helpers";
import { EdgeProps, useInternalNode } from "@xyflow/react";
import * as React from "react";
import { Drawn, pointAt } from "@/modules/topology/model/route";
import { edgeDuration, edgeWidth, formatBytes, TrafficEdge } from "@/modules/topology/model/traffic";
import { Trunk, trunkWidth } from "@/modules/topology/model/trunks";

type Box = { x: number; y: number; w: number; h: number };

export type Curve = [d: string, labelX: number, labelY: number, arrowX: number, arrowY: number, arrowDeg: number];

/** Cubic from A to B (side or top/bottom anchors) plus label point and a mid-curve arrow pointing A → B. */
export function curve(A: Box, B: Box): Curve {
  const acx = A.x + A.w / 2;
  const acy = A.y + A.h / 2;
  const bcx = B.x + B.w / 2;
  const bcy = B.y + B.h / 2;
  let p0: [number, number], c1: [number, number], c2: [number, number], p1: [number, number];
  if (Math.abs(bcy - acy) > 70 && Math.abs(bcx - acx) < 300) {
    const dn = bcy > acy;
    const y1 = dn ? A.y + A.h : A.y;
    const y2 = dn ? B.y : B.y + B.h;
    const dy = Math.max(30, Math.abs(y2 - y1) / 2);
    p0 = [acx, y1]; c1 = [acx, dn ? y1 + dy : y1 - dy]; c2 = [bcx, dn ? y2 - dy : y2 + dy]; p1 = [bcx, y2];
  } else {
    const right = bcx >= acx;
    const x1 = right ? A.x + A.w : A.x;
    const x2 = right ? B.x : B.x + B.w;
    const dx = Math.max(50, Math.abs(x2 - x1) / 2);
    p0 = [x1, acy]; c1 = [right ? x1 + dx : x1 - dx, acy]; c2 = [right ? x2 - dx : x2 + dx, bcy]; p1 = [x2, bcy];
  }
  const d = `M${p0[0]},${p0[1]} C${c1[0]},${c1[1]} ${c2[0]},${c2[1]} ${p1[0]},${p1[1]}`;
  // point and tangent of the cubic at t = 0.5
  const ax = (p0[0] + 3 * c1[0] + 3 * c2[0] + p1[0]) / 8;
  const ay = (p0[1] + 3 * c1[1] + 3 * c2[1] + p1[1]) / 8;
  const tx = p1[0] + c2[0] - c1[0] - p0[0];
  const ty = p1[1] + c2[1] - c1[1] - p0[1];
  const deg = (Math.atan2(ty, tx) * 180) / Math.PI;
  return [d, (p0[0] + p1[0]) / 2, (p0[1] + p1[1]) / 2, ax, ay, deg];
}

/** Small chevron at the middle of an edge, pointing from the side that started the connection. */
export const Arrow = ({ x, y, deg, className }: { x: number; y: number; deg: number; className: string }) => (
  <path d={"M-4.5,-4 L2.5,0 L-4.5,4"} transform={`translate(${x},${y}) rotate(${deg})`} className={className} />
);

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

/** The routed path when there is one, else the plain curve between the two cards. */
function useGeometry(source: string, target: string, path?: Drawn | null): Curve | null {
  const boxes = useBoxes(source, target);
  if (path) return [path.d, path.mid[0], path.mid[1], path.mid[0], path.mid[1], path.deg];
  return boxes ? curve(boxes[0], boxes[1]) : null;
}

export type TrafficEdgeData = { edge: TrafficEdge; dim: boolean; paused: boolean; path?: Drawn | null };

export const TrafficEdgeView = ({ source, target, data }: EdgeProps & { data: TrafficEdgeData }) => {
  const geo = useGeometry(source, target, data.path);
  if (!geo) return null;
  const [d, , , ax, ay, deg] = geo;
  const e = data.edge;
  const tone = cn(e.quiet && "quiet", e.drops > 0 && e.conns === 0 && "blocked", data.dim && "dim");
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
      <Arrow x={ax} y={ay} deg={deg} className={cn("topo-edge base arrow", tone)} />
      <path d={d} fill={"none"} stroke={"transparent"} strokeWidth={14} className={"react-flow__edge-interaction"} />
    </>
  );
};

export type LegEdgeData = {
  label: string;
  live: boolean;
  kind?: "entry" | "policy";
  unseen?: boolean;
  path?: Drawn | null;
};

export const LegEdgeView = ({ source, target, data }: EdgeProps & { data: LegEdgeData }) => {
  const geo = useGeometry(source, target, data.path);
  if (!geo) return null;
  const [d, mx, my, ax, ay, deg] = geo;
  const label = data.label.length > 34 ? `${data.label.slice(0, 33)}…` : data.label;
  const tone = cn(data.kind, !data.live && "idle", data.unseen && "unseen");
  return (
    <>
      <path d={d} className={cn("topo-leg", data.kind, !data.live && "idle", data.unseen && "unseen")}>
        {data.unseen && <title>Outside the NetBird tunnel – never visible in traffic events, so it can&apos;t show live traffic</title>}
      </path>
      <Arrow x={ax} y={ay} deg={deg} className={cn("topo-leg arrow", tone)} />
      {label && (
        <text x={mx} y={my - 6} textAnchor={"middle"} className={cn("topo-leg-label", data.kind)}>
          {label}
        </text>
      )}
    </>
  );
};

export type TrunkEdgeData = {
  trunk: Trunk;
  dim: boolean;
  paused: boolean;
  path?: Drawn | null;
  /** Where along the trunk its label sits (0–1). */
  labelAt?: number;
};

/**
 * All traffic between two sites as one line between their boxes: width = bytes, a chevron
 * for each direction that carried traffic, the amount in the middle. Click expands it.
 */
export const TrunkEdgeView = ({ source, target, data }: EdgeProps & { data: TrunkEdgeData }) => {
  const geo = useGeometry(source, target, data.path);
  if (!geo) return null;
  const [d, mx, my] = geo;
  const t = data.trunk;
  const tone = cn(t.quiet && "quiet", t.drops > 0 && t.conns === 0 && "blocked", data.dim && "dim");
  const pts = data.path?.pts;
  const fwd = pts ? pointAt(pts, 0.32) : null;
  const back = pts ? pointAt(pts, 0.68) : null;
  return (
    <>
      <path
        d={d}
        className={cn("topo-edge base trunk", tone, data.paused && "paused")}
        strokeWidth={trunkWidth(t.bytes).toFixed(1)}
        style={{ ["--d" as string]: `${edgeDuration(t.conns).toFixed(2)}s` }}
      />
      {fwd && t.ab > 0 && <Arrow x={fwd.p[0]} y={fwd.p[1]} deg={fwd.deg} className={cn("topo-edge base arrow", tone)} />}
      {back && t.ba > 0 && (
        <Arrow x={back.p[0]} y={back.p[1]} deg={back.deg + 180} className={cn("topo-edge base arrow", tone)} />
      )}
      {(() => {
        // beside a vertical stretch, above a horizontal one
        const at = pts ? pointAt(pts, data.labelAt ?? 0.5) : { p: [mx, my] as [number, number], deg: 0 };
        const vertical = Math.abs(Math.sin((at.deg * Math.PI) / 180)) > 0.7;
        const off = trunkWidth(t.bytes) / 2 + 6;
        return (
          <text
            x={vertical ? at.p[0] + off : at.p[0]}
            y={vertical ? at.p[1] + 4 : at.p[1] - off}
            textAnchor={vertical ? "start" : "middle"}
            className={cn("topo-trunk-label", data.dim && "dim")}
          >
            {formatBytes(t.bytes)} · {t.members.length}
          </text>
        );
      })()}
      <path d={d} fill={"none"} stroke={"transparent"} strokeWidth={18} className={"react-flow__edge-interaction"} />
    </>
  );
};

export const TOPO_EDGE_TYPES = {
  topoTraffic: TrafficEdgeView,
  topoLeg: LegEdgeView,
  topoTrunk: TrunkEdgeView,
};
