// [custom] Time scrubber of the Topology page: bytes per site over time, drawn like a tape
// that slides under a window band fixed in the centre. The tape goes back as far as the
// server has data (timeline endpoint, loaded in chunks while scrolling) and zooms from
// minutes to weeks; the band's edges can be dragged to set the window.
import { SelectDropdown } from "@components/select/SelectDropdown";
import { cn } from "@utils/helpers";
import { curveMonotoneX, line as d3line } from "d3";
import { MinusIcon, PlusIcon } from "lucide-react";
import * as React from "react";
import { useLocalStorage } from "@/hooks/useLocalStorage";
import { TopoModel } from "../model/placement";
import {
  bucketSeries,
  bucketStep,
  byteGridlines,
  byteShare,
  rulerTicks,
  SiteSeriesKey,
  tickLabel,
  tickStep,
  tzOffsetMinutes,
  visibleMax,
  wheelAxis,
  zoomedCentre,
} from "../model/timeline";
import { formatBytes, Segment } from "../model/traffic";
import { CHUNK_BUCKETS, useTimeline } from "../useTopologyData";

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
/** A wheel gesture ends after this pause (ms); zooming waits longer, so a short rest doesn't snap the tape. */
const REST_PAN = 140;
const REST_ZOOM = 350;
const SNAP = "transform 180ms cubic-bezier(0.2, 0.8, 0.2, 1)";
/** Zoom range in px per minute: about 2 weeks … 6 minutes across 1600 px. */
const PPM_MIN = 0.07;
const PPM_MAX = 260;
const PPM_DEFAULT = 8;
const ZOOM_KEY = "netbird-topology-strip-zoom";
/** Handles at the band edges: half width of their hit zone. */
const GRIP = 7;
/** Window lengths offered in the menu (minutes). */
const SPANS = [1, 2, 5, 15, 30, 60, 180, 360, 720, 1440, 4320, 10080];

type Props = {
  model: TopoModel;
  /** Raw segments of the last hour (they show the newest minutes live). */
  segs: Segment[];
  /** First minute the raw segments cover. */
  rawFrom: number;
  /** Newest complete minute (= live): all clients have reported it. */
  newest: number;
  /** The clock, in (fractional) minutes: the stretch after `newest` is still being reported. */
  nowAt: number;
  /** Last minute of the shown window (inclusive) and its length in minutes. */
  end: number;
  span: number;
  live: boolean;
  /** Move the window; the parent switches to live at the newest minute. */
  onChange: (end: number) => void;
  /** New window length (and end, when the left/right edge was dragged). */
  onSpanChange: (span: number, end: number) => void;
  /** The map is loading the window's traffic. */
  busy?: boolean;
  /** Traffic events may be read (else only the raw hour, if any). */
  enabled: boolean;
};

const clamp = (v: number, lo: number, hi: number) => Math.min(Math.max(v, lo), hi);

const colorOf = (k: SiteSeriesKey) =>
  k.slot >= 0 ? `var(--topo-site-${k.slot})` : "var(--topo-site-none)";

const Swatch = ({ k }: { k: SiteSeriesKey }) => (
  <span
    className={"inline-block h-[3px] w-3 shrink-0 rounded-full"}
    style={{ background: colorOf(k) }}
    aria-hidden
  />
);

export const spanLabel = (m: number) =>
  m % 1440 === 0 ? `${m / 1440} d` : m % 60 === 0 ? `${m / 60} h` : m >= 60 ? `${Math.floor(m / 60)} h ${m % 60} min` : `${m} min`;

/** Time of a minute boundary, with the date when it isn't today. */
function stamp(m: number, withDate: boolean) {
  const d = new Date(m * 60000);
  const t = d.toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" });
  return withDate ? `${d.toLocaleDateString([], { day: "numeric", month: "short" })} ${t}` : t;
}

