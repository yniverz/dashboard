// [custom] Bytes per minute and site for the Topology time strip.
import { TopoModel } from "./placement";
import { Segment } from "./traffic";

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
  for (const s of segs) {
    if (s.m < from || s.m > to || !countsOnce(s) || !s.bytes) continue;
    const siteId = model.nodes[s.dst]?.siteId;
    const key = (siteId && siteKey.get(siteId)) || outside;
    let row = rows.get(key.id);
    if (!row) {
      row = new Array(len).fill(0);
      rows.set(key.id, row);
      keyOf.set(key.id, key);
    }
    row[s.m - from] += s.bytes;
  }
  const rank = (k: SiteSeriesKey) =>
    k.id === OUTSIDE_KEY ? Infinity : k.id === OTHER_KEY ? SITE_SLOTS : k.slot;
  const keys = Array.from(keyOf.values()).sort((a, b) => rank(a) - rank(b));
  const values = keys.map((k) => rows.get(k.id)!);
  const totals = new Array(len).fill(0);
  for (const row of values) row.forEach((v, i) => (totals[i] += v));
  return { from, to, keys, values, totals, max: Math.max(0, ...totals) };
}

/** Tick step in minutes so that labels are at least `minPx` apart. */
export function tickStep(pxPerMinute: number, minPx = 56): number {
  for (const s of [1, 2, 5, 10, 15, 30, 60])
    if (s * pxPerMinute >= minPx) return s;
  return 60;
}

/**
 * Log scale for bytes (0 → 0, max → 1), so a site with a few kB stays visible
 * next to one with many MB.
 */
export const logShare = (v: number, max: number) =>
  v <= 0 || max <= 0 ? 0 : Math.log10(1 + v) / Math.log10(1 + max);

/** Reference lines for the log scale: 1 kB, 1 MB, 1 GB … up to max. */
export function byteGridlines(max: number): number[] {
  const out: number[] = [];
  for (let v = 1e3; v <= max; v *= 1e3) out.push(v);
  return out;
}

/**
 * Tape-measure ticks for the minutes [from, to]: every minute a minor tick
 * (when there is room), every 5 minutes a medium one, every `step` a label.
 */
export function rulerTicks(
  from: number,
  to: number,
  pxPerMinute: number,
  step: number,
): { m: number; size: "minor" | "mid" | "major" }[] {
  const out: { m: number; size: "minor" | "mid" | "major" }[] = [];
  const every = pxPerMinute >= 5 ? 1 : 5;
  for (let m = Math.ceil(from / every) * every; m <= to; m += every)
    out.push({
      m,
      size: m % step === 0 ? "major" : m % 5 === 0 ? "mid" : "minor",
    });
  return out;
}
