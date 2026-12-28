// [custom] Bytes per minute and site for the Topology time strip.
import { TopoModel } from "./placement";
import { endpointNode, Segment } from "./traffic";
import { TimelineRow } from "./types";

/** Fixed colour slots; a site keeps its slot (its index among the networks). */
export const SITE_SLOTS = 8;
export const OUTSIDE_KEY = "";
export const OTHER_KEY = "other";

export type SiteSeriesKey = {
  /** Site ID, OUTSIDE_KEY for "Not in a site", OTHER_KEY for folded sites. */
  id: string;
  name: string;
  /** Colour slot 0..SITE_SLOTS-1, or -1 for the neutral (outside/other) colour. */
  slot: number;
};

export type SiteSeries = {
  /** First minute (inclusive). */
  from: number;
  /** Last minute (inclusive). */
  to: number;
  /** Keys with traffic in the span, in a stable order (networks, then other, then outside). */
  keys: SiteSeriesKey[];
  /** values[k][i] = bytes of keys[k] in minute from + i. */
  values: number[][];
  /** Stacked total per minute. */
  totals: number[];
  /** Largest stacked total in the span. */
  max: number;
};

/**
 * Each flow once: a flow forwarded by a routing peer is split into
 * a→router (b === via) and router→dst (a === via); only the second half counts.
 */
export const countsOnce = (s: Segment) => !s.via || s.b !== s.via;

/** Bytes per minute in [from, to], attributed to the destination node's site. */
export function siteSeries(
  model: TopoModel,
  segs: Segment[],
  from: number,
  to: number,
): SiteSeries {
  const len = Math.max(0, to - from + 1);
  const b = seriesBuilder(model, len);
  for (const s of segs) {
    if (s.m < from || s.m > to || !countsOnce(s) || !s.bytes) continue;
    b.add(model.nodes[s.dst]?.siteId, s.m - from, s.bytes);
  }
  return { from, to, ...b.done() };
}

/** Collects bytes per site key and slot index; `done` orders the keys and sums the totals. */
function seriesBuilder(model: TopoModel, len: number) {
  const siteKey = new Map<string, SiteSeriesKey>();
  model.sites.forEach((s, i) =>
    siteKey.set(
      s.id,
      i < SITE_SLOTS
        ? { id: s.id, name: s.name, slot: i }
        : { id: OTHER_KEY, name: "Other sites", slot: -1 },
    ),
  );
  const outside: SiteSeriesKey = {
    id: OUTSIDE_KEY,
    name: "Not in a site",
    slot: -1,
  };
  const rows = new Map<string, number[]>();
  const keyOf = new Map<string, SiteSeriesKey>();
  const add = (siteId: string | null | undefined, i: number, bytes: number) => {
    if (i < 0 || i >= len || !bytes) return;
    const key = (siteId && siteKey.get(siteId)) || outside;
    let row = rows.get(key.id);
    if (!row) {
      row = new Array(len).fill(0);
      rows.set(key.id, row);
      keyOf.set(key.id, key);
    }
    row[i] += bytes;
  };
  /** Drops what is in slots [from, to) so another source can fill them. */
  const clear = (from: number, to: number) => {
    rows.forEach((row) => row.fill(0, Math.max(0, from), Math.min(len, to)));
  };
  const done = () => {
    const rank = (k: SiteSeriesKey) =>
      k.id === OUTSIDE_KEY ? Infinity : k.id === OTHER_KEY ? SITE_SLOTS : k.slot;
    const keys = Array.from(keyOf.values())
      .filter((k) => rows.get(k.id)!.some((v) => v > 0))
      .sort((a, b) => rank(a) - rank(b));
    const values = keys.map((k) => rows.get(k.id)!);
    const totals = new Array(len).fill(0);
    for (const row of values) row.forEach((v, i) => (totals[i] += v));
    // max over the nonzero totals without spreading huge arrays
    let max = 0;
    for (const v of totals) if (v > max) max = v;
    return { keys, values, totals, max };
  };
  return { add, clear, done };
}

/** Bytes per bucket of `step` minutes; `from` (minutes) is the first bucket's start. */
export type BucketSeries = Omit<SiteSeries, "to"> & { step: number; to: number };

/**
 * Bytes per bucket and site for [from, to) minutes from timeline rows (server sums), with
 * the raw segments (live, per minute) taking over the buckets from `rawFrom` on when the
 * step is one minute.
 */
export function bucketSeries(
  model: TopoModel,
  rows: TimelineRow[],
  from: number,
  to: number,
  step: number,
  raw?: { segs: Segment[]; from: number },
): BucketSeries {
  const len = Math.max(0, Math.ceil((to - from) / step));
  const b = seriesBuilder(model, len);
  const siteOf = new Map<string, string | null | undefined>();
  for (const r of rows) {
    const i = Math.floor((Math.floor(r.t / 60000) - from) / step);
    if (i < 0 || i >= len) continue;
    const k = `${r.dst_id ?? ""}|${r.dst_ip}`;
    if (!siteOf.has(k)) {
      const n = endpointNode(model, r.dst_id, r.dst_ip);
      siteOf.set(k, n ? model.nodes[n]?.siteId : null);
    }
    b.add(siteOf.get(k), i, r.bytes);
  }
  if (raw && step === 1) {
    b.clear(raw.from - from, len);
    for (const s of raw.segs) {
      if (s.m < raw.from || !countsOnce(s)) continue;
      b.add(model.nodes[s.dst]?.siteId, s.m - from, s.bytes);
    }
  }
  return { from, to, step, ...b.done() };
}

