// [custom] Detailed time scrubber for the Topology page: bytes per minute and
// site over the whole replay span; the shown window is a band fixed in the
// centre and the chart is dragged underneath it.
import { cn } from "@utils/helpers";
import { ChevronsDownUpIcon } from "lucide-react";
import * as React from "react";
import { TopoModel } from "../model/placement";
import { siteSeries, SiteSeriesKey, tickStep } from "../model/timeline";
import { formatBytes, Segment } from "../model/traffic";

/** Outer height of the strip in px (the page keeps its other controls above it). */
export const STRIP_HEIGHT = 124;
const PLOT_H = 64;
const AXIS_H = 16;

type Props = {
  model: TopoModel;
  segs: Segment[];
  oldest: number;
  newest: number;
  /** Last minute of the shown window. */
  end: number;
  windowMinutes: number;
  live: boolean;
  /** Move the window; the parent clamps and switches to live at the newest minute. */
  onChange: (end: number) => void;
  onClose: () => void;
};

const tf = (ms: number) =>
  new Date(ms).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" });

const colorOf = (k: SiteSeriesKey) =>
  k.slot >= 0 ? `var(--topo-site-${k.slot})` : "var(--topo-site-none)";

const Swatch = ({ k }: { k: SiteSeriesKey }) => (
  <span
    className={"inline-block h-2.5 w-2.5 shrink-0 rounded-[3px]"}
    style={{ background: colorOf(k) }}
    aria-hidden
  />
);

