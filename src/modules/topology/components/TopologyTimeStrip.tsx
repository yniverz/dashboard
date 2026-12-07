// [custom] Detailed time scrubber for the Topology page: bytes per minute and
// site over the whole replay span, drawn like a tape that slides under a
// window band fixed in the centre.
import { cn } from "@utils/helpers";
import { curveMonotoneX, line as d3line } from "d3";
import { ChevronsDownUpIcon } from "lucide-react";
import * as React from "react";
import { TopoModel } from "../model/placement";
import {
  byteGridlines,
  logShare,
  rulerTicks,
  siteSeries,
  SiteSeriesKey,
  tickStep,
} from "../model/timeline";
import { formatBytes, Segment } from "../model/traffic";

/** Outer height of the strip in px (the page keeps its other controls above it). */
export const STRIP_HEIGHT = 128;
const PLOT_H = 62;
const PLOT_TOP = 10;
const AXIS_H = 24;
/** Width of the faded tape ends: 72 px on small screens, growing with the tape (12 %) up to 220 px. */
const FADE_MIN = 72;
const FADE_SHARE = 0.12;
const FADE_MAX = 220;
const fadeWidth = (w: number) => Math.min(FADE_MAX, Math.max(FADE_MIN, w * FADE_SHARE));
const SNAP = "transform 180ms cubic-bezier(0.2, 0.8, 0.2, 1)";

type Props = {
  model: TopoModel;
  segs: Segment[];
  oldest: number;
  newest: number;
  /** Last minute of the shown window. */
  end: number;
  windowMinutes: number;
  live: boolean;
  /** Move the window; the parent switches to live at the newest minute. */
  onChange: (end: number) => void;
  onClose: () => void;
};

const tf = (ms: number) =>
  new Date(ms).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" });

const colorOf = (k: SiteSeriesKey) =>
  k.slot >= 0 ? `var(--topo-site-${k.slot})` : "var(--topo-site-none)";

const Swatch = ({ k }: { k: SiteSeriesKey }) => (
  <span
    className={"inline-block h-[3px] w-3 shrink-0 rounded-full"}
    style={{ background: colorOf(k) }}
    aria-hidden
  />
);

