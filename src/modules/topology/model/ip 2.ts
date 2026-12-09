// IPv4 helpers for the topology model. IPv6 addresses are ignored (they never
// match a site subnet and are not used for placement).

export type Cidr = { net: number; bits: number; s: string };

export function ip4(s: string | undefined | null): number | null {
  const m = /^(\d+)\.(\d+)\.(\d+)\.(\d+)$/.exec(s ?? "");
  if (!m) return null;
  const p = [m[1], m[2], m[3], m[4]].map(Number);
  if (p.some((x) => x > 255)) return null;
  return ((p[0] << 24) >>> 0) + (p[1] << 16) + (p[2] << 8) + p[3];
}

export function cidr(s: string | undefined | null): Cidr | null {
  if (!s) return null;
  const [a, b] = String(s).split("/");
  const v = ip4(a);
  if (v === null) return null;
  const bits = b === undefined ? 32 : Number(b);
  if (!Number.isInteger(bits) || bits < 0 || bits > 32) return null;
  const net = bits ? ((v >>> (32 - bits)) << (32 - bits)) >>> 0 : 0;
  return { net, bits, s: `${a}/${bits}` };
}

export function inCidr(ip: string | undefined | null, c: Cidr | null): boolean {
  const v = ip4(ip);
  if (v === null || !c) return false;
  if (c.bits === 0) return true;
  return ((v >>> (32 - c.bits)) << (32 - c.bits)) >>> 0 === c.net;
}

const PRIVATE = [
  "10.0.0.0/8",
  "172.16.0.0/12",
  "192.168.0.0/16",
  "100.64.0.0/10",
  "127.0.0.0/8",
  "169.254.0.0/16",
].map((c) => cidr(c));

export const isPrivate = (ip: string | undefined | null) =>
  PRIVATE.some((c) => inCidr(ip, c));

export const isMulticast = (ip: string) => {
  const v = ip4(ip);
  return v !== null && v >>> 28 === 0xe;
};

/** Host parts of address/prefix strings, IPv4 only. */
export const hostAddrs = (list: string[] | undefined) =>
  (list ?? []).map((a) => String(a).split("/")[0]).filter((a) => ip4(a) !== null);

/** Splits "ip:port" / "[v6]:port" / bare addresses. */
export function splitAddress(address?: string): { ip: string; port?: number } {
  if (!address) return { ip: "" };
  const br = /^\[(.+)\]:(\d+)$/.exec(address);
  if (br) return { ip: br[1], port: Number(br[2]) };
  const i = address.lastIndexOf(":");
  if (i !== -1 && address.indexOf(":") === i) {
    const port = Number(address.slice(i + 1));
    return { ip: address.slice(0, i), port: port || undefined };
  }
  return { ip: address };
}
