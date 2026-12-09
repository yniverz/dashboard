// [custom] Storybook stand-ins for the server's long-range endpoints
// (`/events/network-traffic/timeline` and `/aggregate`), made from one hour of traffic
// events: every hour of the last DAYS days repeats that hour, scaled by a day/night curve.
// Raw (minute) detail exists for the last RAW_DAYS days, hourly totals before.
import { TrafficEvent } from "@/cloud/traffic-events/interfaces/TrafficEvent";

const DAYS = 30;
const RAW_DAYS = 7;

const ipOf = (address?: string) => {
  const a = address ?? "";
  const m = a.match(/^\[(.*)\]:(\d+)$/);
  if (m) return m[1];
  const i = a.lastIndexOf(":");
  return i > 0 && a.indexOf(":") === i ? a.slice(0, i) : a;
};

/** Quieter at night (local 00–06), busier in the evening. */
const dayFactor = (ms: number) => {
  const h = new Date(ms).getHours();
  return 0.15 + 0.85 * Math.max(0, Math.sin(((h - 5) / 24) * 2 * Math.PI)) + (h >= 18 && h <= 22 ? 0.4 : 0);
};

export function historyApi(events: TrafficEvent[], now: number) {
  // bytes per destination and minute of the hour
  const perDst = new Map<string, { ip: string; id?: string; type?: string; m: number[] }>();
  for (const e of events) {
    const ip = ipOf(e.destination?.address);
    const id = e.destination?.id || undefined;
    const k = `${id ?? ""}|${ip}`;
    let d = perDst.get(k);
    if (!d) {
      d = { ip, id, type: e.destination?.type, m: new Array(60).fill(0) };
      perDst.set(k, d);
    }
    const t = Date.parse(e.window_start ?? "");
    d.m[Math.floor(t / 60000) % 60] += (e.rx_bytes ?? 0) + (e.tx_bytes ?? 0);
  }
  const oldest = now - DAYS * 86400000;
  const rawSince = now - RAW_DAYS * 86400000;

  const timeline = ({ query }: { query: URLSearchParams }) => {
    const start = Date.parse(query.get("start_date") ?? "");
    const end = Math.min(Date.parse(query.get("end_date") ?? ""), now);
    const step = Number(query.get("step") ?? "60") * 1000;
    const data: object[] = [];
    for (let b = Math.max(start - (start % step), oldest - (oldest % step)); b < end; b += step) {
      if (step < 3600000 && b < rawSince) continue;
      const f = dayFactor(b);
      for (const d of perDst.values()) {
        let bytes = 0;
        for (let t = b; t < b + step && t < end; t += 60000) bytes += d.m[Math.floor(t / 60000) % 60];
        if (bytes) data.push({ t: b, dst_ip: d.ip, dst_id: d.id, dst_type: d.type, bytes: Math.round(bytes * f), conns: 1, drops: 0 });
      }
    }
    return { step: step / 1000, oldest, raw_since: rawSince, data };
  };

  const aggregate = ({ query }: { query: URLSearchParams }) => {
    const start = Date.parse(query.get("start_date") ?? "");
    const end = Date.parse(query.get("end_date") ?? "");
    const scale = ((end - start) / 3600000) * dayFactor((start + end) / 2);
    const data = events.map((e, i) => ({
      ...e,
      flow_id: `agg-${start}-${i}`,
      rx_bytes: Math.round((e.rx_bytes ?? 0) * scale),
      tx_bytes: Math.round((e.tx_bytes ?? 0) * scale),
      window_start: new Date(start).toISOString(),
    }));
    return { data, page: 1, page_size: data.length, total_records: data.length, total_pages: 1 };
  };

  return { timeline, aggregate };
}

/**
 * Lets Date.now() run from `at` (the fixture's "now") instead of the real clock; returns the
 * undo for a story's beforeEach. Only Date.now is shifted.
 */
export function shiftClock(at: number) {
  const real = Date.now.bind(Date);
  const offset = at - real();
  Date.now = () => real() + offset;
  return () => {
    Date.now = real;
  };
}