const clamp = (v: number, lo: number, hi: number) =>
  Math.min(Math.max(v, lo), hi);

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
  const uid = React.useId().replace(/[^a-zA-Z0-9]/g, "");
  const boxRef = React.useRef<HTMLDivElement>(null);
  const tapeRef = React.useRef<SVGGElement>(null);
  const [width, setWidth] = React.useState(0);
  const [hover, setHover] = React.useState<{ m: number; x: number } | null>(
    null,
  );
  const [dragging, setDragging] = React.useState(false);
  /** Window end while a gesture runs (the page catches up in a transition). */
  const [gestureEnd, setGestureEnd] = React.useState<number | null>(null);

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
  /** Centre position of the band, in (continuous) minutes, for a window end. */
  const centreOf = React.useCallback((e: number) => e + 1 - W / 2, [W]);
  const xc = (u: number) => (u - oldest) * ppm; // tape coordinates
  const max = Math.max(0, ...series.values.flat());
  const y = (v: number) => PLOT_H - logShare(v, max) * (PLOT_H - PLOT_TOP);

  /* ---------- lines ---------- */
  const lines = React.useMemo(() => {
    const path = d3line<[number, number]>().curve(curveMonotoneX);
    return series.keys
      .map((k, ki) => {
        const pts = series.values[ki].map(
          (v, i) => [xc(oldest + i + 0.5), y(v)] as [number, number],
        );
        const d = path(pts) ?? "";
        const first = pts[0]?.[0] ?? 0;
        const last = pts[pts.length - 1]?.[0] ?? 0;
        return { k, d, fill: `${d}L${last},${PLOT_H}L${first},${PLOT_H}Z` };
      })
      .reverse(); // first site drawn last = on top
    // xc/y only depend on ppm, oldest and max
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [series, ppm, oldest, max]);

  const step = tickStep(ppm);
  const ticks = rulerTicks(oldest, newest + 1, ppm, step);

  /* ---------- the tape follows input 1:1; React only snaps it ---------- */
  const geo = React.useRef({ ppm, oldest, newest, cx, end, onChange, W });
  const view = React.useRef<number | null>(null); // band centre during a gesture
  const lastEmit = React.useRef(end);
  const placed = React.useRef({ ppm: 0, cx: 0, oldest: 0 });
  const wheelEnd = React.useRef<ReturnType<typeof setTimeout>>(undefined);

  const place = React.useCallback((u: number, animate: boolean) => {
    const g = tapeRef.current;
    if (!g) return;
    const s = geo.current;
    g.style.transition = animate ? SNAP : "none";
    g.style.transform = `translateX(${s.cx - (u - s.oldest) * s.ppm}px)`;
  }, []);

  React.useLayoutEffect(() => {
    geo.current = { ppm, oldest, newest, cx, end, onChange, W };
    if (view.current !== null) return; // a gesture owns the tape
    const p = placed.current;
    // only a change of the window animates; size changes jump
    const animate = p.ppm === ppm && p.cx === cx && p.oldest === oldest;
    placed.current = { ppm, cx, oldest };
    place(centreOf(end), animate);
  }, [ppm, cx, oldest, newest, end, onChange, W, place, centreOf, width]);

  const gestureTo = React.useCallback(
    (u: number) => {
      const s = geo.current;
      const c = clamp(u, centreOf(s.oldest), centreOf(s.newest));
      view.current = c;
      place(c, false);
      const e = clamp(Math.round(c - 1 + s.W / 2), s.oldest, s.newest);
      if (e !== lastEmit.current) {
        lastEmit.current = e;
        setGestureEnd(e);
        // the map re-renders at low priority, so the tape never waits for it;
        // going live (re)opens the stream, so that waits for the release
        if (e < s.newest) React.startTransition(() => s.onChange(e));
      }
    },
    [place, centreOf],
  );
  const gestureStart = React.useCallback(() => {
    if (view.current === null) {
      view.current = centreOf(geo.current.end);
      lastEmit.current = geo.current.end;
    }
    return view.current;
  }, [centreOf]);
  const gestureDone = React.useCallback(() => {
    if (view.current === null) return;
    view.current = null;
    setGestureEnd(null);
    place(centreOf(lastEmit.current), true);
    const s = geo.current;
    if (lastEmit.current >= s.newest) s.onChange(s.newest);
  }, [place, centreOf]);

  React.useEffect(() => {
    const el = boxRef.current;
    if (!el) return;
    const onWheel = (e: WheelEvent) => {
      e.preventDefault();
      const s = geo.current;
      const sideways = Math.abs(e.deltaX) > Math.abs(e.deltaY);
      const d = sideways ? e.deltaX : e.deltaY;
      // wheel notches: one minute each; trackpads (pixel deltas): 1:1 with the fingers
      const notch = e.deltaMode !== 0 || (!sideways && Math.abs(d) >= 50);
      const minutes = notch ? Math.sign(d) : d / s.ppm;
      gestureTo(gestureStart() + minutes);
      clearTimeout(wheelEnd.current);
      wheelEnd.current = setTimeout(gestureDone, 140);
    };
    el.addEventListener("wheel", onWheel, { passive: false });
    return () => {
      el.removeEventListener("wheel", onWheel);
      clearTimeout(wheelEnd.current);
    };
  }, [gestureTo, gestureStart, gestureDone]);

  const jump = (e: number) => onChange(clamp(e, oldest, newest));
  const onKey = (e: React.KeyboardEvent) => {
    const d: Record<string, number> = {
      ArrowLeft: -1,
      ArrowRight: 1,
      PageUp: -10,
      PageDown: 10,
    };
    if (e.key in d) jump(end + d[e.key] * (e.shiftKey ? 5 : 1));
    else if (e.key === "Home") jump(oldest);
    else if (e.key === "End") jump(newest);
    else return;
    e.preventDefault();
  };

  const drag = React.useRef<{ x: number; u: number; moved: boolean } | null>(
    null,
  );
  const minuteAt = (clientX: number) => {
    const r = boxRef.current!.getBoundingClientRect();
    const x = clientX - r.left;
    return { u: centreOf(end) + (x - cx) / ppm, x };
  };

  /* ---------- labels ---------- */
  const shown = gestureEnd ?? end;
  const inWin = (i: number) => {
    const m = oldest + i;
    return m > shown - W && m <= shown;
  };
  const winBytes = series.values.map((row) =>
    row.reduce((t, v, i) => (inWin(i) ? t + v : t), 0),
  );
  const hm =
    hover && !dragging && hover.m >= oldest && hover.m <= newest
      ? hover.m
      : null;
  const hi = hm === null ? -1 : hm - oldest;
  const range = `${tf((shown - W + 1) * 60000)}–${tf((shown + 1) * 60000)}`;
  const atLive = gestureEnd === null ? live : gestureEnd >= newest;
  const grid = byteGridlines(max);
  const fadeStop = width ? Math.min(0.45, fadeWidth(width) / width) : 0;
  const bandL = cx - (W * ppm) / 2;
  const bandR = cx + (W * ppm) / 2;

  return (
    <div
      className={
        "absolute bottom-4 left-4 right-4 z-10 flex flex-col rounded-xl border border-nb-gray-800 bg-nb-gray-940 shadow-xl"
      }
      style={{ height: STRIP_HEIGHT }}
      data-testid={"topo-strip"}
    >
      {/* header: title, legend, window, back to the slider */}
      <div
        className={
          "flex h-9 shrink-0 items-center gap-4 border-b border-nb-gray-900 pl-4 pr-2 text-xs"
        }
      >
        <span
          className={"hidden shrink-0 font-medium text-nb-gray-100 sm:inline"}
        >
          Traffic per site
        </span>
        <div
          className={
            "topo-noscrollbar flex min-w-0 flex-1 items-center gap-4 overflow-x-auto"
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
              <span className={"text-nb-gray-300"}>{k.name}</span>
              <span className={"font-mono text-[11px] text-nb-gray-400"}>
                {formatBytes(winBytes[i])}
              </span>
            </span>
          ))}
          {!series.keys.length && (
            <span className={"text-nb-gray-400"}>
              No traffic in the last hour
            </span>
          )}
        </div>
        <span
          className={
            "flex h-6 shrink-0 items-center gap-2 rounded-md border border-nb-gray-800 bg-nb-gray-920 px-2"
          }
          title={atLive ? "live" : "replay"}
        >
          <span
            className={cn(
              "h-1.5 w-1.5 rounded-full",
              atLive ? "bg-green-500" : "bg-nb-gray-500",
            )}
            aria-hidden
          />
          <b
            className={"font-mono text-[11px] font-medium text-nb-gray-100"}
            data-testid={"topo-strip-window"}
          >
            {range}
          </b>
        </span>
        <button
          type={"button"}
          onClick={onClose}
          title={"Back to the compact slider"}
          aria-label={"Back to the compact slider"}
          className={
            "flex h-7 w-7 shrink-0 items-center justify-center rounded-md text-nb-gray-400 transition-colors hover:bg-nb-gray-900 hover:text-nb-gray-100"
          }
          data-testid={"topo-strip-close"}
        >
          <ChevronsDownUpIcon size={14} />
        </button>
      </div>

      {/* tape */}
      <div
        ref={boxRef}
        className={cn(
          "relative min-h-0 flex-1 touch-none select-none overflow-hidden rounded-b-xl outline-none focus-visible:ring-1 focus-visible:ring-inset focus-visible:ring-nb-gray-600",
          dragging ? "cursor-grabbing" : "cursor-grab",
        )}
        tabIndex={0}
        role={"slider"}
        aria-label={"Replay position – drag, scroll or use the arrow keys"}
        aria-valuemin={oldest}
        aria-valuemax={newest}
        aria-valuenow={shown}
        aria-valuetext={`${range}${atLive ? ", live" : ""}`}
        onKeyDown={onKey}
        onPointerDown={(e) => {
          e.currentTarget.setPointerCapture(e.pointerId);
          drag.current = { x: e.clientX, u: gestureStart(), moved: false };
          setDragging(true);
        }}
        onPointerMove={(e) => {
          const g = drag.current;
          if (g) {
            if (Math.abs(e.clientX - g.x) > 3) g.moved = true;
            if (g.moved) gestureTo(g.u - (e.clientX - g.x) / ppm);
            return;
          }
          if (e.pointerType === "mouse" && view.current === null) {
            const { u, x } = minuteAt(e.clientX);
            setHover({ m: Math.floor(u), x });
          }
        }}
        onPointerUp={(e) => {
          const g = drag.current;
          drag.current = null;
          setDragging(false);
          if (g && !g.moved) {
            // a click moves the band to the nearest minute boundary there
            view.current = null;
            setGestureEnd(null);
            jump(Math.round(minuteAt(e.clientX).u - 1 + W / 2));
          } else gestureDone();
        }}
        onPointerCancel={() => {
          drag.current = null;
          setDragging(false);
          gestureDone();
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
            <defs>
              <linearGradient
                id={`${uid}-fade`}
                gradientUnits={"userSpaceOnUse"}
                x1={0}
                x2={width}
                y1={0}
                y2={0}
              >
                <stop offset={0} stopColor={"#fff"} stopOpacity={0} />
                <stop offset={fadeStop} stopColor={"#fff"} stopOpacity={1} />
                <stop
                  offset={1 - fadeStop}
                  stopColor={"#fff"}
                  stopOpacity={1}
                />
                <stop offset={1} stopColor={"#fff"} stopOpacity={0} />
              </linearGradient>
              <mask
                id={`${uid}-mask`}
                maskUnits={"userSpaceOnUse"}
                x={0}
                y={0}
                width={width}
                height={PLOT_H + AXIS_H}
              >
                <rect
                  width={width}
                  height={PLOT_H + AXIS_H}
                  fill={`url(#${uid}-fade)`}
                />
              </mask>
              {series.keys.map((k) => (
                <linearGradient
                  key={k.id || "o"}
                  id={`${uid}-f-${k.id || "o"}`}
                  x1={0}
                  x2={0}
                  y1={0}
                  y2={1}
                >
                  <stop
                    offset={0}
                    style={{ stopColor: colorOf(k), stopOpacity: 0.14 }}
                  />
                  <stop
                    offset={1}
                    style={{ stopColor: colorOf(k), stopOpacity: 0 }}
                  />
                </linearGradient>
              ))}
            </defs>
            <g mask={`url(#${uid}-mask)`}>
              {/* log-scale reference lines */}
              {grid.map((v) => (
                <line
                  key={v}
                  x1={0}
                  x2={width}
                  y1={y(v) + 0.5}
                  y2={y(v) + 0.5}
                  className={"stroke-nb-gray-900"}
                  strokeDasharray={"2 4"}
                />
              ))}
              {/* the tape: moved by place(), never by React */}
              <g ref={tapeRef}>
                {lines.map(({ k, fill }) => (
                  <path
                    key={`f-${k.id || "o"}`}
                    d={fill}
                    fill={`url(#${uid}-f-${k.id || "o"})`}
                  />
                ))}
                {lines.map(({ k, d }) => (
                  <path
                    key={`l-${k.id || "o"}`}
                    d={d}
                    fill={"none"}
                    stroke={colorOf(k)}
                    strokeWidth={1.5}
                    strokeLinejoin={"round"}
                    strokeLinecap={"round"}
                  />
                ))}
                {/* ruler */}
                <line
                  x1={xc(oldest)}
                  x2={xc(newest + 1)}
                  y1={PLOT_H + 0.5}
                  y2={PLOT_H + 0.5}
                  className={"stroke-nb-gray-800"}
                />
                {ticks.map(({ m, size }) => (
                  <line
                    key={m}
                    x1={xc(m) + 0.5}
                    x2={xc(m) + 0.5}
                    y1={PLOT_H + 1}
                    y2={
                      PLOT_H + (size === "major" ? 8 : size === "mid" ? 6 : 4)
                    }
                    className={
                      size === "minor"
                        ? "stroke-nb-gray-800"
                        : size === "mid"
                        ? "stroke-nb-gray-700"
                        : "stroke-nb-gray-500"
                    }
                  />
                ))}
                {ticks
                  .filter((t) => t.size === "major")
                  .map(({ m }) => (
                    <text
                      key={`t-${m}`}
                      x={xc(m)}
                      y={PLOT_H + 19}
                      textAnchor={"middle"}
                      className={"fill-nb-gray-400 font-mono text-[10px]"}
                    >
                      {tf(m * 60000)}
                    </text>
                  ))}
                {/* now */}
                <line
                  x1={xc(newest + 1) + 0.5}
                  x2={xc(newest + 1) + 0.5}
                  y1={PLOT_TOP - 4}
                  y2={PLOT_H}
                  className={"stroke-nb-gray-700"}
                />
                <circle
                  cx={xc(newest + 1) + 0.5}
                  cy={PLOT_TOP - 4}
                  r={2.5}
                  className={"fill-green-500"}
                />
                <text
                  x={xc(newest + 1) + 7}
                  y={PLOT_TOP}
                  className={"fill-nb-gray-400 text-[10px]"}
                >
                  now
                </text>
                {hm !== null && (
                  <g>
                    <line
                      x1={xc(hm + 0.5)}
                      x2={xc(hm + 0.5)}
                      y1={PLOT_TOP - 4}
                      y2={PLOT_H}
                      className={"stroke-nb-gray-600"}
                    />
                    {series.keys.map((k, ki) => (
                      <circle
                        key={k.id || "o"}
                        cx={xc(hm + 0.5)}
                        cy={y(series.values[ki][hi])}
                        r={3}
                        fill={colorOf(k)}
                        stroke={"rgb(var(--nb-gray-940))"}
                        strokeWidth={1.5}
                      />
                    ))}
                  </g>
                )}
              </g>
            </g>
            {/* the window: fixed in the centre, like a playhead */}
            <g data-testid={"topo-strip-band"} pointerEvents={"none"}>
              <rect
                x={bandL}
                y={0}
                width={W * ppm}
                height={PLOT_H}
                className={"fill-netbird-400/10"}
              />
              <line
                x1={bandL}
                x2={bandL}
                y1={0}
                y2={PLOT_H + 8}
                className={"stroke-netbird-400/50"}
              />
              <line
                x1={bandR}
                x2={bandR}
                y1={0}
                y2={PLOT_H + 8}
                className={"stroke-netbird-400/50"}
              />
              <path
                d={`M${cx - 4.5},0 L${cx + 4.5},0 L${cx},5.5 Z`}
                className={"fill-netbird-400"}
              />
            </g>
          </svg>
        )}
        {/* scale labels (fixed) */}
        {width > 0 &&
          grid.map((v) => (
            <span
              key={v}
              className={
                "pointer-events-none absolute left-3 -translate-y-full pb-px font-mono text-[9.5px] leading-none text-nb-gray-500"
              }
              style={{ top: y(v) }}
            >
              {formatBytes(v).replace(".0 ", " ")}
            </span>
          ))}
      </div>
      {hm !== null && hover && (
        <div
          className={
            "pointer-events-none absolute bottom-full z-20 mb-2 min-w-[180px] rounded-md border border-nb-gray-800 bg-nb-gray-940 px-3 py-2 text-xs text-nb-gray-300 shadow-xl"
          }
          style={{ left: clamp(hover.x - 90, 4, Math.max(4, width - 200)) }}
          data-testid={"topo-strip-tip"}
        >
          <div className={"mb-1 font-mono text-[11px] text-nb-gray-100"}>
            {tf(hm * 60000)}–{tf((hm + 1) * 60000)}
          </div>
          {series.keys.map((k, ki) =>
            series.values[ki][hi] ? (
              <div key={k.id || "o"} className={"flex items-center gap-2"}>
                <Swatch k={k} />
                <span className={"flex-1"}>{k.name}</span>
                <span className={"font-mono text-[11px] text-nb-gray-100"}>
                  {formatBytes(series.values[ki][hi])}
                </span>
              </div>
            ) : null,
          )}
          {!series.totals[hi] && (
            <div className={"text-nb-gray-400"}>no traffic</div>
          )}
        </div>
      )}
    </div>
  );
}
