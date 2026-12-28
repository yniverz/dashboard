// [custom] Legend for the Topology page; shows the entries that matter for the current selection.
import { cn } from "@utils/helpers";
import { ChevronDownIcon, ChevronUpIcon } from "lucide-react";
import React from "react";

type Props = {
  pick: "svc" | "pol" | "grp" | "peer" | "net" | null;
  quiet: boolean;
  /** Site-to-site traffic is drawn as trunks. */
  trunks?: boolean;
  /** Distance from the bottom edge in px (room for the time strip). */
  bottom?: number;
};

const Line = ({
  cls,
  dash,
  w = 2,
}: {
  cls: string;
  dash: string;
  w?: number;
}) => (
  <svg width={26} height={8} className={"shrink-0"} aria-hidden>
    <line
      x1={1}
      y1={4}
      x2={25}
      y2={4}
      strokeWidth={w}
      strokeDasharray={dash}
      strokeLinecap={"round"}
      className={cls}
    />
  </svg>
);
const Ring = ({ color }: { color: string }) => (
  <span
    className={"inline-block h-3 w-4 shrink-0 rounded-[4px] border-[1.5px]"}
    style={{ borderColor: color }}
    aria-hidden
  />
);

export function TopologyLegend({ pick, quiet, trunks, bottom = 16 }: Props) {
  const [open, setOpen] = React.useState(false); // collapsed by default (user 2026-12-07)
  const items: [React.ReactNode, string][] = [
    [
      <Line key={"t"} cls={"stroke-[#3fb37f]"} dash={"6 6"} />,
      "traffic in the window – thicker = more bytes, faster = more connections",
    ],
    [
      <span
        key={"a"}
        className={
          "inline-flex w-[26px] shrink-0 justify-center text-[13px] leading-none text-nb-gray-300"
        }
      >
        ›
      </span>,
      "direction: from the side that started the connection",
    ],
    [
      <Line key={"r"} cls={"stroke-[#e5484d]"} dash={"6 6"} />,
      "blocked packets",
    ],
  ];
  if (trunks)
    items.push([
      <Line key={"k"} cls={"stroke-[#3fb37f]"} dash={"10 6"} w={5} />,
      "site trunk: all traffic between two sites – hover for the connections, click to expand",
    ]);
  if (quiet)
    items.push([
      <Line key={"q"} cls={"stroke-[#7b7f88]"} dash={"6 6"} />,
      "traffic from the dimmed group",
    ]);
  if (pick === "svc") {
    items.push([
      <Line key={"s"} cls={"stroke-[#f68330]"} dash={"8 5"} w={2.6} />,
      "service path – moving when traffic was seen",
    ]);
    items.push([
      <Line key={"e"} cls={"stroke-[#c9a0ff]"} dash={"8 5"} w={2.6} />,
      "entry: who reaches the proxy",
    ]);
    items.push([
      <Line key={"u"} cls={"stroke-[#8b8f98]"} dash={"2 7"} w={2.6} />,
      "outside the tunnel – never in traffic data",
    ]);
  }
  if (pick === "pol") {
    items.push([<Ring key={"src"} color={"#5aa9e6"} />, "policy sources"]);
    items.push([<Ring key={"dst"} color={"#f68330"} />, "policy destinations"]);
    items.push([
      <Line key={"p"} cls={"stroke-[#5aa9e6]"} dash={"8 5"} w={2.6} />,
      "allowed path – moving when matching traffic was seen",
    ]);
  }
  if (pick === "grp") {
    items.push([<Ring key={"m"} color={"#3fb37f"} />, "group members"]);
    items.push([
      <Ring key={"o"} color={"#f68330"} />,
      "runs a service the group can open (marked in the card)",
    ]);
  }
  items.push([
    <span
      key={"b"}
      className={
        "shrink-0 rounded-full border border-netbird-400/50 bg-netbird-400/15 px-1.5 text-[9.5px] font-bold text-netbird-300"
      }
    >
      3
    </span>,
    "reverse-proxy services on / served by this node",
  ]);
  items.push([
    <span key={"d"} className={"inline-flex w-4 shrink-0 justify-center"}>
      <span className={"h-2 w-2 rounded-full bg-green-500"} />
    </span>,
    "peer online",
  ]);
  return (
    <div
      className={
        "absolute left-[60px] z-10 max-w-[360px] rounded-md border border-nb-gray-800 bg-nb-gray-920 text-[11.5px] text-nb-gray-300"
      }
      style={{ bottom }}
    >
      <button
        type={"button"}
        onClick={() => setOpen((v) => !v)}
        className={
          "flex w-full items-center gap-2 px-3 py-1.5 text-left text-nb-gray-400"
        }
        aria-expanded={open}
        data-testid={"topo-legend-toggle"}
      >
        <span className={"text-[10.5px] font-medium uppercase tracking-wider"}>
          Legend
        </span>
        {open ? (
          <ChevronDownIcon size={13} className={"ml-auto"} />
        ) : (
          <ChevronUpIcon size={13} className={"ml-auto"} />
        )}
      </button>
      <div
        className={cn("grid gap-1.5 px-3 pb-2.5", !open && "hidden")}
        data-testid={"topo-legend"}
      >
        {items.map(([sw, label], i) => (
          <div key={i} className={"flex items-center gap-2"}>
            {sw}
            <span>{label}</span>
          </div>
        ))}
      </div>
    </div>
  );
}