const TICK_STEPS = [1, 2, 5, 10, 15, 30, 60, 120, 180, 360, 720, 1440, 2880, 10080];

/** Tick step in minutes so that labels are at least `minPx` apart. */
export function tickStep(pxPerMinute: number, minPx = 56): number {
  for (const s of TICK_STEPS) if (s * pxPerMinute >= minPx) return s;
  return TICK_STEPS[TICK_STEPS.length - 1];
}

/** Bucket size of the strip's curve: the smallest step of at least `minPx` pixels. */
export function bucketStep(pxPerMinute: number, minPx = 3): number {
  for (const s of [1, 2, 5, 10, 15, 30, 60, 120, 180, 360, 720, 1440])
    if (s * pxPerMinute >= minPx) return s;
  return 1440;
}

/** Band centre after zooming from `from` to `to` px per minute so the minute `dx` px beside it stays put. */
export const zoomedCentre = (centre: number, dx: number, from: number, to: number) =>
  centre + dx / from - dx / to;

/** Which way a wheel gesture goes: it keeps its axis until the other one clearly takes over. */
export function wheelAxis(prev: "x" | "y" | null, dx: number, dy: number): "x" | "y" {
  const x = Math.abs(dx);
  const y = Math.abs(dy);
  if (prev === "x") return y > 2 * x ? "y" : "x";
  if (prev === "y") return x > 2 * y ? "x" : "y";
  return x > y ? "x" : "y";
}

/** Seconds after a report window closes until its rows are stored (send + receive). */
export const REPORT_DELIVERY_S = 15;

/**
 * Newest minute every client has reported by `nowMs`: a minute's last window starts just
 * before its end and is sent one interval later (+ delivery).
 */
export const completeMinute = (nowMs: number, intervalS = 60) =>
  Math.floor((nowMs - (Math.max(10, intervalS) + REPORT_DELIVERY_S) * 1000) / 60000) - 1;

/** Local UTC offset in minutes (so ticks fall on local hours and midnights). */
export const tzOffsetMinutes = (atMs = Date.now()) => -new Date(atMs).getTimezoneOffset();
/** The strip's height covers about this ratio; less than max / SCALE_RANGE runs into the base line. */
const SCALE_RANGE = 3000;

/**
 * Height of a byte count on the strip, 0..1: logarithmic near max, linear towards 0. Linear alone
 * lets one backup flatten every other site; a log scale from 1 byte spends most of the height on
 * bytes and kB. Here the height goes to the 3-4 powers of ten below max.
 */
export const byteShare = (v: number, max: number) =>
  v <= 0 || max <= 0 ? 0 : Math.log1p((v / max) * SCALE_RANGE) / Math.log1p(SCALE_RANGE);

/** Largest single value (one site, one bucket) in the minutes [from, to). */
export function visibleMax(s: BucketSeries, from: number, to: number): number {
  const a = Math.max(0, Math.floor((from - s.from) / s.step));
  const b = Math.ceil((to - s.from) / s.step);
  let max = 0;
  for (const row of s.values)
    for (let i = a; i < Math.min(b, row.length); i++) if (row[i] > max) max = row[i];
  return max;
}

/** Reference lines: powers of ten up to max with room for a label (`px` = height of max). */
export function byteGridlines(max: number, px: number, gap = 12): number[] {
  const out: number[] = [];
  if (!(max >= 10)) return out;
  let above = Infinity;
  // nudge: log10(1000) may come out just below 3
  for (let v = 10 ** Math.floor(Math.log10(max) + 1e-9); v >= 10; v /= 10) {
    const h = byteShare(v, max) * px;
    if (h < gap * 0.75) break;
    if (above - h < gap) continue;
    out.unshift(v);
    above = h;
  }
  return out;
}

/**
 * Tape-measure ticks for the minutes [from, to]: a label every `step`, small ticks at the
 * finest step that still has room, medium ones in between (e.g. every 5 minutes). Ticks
 * are aligned to local time (`tz` = UTC offset in minutes).
 */
export function rulerTicks(
  from: number,
  to: number,
  pxPerMinute: number,
  step: number,
  tz = 0,
): { m: number; size: "minor" | "mid" | "major" }[] {
  const out: { m: number; size: "minor" | "mid" | "major" }[] = [];
  const divisors = TICK_STEPS.filter((s) => s < step && step % s === 0 && s * pxPerMinute >= 7);
  const every = divisors[0] ?? step;
  const mid = divisors.find((s) => s >= every * 5);
  const local = (m: number) => (((m + tz) % 1e9) + 1e9) % 1e9;
  const startAt = Math.ceil((from + tz) / every) * every - tz;
  for (let m = startAt; m <= to; m += every) {
    const l = local(m);
    out.push({
      m,
      size: l % step === 0 ? "major" : mid && l % mid === 0 ? "mid" : "minor",
    });
    if (out.length > 4000) break;
  }
  return out;
}

/** Label for a tick: the date at midnight or for day steps, else the time. */
export function tickLabel(m: number, step: number, tz = 0): string {
  const d = new Date(m * 60000);
  const midnight = (((m + tz) % 1440) + 1440) % 1440 === 0;
  if (step >= 1440 || midnight)
    return d.toLocaleDateString([], step >= 1440 ? { day: "numeric", month: "short" } : { weekday: "short", day: "numeric" });
  return d.toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" });
}