export function TopologyTimeStrip({
  model,
  segs,
  rawFrom,
  newest,
  nowAt,
  end,
  span: W,
  live,
  onChange,
  onSpanChange,
  busy,
  enabled,
}: Props) {
  const uid = React.useId().replace(/[^a-zA-Z0-9]/g, "");
  const boxRef = React.useRef<HTMLDivElement>(null);
  const tapeRef = React.useRef<SVGGElement>(null);
  const [width, setWidth] = React.useState(0);
  const [ppmStored, setPpm] = useLocalStorage<number>(ZOOM_KEY, PPM_DEFAULT);
  /** Zoom while a wheel gesture runs; stored when it ends. */
  const [gesturePpm, setGesturePpm] = React.useState<number | null>(null);
  const ppm = clamp(gesturePpm ?? (Number(ppmStored) || PPM_DEFAULT), PPM_MIN, PPM_MAX);
  const [hover, setHover] = React.useState<{ u: number; x: number } | null>(null);
  const [dragging, setDragging] = React.useState(false);
  /** Window end while a gesture runs (the page catches up in a transition). */
  const [gestureEnd, setGestureEnd] = React.useState<number | null>(null);
  /** Band while an edge is dragged: first and last minute, and the tape's centre meanwhile. */
  const [resize, setResize] = React.useState<[first: number, last: number, c0: number] | null>(null);

  React.useEffect(() => {
    const el = boxRef.current;
    if (!el) return;
    const ro = new ResizeObserver(() => setWidth(el.clientWidth));
    ro.observe(el);
    setWidth(el.clientWidth);
    return () => ro.disconnect();
  }, []);

  const cx = width / 2;
  const tz = tzOffsetMinutes(newest * 60000);
  /** Centre position of the band, in (continuous) minutes, for a window end. */
  const centreOf = React.useCallback((e: number) => e + 1 - W / 2, [W]);
  const shown = gestureEnd ?? end;

  /* ---------- data: chunks around what is visible ---------- */
  const wanted = bucketStep(ppm);
  const half = width ? width / (2 * ppm) : 60;
  const centre = centreOf(shown);
  // quantised so the curve is rebuilt only every few buckets of scrolling
  const q = wanted * 40;
  const drawFrom = Math.floor((centre - half * 1.6) / q) * q;
  const nowMin = Math.floor(nowAt);
  const drawTo = Math.min(Math.ceil((centre + half * 1.6) / q) * q, Math.ceil((nowMin + 1) / wanted) * wanted);
  const tl = useTimeline(enabled, wanted, drawFrom - wanted * CHUNK_BUCKETS * 0.25, drawTo, newest, live);
  /** Bucket size of the drawn curve (the previous one while a new zoom level loads). */
  const step = tl.step;
  /** Oldest minute that can be reached. */
  const lowest = Math.min(rawFrom, tl.unsupported || tl.oldest === null ? rawFrom : tl.oldest);

  const series = React.useMemo(() => {
    const rows = [];
    let from = drawFrom;
    let to = drawTo;
    if (step !== wanted && tl.chunks.size) {
      // another zoom level's buckets: on their own grid, and only where they are loaded
      const idx = Array.from(tl.chunks.keys());
      const size = step * CHUNK_BUCKETS;
      from = Math.max(Math.floor(drawFrom / step) * step, Math.min(...idx) * size);
      to = Math.max(from, Math.min(Math.ceil(drawTo / step) * step, (Math.max(...idx) + 1) * size));
    }
    for (const c of tl.chunks.values()) {
      const c0 = c.idx * step * CHUNK_BUCKETS;
      if (c0 + step * CHUNK_BUCKETS <= drawFrom || c0 >= drawTo) continue;
      rows.push(...c.rows);
    }
    return bucketSeries(model, rows, from, to, step, { segs, from: rawFrom });
  }, [tl.chunks, model, drawFrom, drawTo, step, wanted, segs, rawFrom]);

  const xc = (u: number) => (u - newest) * ppm; // tape coordinates, 0 = now
  // fitted to what is in view (quantised like the curve), not to a peak further along the tape
  const max = visibleMax(series, Math.floor((centre - half) / q) * q, Math.ceil((centre + half) / q) * q);
  const y = (v: number) => PLOT_H - byteShare(v, max) * (PLOT_H - PLOT_TOP);

  /* ---------- lines ---------- */
  // complete buckets end at the live edge (newest + 1); the ones after are still being reported
  const lines = React.useMemo(() => {
    const path = d3line<[number, number]>().curve(curveMonotoneX);
    const done = Math.floor((newest + 1 - series.from) / step); // buckets fully before the live edge
    const upto = Math.floor((nowMin - series.from) / step); // no buckets after now
    return series.keys
      .map((k, ki) => {
        const pts = series.values[ki]
          .slice(0, Math.max(0, upto + 1))
          .map((v, i) => [xc(series.from + (i + 0.5) * step), y(v)] as [number, number]);
        const solid = pts.slice(0, Math.max(0, done));
        const d = path(solid) ?? "";
        const first = solid[0]?.[0] ?? 0;
        const lastX = solid[solid.length - 1]?.[0] ?? 0;
        // the partial stretch joins the solid line at its last point
        const partial = pts.slice(Math.max(0, done - 1));
        return {
          k,
          d,
          fill: `${d}L${lastX},${PLOT_H}L${first},${PLOT_H}Z`,
          partial: partial.length > 1 ? path(partial) ?? "" : "",
        };
      })
      .reverse(); // first site drawn last = on top
    // xc/y only depend on ppm, newest and max
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [series, ppm, newest, nowMin, max, step]);

  const tstep = tickStep(ppm);
  const ticks = rulerTicks(Math.max(drawFrom, lowest), nowMin + 1, ppm, tstep, tz);

  /* ---------- the tape follows input 1:1; React only snaps it ---------- */
  const geo = React.useRef({ ppm, newest, lowest, cx, end, onChange, W });
  const view = React.useRef<number | null>(null); // band centre during a gesture
  const lastEmit = React.useRef(end);
  /** Window end the page was told but hasn't rendered yet (it follows at low priority). */
  const pending = React.useRef<number | null>(null);
  const placed = React.useRef({ ppm: 0, cx: 0, newest: 0 });
  /** Zoom a running gesture has asked for (may be ahead of the render). */
  const zoomAim = React.useRef<number | null>(null);
  const axis = React.useRef<"x" | "y" | null>(null);
  const wheelEnd = React.useRef<ReturnType<typeof setTimeout>>(undefined);

  const place = React.useCallback((u: number, animate: boolean) => {
    const g = tapeRef.current;
    if (!g) return;
    const s = geo.current;
    g.style.transition = animate ? SNAP : "none";
    g.style.transform = `translateX(${s.cx - (u - s.newest) * s.ppm}px)`;
  }, []);

  React.useLayoutEffect(() => {
    geo.current = { ppm, newest, lowest, cx, end, onChange, W };
    const p = placed.current;
    if (end === pending.current || p.newest !== newest) pending.current = null;
    if (view.current !== null) {
      // a gesture owns the tape; a new zoom level puts it where the gesture wants it
      if (p.ppm !== ppm) {
        placed.current = { ppm, cx, newest };
        place(view.current, false);
      }
      return;
    }
    if (resize) return;
    // only a change of the window animates; size, zoom and the clock jump
    const animate = p.ppm === ppm && p.cx === cx && p.newest === newest;
    placed.current = { ppm, cx, newest };
    place(centreOf(pending.current ?? end), animate);
  }, [ppm, cx, newest, lowest, end, onChange, W, place, centreOf, width, resize]);

  /** Moves the band's centre during a gesture (without the tape) and tells the page. */
  const aim = React.useCallback(
    (u: number) => {
      const s = geo.current;
      const c = clamp(u, centreOf(s.lowest + s.W - 1), centreOf(s.newest));
      view.current = c;
      const e = clamp(Math.round(c - 1 + s.W / 2), s.lowest, s.newest);
      if (e !== lastEmit.current) {
        lastEmit.current = e;
        pending.current = e;
        setGestureEnd(e);
        // the map re-renders at low priority, so the tape never waits for it;
        // going live (re)opens the stream, so that waits for the release
        if (e < s.newest) React.startTransition(() => s.onChange(e));
      }
      return c;
    },
    [centreOf],
  );
  const gestureTo = React.useCallback((u: number) => place(aim(u), false), [aim, place]);
  const gestureStart = React.useCallback(() => {
    if (view.current === null) {
      lastEmit.current = pending.current ?? geo.current.end;
      view.current = centreOf(lastEmit.current);
    }
    return view.current;
  }, [centreOf]);
  const gestureDone = React.useCallback(() => {
    if (view.current === null) return;
    view.current = null;
    setGestureEnd(null);
    if (zoomAim.current !== null) {
      setPpm(zoomAim.current);
      setGesturePpm(null);
      zoomAim.current = null;
    }
    place(centreOf(lastEmit.current), true);
    const s = geo.current;
    if (lastEmit.current >= s.newest) s.onChange(s.newest);
  }, [place, centreOf, setPpm]);

  /** Zooms so that the time at tape position x (px) stays where it is; the tape follows on render. */
  const zoomAt = React.useCallback(
    (f: number, x: number) => {
      const s = geo.current;
      const c = gestureStart();
      const from = zoomAim.current ?? s.ppm;
      const to = clamp(from * f, PPM_MIN, PPM_MAX);
      if (to === from) return;
      zoomAim.current = to;
      setGesturePpm(to);
      aim(zoomedCentre(c, x - s.cx, from, to));
    },
    [aim, gestureStart],
  );
  /** Buttons and keys zoom around the band. */
  const zoomBy = React.useCallback(
    (f: number) => setPpm(clamp(geo.current.ppm * f, PPM_MIN, PPM_MAX)),
    [setPpm],
  );

  React.useEffect(() => {
    const el = boxRef.current;
    if (!el) return;
    const onWheel = (e: WheelEvent) => {
      e.preventDefault();
      const pinch = e.ctrlKey || e.metaKey;
      // shift + wheel scrolls sideways (most browsers already swap the axes themselves)
      const swap = e.shiftKey && !e.deltaX;
      const dx = swap ? e.deltaY : e.deltaX;
      const dy = swap ? 0 : e.deltaY;
      axis.current = pinch ? "y" : wheelAxis(axis.current, dx, dy);
      // two steps: when the page was busy, wheel events queued meanwhile come before the second
      clearTimeout(wheelEnd.current);
      wheelEnd.current = setTimeout(
        () => {
          wheelEnd.current = setTimeout(() => {
            axis.current = null;
            gestureDone();
          }, 30);
        },
        (axis.current === "y" ? REST_ZOOM : REST_PAN) - 30,
      );
      if (axis.current === "y") {
        // up/down (or a pinch): zoom around the cursor
        const speed = e.deltaMode ? 0.15 : pinch ? 0.01 : 0.004;
        zoomAt(Math.exp(-dy * speed), e.clientX - el.getBoundingClientRect().left);
        return;
      }
      // sideways: along the tape, 1:1 with the fingers; wheel notches one bucket each
      const s = geo.current;
      const minutes = e.deltaMode ? Math.sign(dx) * bucketStep(s.ppm, 12) : dx / s.ppm;
      gestureTo(gestureStart() + minutes);
    };
    el.addEventListener("wheel", onWheel, { passive: false });
    return () => {
      el.removeEventListener("wheel", onWheel);
      clearTimeout(wheelEnd.current);
    };
  }, [gestureTo, gestureStart, gestureDone, zoomAt]);

  const jump = (e: number) => onChange(clamp(e, lowest + W - 1, newest));
  const onKey = (e: React.KeyboardEvent) => {
    const unit = Math.max(1, bucketStep(ppm, 12));
    const d: Record<string, number> = { ArrowLeft: -1, ArrowRight: 1, PageUp: -10, PageDown: 10 };
    if (e.key in d) jump(end + d[e.key] * unit * (e.shiftKey ? 5 : 1));
    else if (e.key === "Home") jump(lowest + W - 1);
    else if (e.key === "End") jump(newest);
    else if (e.key === "+" || e.key === "=") zoomBy(1.5);
    else if (e.key === "-") zoomBy(1 / 1.5);
    else return;
    e.preventDefault();
  };

  /** A new window length from the menu: zoom out if the band would fill the strip. */
  const chooseSpan = (m: number) => {
    const e = Math.max(end, lowest + m - 1);
    onSpanChange(m, Math.min(e, newest));
    if (width && m * ppm > width * 0.45) setPpm(clamp((width * 0.3) / m, PPM_MIN, PPM_MAX));
  };

  /* ---------- pointer: drag the tape, or an edge of the band ---------- */
  const drag = React.useRef<
    | { mode: "pan"; x: number; u: number; moved: boolean }
    | { mode: "left" | "right"; c0: number; first: number; last: number }
    | null
  >(null);
  const minuteAt = (clientX: number, c = centreOf(end)) => {
    const r = boxRef.current!.getBoundingClientRect();
    const x = clientX - r.left;
    return { u: c + (x - cx) / ppm, x };
  };
  const bandW = W * ppm;
  const bandL = cx - bandW / 2;
  const bandR = cx + bandW / 2;
  /** Which edge a pointer x grabs (narrow bands: the nearer half). */
  const gripAt = (x: number): "left" | "right" | null => {
    const nearL = Math.abs(x - bandL) <= GRIP;
    const nearR = Math.abs(x - bandR) <= GRIP;
    if (nearL && nearR) return x < cx ? "left" : "right";
    return nearL ? "left" : nearR ? "right" : null;
  };
  const [gripHover, setGripHover] = React.useState<"left" | "right" | null>(null);

  /* ---------- labels ---------- */
  /** Share of bucket i inside the window (buckets wider than the window count pro rata). */
  const inWin = (i: number) => {
    const b0 = series.from + i * step;
    const overlap = Math.min(b0 + step, shown + 1) - Math.max(b0, shown - W + 1);
    return overlap > 0 ? overlap / step : 0;
  };
  const winBytes = series.values.map((row) => row.reduce((t, v, i) => t + v * inWin(i), 0));
  const hb =
    hover && !dragging && hover.u >= series.from && hover.u < Math.min(series.to, nowMin + 1)
      ? Math.floor((hover.u - series.from) / step)
      : -1;
  const hm = hb >= 0 ? series.from + hb * step : null;
  const first = resize ? resize[0] : shown - W + 1;
  const last = resize ? resize[1] : shown;
  const today = Math.floor((newest + tz) / 1440);
  const notToday = (m: number) => Math.floor((m + tz) / 1440) !== today;
  const range = `${stamp(first, notToday(first))}–${stamp(last + 1, notToday(last + 1) && notToday(first) !== notToday(last + 1))}`;
  const atLive = gestureEnd === null ? live : gestureEnd >= newest;
  const grid = byteGridlines(max, PLOT_H - PLOT_TOP);
  const fadeStop = width ? Math.min(0.45, fadeWidth(width) / width) : 0;
  // band while resizing: the tape stays put, the dragged edge follows the pointer
  const bL = resize ? cx + (resize[0] - resize[2]) * ppm : bandL;
  const bR = resize ? cx + (resize[1] + 1 - resize[2]) * ppm : bandR;
  const bandMin = 2;
  const bandX = bR - bL < bandMin ? (bL + bR - bandMin) / 2 : bL;
  const bandWidth = Math.max(bandMin, bR - bL);
  const spanOptions = Array.from(new Set([...SPANS, W]))
    .sort((a, b) => a - b)
    .map((m) => ({ value: String(m), label: SPANS.includes(m) ? spanLabel(m) : `${spanLabel(m)} (custom)` }));
  const noRawBefore = tl.rawSince !== null && step < 60 && drawFrom < tl.rawSince ? tl.rawSince : null;

  return (
    <div
      className={
        "absolute bottom-4 left-4 right-4 z-10 flex flex-col rounded-xl border border-nb-gray-800 bg-nb-gray-940 shadow-xl"
      }
      style={{ height: STRIP_HEIGHT }}
      data-testid={"topo-strip"}
    >
      {/* header: title, legend, window length, range, zoom */}
      <div className={"flex h-9 shrink-0 items-center gap-3 border-b border-nb-gray-900 pl-4 pr-2 text-xs"}>
        <span className={"hidden shrink-0 font-medium text-nb-gray-100 lg:inline"}>Traffic per site</span>
        <div
          className={"topo-noscrollbar flex min-w-0 flex-1 items-center gap-4 overflow-x-auto"}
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
              <span className={"font-mono text-[11px] text-nb-gray-400"}>{formatBytes(winBytes[i])}</span>
            </span>
          ))}
          {!series.keys.length && <span className={"text-nb-gray-400"}>No traffic in view</span>}
        </div>
        <div className={"flex shrink-0 items-center gap-1.5"} title={"Length of the window the map shows – or drag the band's edges"}>
          <span className={"hidden text-nb-gray-400 xl:inline"}>Window</span>
          <div className={"w-[124px]"}>
            <SelectDropdown
              value={String(W)}
              onChange={(v) => chooseSpan(Number(v))}
              size={"xs"}
              variant={"secondary"}
              className={"!h-6"}
              options={spanOptions}
              data-testid={"topo-strip-span"}
            />
          </div>
        </div>
        <span
          className={"flex h-6 shrink-0 items-center gap-2 rounded-md border border-nb-gray-800 bg-nb-gray-920 px-2"}
          title={atLive ? "live" : "replay"}
        >
          <span
            className={cn(
              "h-1.5 w-1.5 rounded-full",
              busy || tl.loading ? "animate-pulse bg-netbird-400" : atLive ? "bg-green-500" : "bg-nb-gray-500",
            )}
            aria-hidden
          />
          <b className={"font-mono text-[11px] font-medium text-nb-gray-100"} data-testid={"topo-strip-window"}>
            {range}
          </b>
        </span>
        <div className={"flex shrink-0 items-center overflow-hidden rounded-md border border-nb-gray-800"}>
          {([false, true] as const).map((zin) => {
            const title = zin ? "Zoom in (scroll up or pinch: at the cursor)" : "Zoom out (scroll down or pinch: at the cursor)";
            const I = zin ? PlusIcon : MinusIcon;
            return (
              <button
                key={String(zin)}
                type={"button"}
                onClick={() => zoomBy(zin ? 2 : 1 / 2)}
                title={title}
                aria-label={title}
                className={
                  "flex h-6 w-7 items-center justify-center text-nb-gray-400 transition-colors first:border-r first:border-nb-gray-800 hover:bg-nb-gray-900 hover:text-nb-gray-100"
                }
                data-testid={zin ? "topo-strip-zoom-in" : "topo-strip-zoom-out"}
              >
                <I size={13} />
              </button>
            );
          })}
        </div>
      </div>

      {/* tape */}
      <div
        ref={boxRef}
        className={cn(
          "relative min-h-0 flex-1 touch-none select-none overflow-hidden rounded-b-xl outline-none focus-visible:ring-1 focus-visible:ring-inset focus-visible:ring-nb-gray-600",
          resize || gripHover ? "cursor-ew-resize" : dragging ? "cursor-grabbing" : "cursor-grab",
        )}
        tabIndex={0}
        role={"slider"}
        aria-label={"Replay position – drag, scroll sideways or use the arrow keys; scroll up and down, pinch or +/- to zoom"}
        aria-valuemin={lowest}
        aria-valuemax={newest}
        aria-valuenow={shown}
        aria-valuetext={`${range}${atLive ? ", live" : ""}`}
        onKeyDown={onKey}
        onPointerDown={(e) => {
          e.currentTarget.setPointerCapture(e.pointerId);
          const { x } = minuteAt(e.clientX);
          const g = gripAt(x);
          if (g) {
            drag.current = { mode: g, c0: centreOf(end), first: end - W + 1, last: end };
            setResize([end - W + 1, end, centreOf(end)]);
          } else {
            drag.current = { mode: "pan", x: e.clientX, u: gestureStart(), moved: false };
          }
          setDragging(true);
        }}
        onPointerMove={(e) => {
          const g = drag.current;
          if (g?.mode === "pan") {
            if (Math.abs(e.clientX - g.x) > 3) g.moved = true;
            if (g.moved) gestureTo(g.u - (e.clientX - g.x) / ppm);
            return;
          }
          if (g) {
            const u = Math.round(minuteAt(e.clientX, g.c0).u);
            setResize(
              g.mode === "right"
                ? [g.first, clamp(u - 1, g.first, newest), g.c0]
                : [clamp(u, lowest, g.last), g.last, g.c0],
            );
            return;
          }
          if (e.pointerType === "mouse" && view.current === null) {
            const { u, x } = minuteAt(e.clientX);
            setGripHover(gripAt(x));
            setHover({ u, x });
          }
        }}
        onPointerUp={(e) => {
          const g = drag.current;
          drag.current = null;
          setDragging(false);
          if (g && g.mode !== "pan") {
            const r = resize ?? [g.first, g.last];
            setResize(null);
            onSpanChange(r[1] - r[0] + 1, r[1]);
            return;
          }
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
          setResize(null);
          gestureDone();
        }}
        onPointerLeave={() => {
          setHover(null);
          setGripHover(null);
        }}
        data-testid={"topo-strip-chart"}
      >
        {width > 0 && (
          <svg width={width} height={PLOT_H + AXIS_H} className={"absolute left-0 top-0"} aria-hidden>
            <defs>
              <linearGradient id={`${uid}-fade`} gradientUnits={"userSpaceOnUse"} x1={0} x2={width} y1={0} y2={0}>
                <stop offset={0} stopColor={"#fff"} stopOpacity={0} />
                <stop offset={fadeStop} stopColor={"#fff"} stopOpacity={1} />
                <stop offset={1 - fadeStop} stopColor={"#fff"} stopOpacity={1} />
                <stop offset={1} stopColor={"#fff"} stopOpacity={0} />
              </linearGradient>
              <mask id={`${uid}-mask`} maskUnits={"userSpaceOnUse"} x={0} y={0} width={width} height={PLOT_H + AXIS_H}>
                <rect width={width} height={PLOT_H + AXIS_H} fill={`url(#${uid}-fade)`} />
              </mask>
              <pattern id={`${uid}-hatch`} width={6} height={6} patternUnits={"userSpaceOnUse"} patternTransform={"rotate(45)"}>
                <line x1={0} y1={0} x2={0} y2={6} className={"stroke-nb-gray-900"} strokeWidth={2} />
              </pattern>
              {series.keys.map((k) => (
                <linearGradient key={k.id || "o"} id={`${uid}-f-${k.id || "o"}`} x1={0} x2={0} y1={0} y2={1}>
                  <stop offset={0} style={{ stopColor: colorOf(k), stopOpacity: 0.14 }} />
                  <stop offset={1} style={{ stopColor: colorOf(k), stopOpacity: 0 }} />
                </linearGradient>
              ))}
            </defs>
            <g mask={`url(#${uid}-mask)`}>
              {/* reference lines */}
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
                {/* before the oldest data: hatched; before the raw rows at fine zoom: hint */}
                {drawFrom < lowest && (
                  <rect
                    x={xc(drawFrom)}
                    y={0}
                    width={Math.max(0, xc(lowest) - xc(drawFrom))}
                    height={PLOT_H}
                    fill={`url(#${uid}-hatch)`}
                  />
                )}
                {noRawBefore !== null && noRawBefore > lowest && (
                  <g>
                    <rect
                      x={xc(Math.max(drawFrom, lowest))}
                      y={0}
                      width={Math.max(0, xc(noRawBefore) - xc(Math.max(drawFrom, lowest)))}
                      height={PLOT_H}
                      className={"fill-nb-gray-900/40"}
                    />
                    <text x={xc(noRawBefore) - 8} y={PLOT_TOP + 12} textAnchor={"end"} className={"fill-nb-gray-500 text-[10px]"}>
                      only hourly totals before this – zoom out
                    </text>
                  </g>
                )}
                {lines.map(({ k, fill }) => (
                  <path key={`f-${k.id || "o"}`} d={fill} fill={`url(#${uid}-f-${k.id || "o"})`} />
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
                {/* still being reported: faded, dashed, behind a veil; not selectable as a window */}
                {lines.map(({ k, partial }) =>
                  partial ? (
                    <path
                      key={`p-${k.id || "o"}`}
                      d={partial}
                      fill={"none"}
                      stroke={colorOf(k)}
                      strokeWidth={1.2}
                      strokeDasharray={"2 3"}
                      opacity={0.45}
                    />
                  ) : null,
                )}
                <rect
                  x={xc(newest + 1)}
                  y={PLOT_TOP - 6}
                  width={Math.max(0, xc(nowAt) - xc(newest + 1))}
                  height={PLOT_H - PLOT_TOP + 6}
                  className={"fill-nb-gray-940/50"}
                  data-testid={"topo-strip-incomplete"}
                >
                  <title>Still being reported – clients send each minute after their report window closes</title>
                </rect>
                {/* ruler */}
                <line
                  x1={xc(Math.max(drawFrom, lowest))}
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
                    y2={PLOT_H + (size === "major" ? 8 : size === "mid" ? 6 : 4)}
                    className={
                      size === "minor" ? "stroke-nb-gray-800" : size === "mid" ? "stroke-nb-gray-700" : "stroke-nb-gray-500"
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
                      {tickLabel(m, tstep, tz)}
                    </text>
                  ))}
                {/* live edge = newest complete minute; "now" = the clock */}
                <line
                  x1={xc(newest + 1) + 0.5}
                  x2={xc(newest + 1) + 0.5}
                  y1={PLOT_TOP - 4}
                  y2={PLOT_H}
                  className={"stroke-nb-gray-700"}
                />
                <circle cx={xc(newest + 1) + 0.5} cy={PLOT_TOP - 4} r={2.5} className={"fill-green-500"} />
                <text x={xc(newest + 1) - 6} y={PLOT_TOP} textAnchor={"end"} className={"fill-nb-gray-400 text-[10px]"}>
                  live
                </text>
                <line
                  x1={xc(nowAt) + 0.5}
                  x2={xc(nowAt) + 0.5}
                  y1={PLOT_TOP - 4}
                  y2={PLOT_H}
                  className={"stroke-nb-gray-800"}
                  strokeDasharray={"2 2"}
                />
                <text x={xc(nowAt) + 6} y={PLOT_TOP} className={"fill-nb-gray-500 text-[10px]"}>
                  now
                </text>
                {hm !== null && (
                  <g>
                    <line
                      x1={xc(hm + step / 2)}
                      x2={xc(hm + step / 2)}
                      y1={PLOT_TOP - 4}
                      y2={PLOT_H}
                      className={"stroke-nb-gray-600"}
                    />
                    {series.keys.map((k, ki) => (
                      <circle
                        key={k.id || "o"}
                        cx={xc(hm + step / 2)}
                        cy={y(series.values[ki][hb])}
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
            {/* the window: fixed in the centre, like a playhead; its edges are handles */}
            <g data-testid={"topo-strip-band"} pointerEvents={"none"}>
              <rect x={bandX} y={0} width={bandWidth} height={PLOT_H} className={"fill-netbird-400/10"} />
              {[bL, bR].map((x, i) => (
                <g key={i}>
                  <line x1={x} x2={x} y1={0} y2={PLOT_H + 8} className={"stroke-netbird-400/50"} />
                  <rect
                    x={x - 2}
                    y={PLOT_H / 2 - 9}
                    width={4}
                    height={18}
                    rx={2}
                    className={cn(
                      "transition-opacity",
                      gripHover === (i ? "right" : "left") || resize ? "fill-netbird-400 opacity-100" : "fill-netbird-400/70 opacity-70",
                    )}
                  />
                </g>
              ))}
              {!resize && <path d={`M${cx - 4.5},0 L${cx + 4.5},0 L${cx},5.5 Z`} className={"fill-netbird-400"} />}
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
            {stamp(hm, notToday(hm))}–{stamp(hm + step, notToday(hm + step) && !notToday(hm))}
            {hm + step > newest + 1 && <span className={"ml-1.5 text-nb-gray-500"}>still being reported</span>}
          </div>
          {series.keys.map((k, ki) =>
            series.values[ki][hb] ? (
              <div key={k.id || "o"} className={"flex items-center gap-2"}>
                <Swatch k={k} />
                <span className={"flex-1"}>{k.name}</span>
                <span className={"font-mono text-[11px] text-nb-gray-100"}>{formatBytes(series.values[ki][hb])}</span>
              </div>
            ) : null,
          )}
          {!series.totals[hb] && <div className={"text-nb-gray-400"}>no traffic</div>}
        </div>
      )}
    </div>
  );
}