export function TopologyTimeStrip({
  model,
  segs,
  oldest,
  newest,
  end,
  windowMinutes: W,
  live,
  onChange,
  onClose,
}: Props) {
  const boxRef = React.useRef<HTMLDivElement>(null);
  const [width, setWidth] = React.useState(0);
  const [hover, setHover] = React.useState<{ m: number; x: number } | null>(
    null,
  );
  const [dragging, setDragging] = React.useState(false);

  React.useEffect(() => {
    const el = boxRef.current;
    if (!el) return;
    const ro = new ResizeObserver(() => setWidth(el.clientWidth));
    ro.observe(el);
    setWidth(el.clientWidth);
    return () => ro.disconnect();
  }, []);

  const series = React.useMemo(
    () => siteSeries(model, segs, oldest, newest),
    [model, segs, oldest, newest],
  );
  const span = newest - oldest;
  // at either end of the span the whole hour fits on one side of the band
  const ppm = Math.max(8, width / (2 * (span + W)));
  const cx = width / 2;
  /** Minute position (continuous) under the centre of the band. */
  const uc = end + 1 - W / 2;
  const xc = (u: number) => (u - oldest) * ppm; // content coordinates
  const tx = cx - xc(uc);
  const max = series.max || 1;
  const y = (v: number) => PLOT_H - (v / max) * (PLOT_H - 6);

  /* ---------- areas ---------- */
  const areas = React.useMemo(() => {
    const len = series.totals.length;
    const lower = new Array(len).fill(0);
    return series.keys.map((k, ki) => {
      const top = series.values[ki].map((v, i) => lower[i] + v);
      const pts = (arr: number[]) =>
        arr.map((v, i) => `${xc(oldest + i + 0.5)},${y(v)}`);
      const d = `M${pts(top).join("L")}L${pts(lower).reverse().join("L")}Z`;
      top.forEach((v, i) => (lower[i] = v));
      return { k, d };
    });
    // xc/y only depend on ppm, oldest and max
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [series, ppm, oldest, max]);

  const step = tickStep(ppm);
  const ticks: number[] = [];
  for (let m = Math.ceil(oldest / step) * step; m <= newest + 1; m += step)
    ticks.push(m);

  /* ---------- window totals for the legend ---------- */
  const inWin = (i: number) => {
    const m = oldest + i;
    return m > end - W && m <= end;
  };
  const winBytes = series.values.map((row) =>
    row.reduce((t, v, i) => (inWin(i) ? t + v : t), 0),
  );

  /* ---------- input ---------- */
  const st = React.useRef({ end, oldest, newest, ppm, onChange });
  React.useLayoutEffect(() => {
    st.current = { end, oldest, newest, ppm, onChange };
  });
  const move = React.useCallback((v: number) => {
    const s = st.current;
    const c = Math.min(Math.max(Math.round(v), s.oldest), s.newest);
    if (c !== s.end || c === s.newest) s.onChange(c);
  }, []);

  const drag = React.useRef<{ x: number; end: number; moved: boolean } | null>(
    null,
  );
  const minuteAt = (clientX: number) => {
    const r = boxRef.current!.getBoundingClientRect();
    const x = clientX - r.left;
    return { u: uc + (x - cx) / ppm, x };
  };

  React.useEffect(() => {
    const el = boxRef.current;
    if (!el) return;
    let acc = 0;
    const onWheel = (e: WheelEvent) => {
      e.preventDefault();
      const horizontal = Math.abs(e.deltaX) > Math.abs(e.deltaY);
      const px =
        (horizontal ? e.deltaX : e.deltaY) * (e.deltaMode === 1 ? 20 : 1);
      // trackpad sideways: the chart follows the fingers; wheel: ~1 min per 40 px
      const per = horizontal ? st.current.ppm : 40;
      acc += px;
      const n = Math.trunc(acc / per);
      if (n) {
        acc -= n * per;
        move(st.current.end + n);
      }
    };
    el.addEventListener("wheel", onWheel, { passive: false });
    return () => el.removeEventListener("wheel", onWheel);
  }, [move]);

  const onKey = (e: React.KeyboardEvent) => {
    const s = st.current;
    const d: Record<string, number> = {
      ArrowLeft: -1,
      ArrowRight: 1,
      PageUp: -10,
      PageDown: 10,
    };
    if (e.key in d) move(s.end + d[e.key] * (e.shiftKey ? 5 : 1));
    else if (e.key === "Home") move(s.oldest);
    else if (e.key === "End") move(s.newest);
    else return;
    e.preventDefault();
  };

  const hm = hover && hover.m >= oldest && hover.m <= newest ? hover.m : null;
  const hi = hm === null ? -1 : hm - oldest;
  const range = `${tf((end - W + 1) * 60000)}–${tf((end + 1) * 60000)}`;

  return (
    <div
      className={
        "absolute bottom-4 left-4 right-4 z-10 flex flex-col rounded-lg border border-nb-gray-800 bg-nb-gray-940 text-nb-gray-400 shadow-xl"
      }
      style={{ height: STRIP_HEIGHT }}
      data-testid={"topo-strip"}
    >
      {/* header: title, legend chips, window range, back to the slider */}
      <div className={"flex h-8 shrink-0 items-center gap-3 px-3 text-xs"}>
        <span
          className={
            "hidden shrink-0 text-[10.5px] font-medium uppercase tracking-wider sm:inline"
          }
        >
          Traffic per site
        </span>
        <div
          className={
            "topo-noscrollbar flex min-w-0 flex-1 items-center gap-3 overflow-x-auto"
          }
          data-testid={"topo-strip-legend"}
        >
          {series.keys.map((k, i) => (
            <span
              key={k.id || "outside"}
              className={"flex shrink-0 items-center gap-1.5 whitespace-nowrap"}
              title={`${k.name}: bytes to destinations in this site, in the window`}
            >
              <Swatch k={k} />
              <span className={"text-nb-gray-200"}>{k.name}</span>
              <span className={"tabular-nums"}>{formatBytes(winBytes[i])}</span>
            </span>
          ))}
          {!series.keys.length && <span>No traffic in the last hour</span>}
        </div>
        <b
          className={"shrink-0 font-semibold tabular-nums text-nb-gray-100"}
          data-testid={"topo-strip-window"}
        >
          {range}
        </b>
        <span
          className={cn(
            "hidden shrink-0 sm:inline",
            live ? "text-green-500" : "text-nb-gray-500",
          )}
        >
          {live ? "live" : "replay"}
        </span>
        <button
          type={"button"}
          onClick={onClose}
          title={"Back to the compact slider"}
          aria-label={"Back to the compact slider"}
          className={"shrink-0 text-nb-gray-400 hover:text-nb-gray-100"}
          data-testid={"topo-strip-close"}
        >
          <ChevronsDownUpIcon size={15} />
        </button>
      </div>

      {/* chart */}
      <div
        ref={boxRef}
        className={cn(
          "relative min-h-0 flex-1 touch-none select-none outline-none focus-visible:ring-1 focus-visible:ring-netbird-400",
          dragging ? "cursor-grabbing" : "cursor-grab",
        )}
        tabIndex={0}
        role={"slider"}
        aria-label={"Replay position – drag, scroll or use the arrow keys"}
        aria-valuemin={oldest}
        aria-valuemax={newest}
        aria-valuenow={end}
        aria-valuetext={`${range}${live ? ", live" : ""}`}
        onKeyDown={onKey}
        onPointerDown={(e) => {
          e.currentTarget.setPointerCapture(e.pointerId);
          drag.current = { x: e.clientX, end, moved: false };
          setDragging(true);
        }}
        onPointerMove={(e) => {
          const g = drag.current;
          if (g) {
            if (Math.abs(e.clientX - g.x) > 3) g.moved = true;
            if (g.moved) move(g.end - (e.clientX - g.x) / ppm);
            setHover(null);
            return;
          }
          if (e.pointerType === "mouse") {
            const { u, x } = minuteAt(e.clientX);
            setHover({ m: Math.floor(u), x });
          }
        }}
        onPointerUp={(e) => {
          const g = drag.current;
          drag.current = null;
          setDragging(false);
          // a click centres the band on the nearest minute boundary
          if (g && !g.moved) move(minuteAt(e.clientX).u - 1 + W / 2);
        }}
        onPointerCancel={() => {
          drag.current = null;
          setDragging(false);
        }}
        onPointerLeave={() => setHover(null)}
        data-testid={"topo-strip-chart"}
      >
        {width > 0 && (
          <svg
            width={width}
            height={PLOT_H + AXIS_H}
            className={"absolute left-0 top-0"}
            aria-hidden
          >
            <g
              style={{
                transform: `translateX(${tx}px)`,
                transition: dragging ? "none" : "transform 120ms ease-out",
              }}
            >
              {/* grid + ticks */}
              {ticks.map((m) => (
                <g key={m}>
                  <line
                    x1={xc(m)}
                    x2={xc(m)}
                    y1={0}
                    y2={PLOT_H}
                    className={"stroke-nb-gray-850"}
                    strokeWidth={1}
                  />
                  {/* no label cut off at the edges */}
                  {tx + xc(m) > 16 && tx + xc(m) < width - 16 && (
                    <text
                      x={xc(m)}
                      y={PLOT_H + 12}
                      textAnchor={"middle"}
                      className={"fill-nb-gray-500 text-[10px] tabular-nums"}
                    >
                      {tf(m * 60000)}
                    </text>
                  )}
                </g>
              ))}
              <line
                x1={xc(oldest)}
                x2={xc(newest + 1)}
                y1={PLOT_H}
                y2={PLOT_H}
                className={"stroke-nb-gray-800"}
              />
              {areas.map(({ k, d }) => (
                <path
                  key={k.id || "outside"}
                  d={d}
                  fill={colorOf(k)}
                  fillOpacity={0.85}
                  stroke={"rgb(var(--nb-gray-940))"}
                  strokeWidth={1}
                  strokeLinejoin={"round"}
                />
              ))}
              {/* now */}
              <line
                x1={xc(newest + 1)}
                x2={xc(newest + 1)}
                y1={0}
                y2={PLOT_H}
                className={"stroke-green-500"}
                strokeDasharray={"3 3"}
              />
              <text
                x={xc(newest + 1) + 4}
                y={10}
                className={"fill-green-500 text-[10px]"}
              >
                now
              </text>
              {hm !== null && (
                <line
                  x1={xc(hm + 0.5)}
                  x2={xc(hm + 0.5)}
                  y1={0}
                  y2={PLOT_H}
                  className={"stroke-nb-gray-300"}
                  strokeWidth={1}
                />
              )}
            </g>
            {/* the window: fixed in the centre */}
            <rect
              x={cx - (W * ppm) / 2}
              y={0}
              width={W * ppm}
              height={PLOT_H}
              className={"fill-netbird-400/15 stroke-netbird-400"}
              strokeWidth={1}
              rx={2}
              data-testid={"topo-strip-band"}
            />
            <text
              x={6}
              y={10}
              className={"fill-nb-gray-500 text-[10px] tabular-nums"}
            >
              {series.max ? `${formatBytes(series.max)}/min` : ""}
            </text>
          </svg>
        )}
        {hm !== null && hover && (
          <div
            className={
              "pointer-events-none absolute bottom-full z-20 mb-[40px] min-w-[160px] rounded-md border border-nb-gray-800 bg-nb-gray-950/95 px-2 py-1.5 text-[11px] text-nb-gray-300 shadow-lg"
            }
            style={{
              left: Math.min(Math.max(hover.x - 80, 4), Math.max(4, width - 200)),
            }}
            data-testid={"topo-strip-tip"}
          >
            <b className={"text-nb-gray-100"}>
              {tf(hm * 60000)}–{tf((hm + 1) * 60000)}
            </b>
            {series.keys.map((k, ki) =>
              series.values[ki][hi] ? (
                <div key={k.id || "o"} className={"flex items-center gap-1.5"}>
                  <Swatch k={k} />
                  <span className={"flex-1"}>{k.name}</span>
                  <span className={"tabular-nums text-nb-gray-100"}>
                    {formatBytes(series.values[ki][hi])}
                  </span>
                </div>
              ) : null,
            )}
            {!series.totals[hi] && <div>no traffic</div>}
          </div>
        )}
      </div>
    </div>
  );
}
