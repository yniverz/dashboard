// [custom] Helpers for the traffic event settings persisted by the modified
// management server (account settings `extra.network_traffic_*`).

export const INTERVAL_DEFAULT = 60;
export const INTERVAL_MIN = 10;
export const INTERVAL_MAX = 600;
export const INTERVAL_CHOICES = [15, 30, 60, 120, 300];

export const RETENTION_DEFAULT = 7;
export const RETENTION_CHOICES = [1, 2, 7, 14, 30, 90];

export const ROLLUP_DEFAULT = 365;
export const ROLLUP_CHOICES = [0, 30, 90, 180, 365, 730];

/** ICMP storage choices: a time window from now, always, or off. */
export type IcmpChoice = "off" | "1h" | "24h" | "7d" | "forever";

const ICMP_WINDOWS: Record<"1h" | "24h" | "7d", number> = {
  "1h": 60 * 60 * 1000,
  "24h": 24 * 60 * 60 * 1000,
  "7d": 7 * 24 * 60 * 60 * 1000,
};

export const ICMP_CHOICE_LABELS: Record<IcmpChoice, string> = {
  off: "Off",
  "1h": "For 1 hour",
  "24h": "For 24 hours",
  "7d": "For 7 days",
  forever: "Always",
};

/** Value for `network_traffic_icmp_until` when the user picks a choice. */
export function icmpUntilFromChoice(choice: IcmpChoice, now: Date): string {
  if (choice === "off") return "";
  if (choice === "forever") return "forever";
  return new Date(now.getTime() + ICMP_WINDOWS[choice]).toISOString();
}

export type IcmpState =
  | { kind: "off" }
  | { kind: "forever" }
  | { kind: "until"; until: Date };

/** Reads `network_traffic_icmp_until`: empty, unparsable or past = off. */
export function icmpState(value: string | undefined, now: Date): IcmpState {
  if (!value) return { kind: "off" };
  if (value === "forever") return { kind: "forever" };
  const t = Date.parse(value);
  if (Number.isNaN(t) || t <= now.getTime()) return { kind: "off" };
  return { kind: "until", until: new Date(t) };
}

/** Clamps a stored interval into the range the server accepts. */
export function normalizeInterval(value: number | undefined): number {
  if (!value || !Number.isFinite(value)) return INTERVAL_DEFAULT;
  return Math.min(INTERVAL_MAX, Math.max(INTERVAL_MIN, Math.round(value)));
}

/** Choices for a select, keeping a stored value that isn't one of them. */
export function choicesWith(choices: number[], current: number): number[] {
  return choices.includes(current)
    ? choices
    : [...choices, current].sort((a, b) => a - b);
}

export function formatSeconds(s: number): string {
  if (s % 60 === 0 && s >= 60) return `${s / 60} min`;
  return `${s} s`;
}

export function formatDays(d: number): string {
  if (d === 0) return "Off";
  if (d % 365 === 0) return d === 365 ? "1 year" : `${d / 365} years`;
  return d === 1 ? "1 day" : `${d} days`;
}
