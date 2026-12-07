// Deterministic layout: one frame per site (plus "Not in a site"), routing
// peers first, then peers, then a LAN area with LAN peers and resources.
// Frames are packed in rows that roughly match the viewport's aspect ratio.
import { TopoModel, TopoNode } from "./placement";

export const NODE_W = 188;
export const NODE_H = 44;
export const RES_W = 168;
export const RES_H = 40;
const GAP = 12;
const PAD = 18;
const HEAD = 56;
const BOX_GAP = 40;

export type Rect = { x: number; y: number; w: number; h: number };

export type SiteBox = Rect & {
  id: string;
  /** null = "Not in a site". */
  siteId: string | null;
  lan?: Rect & { label: string };
};

export type Layout = {
  boxes: SiteBox[];
  /** Node rectangles relative to their box. */
  rel: Record<string, Rect & { box: string }>;
};

const isPeerLike = (n: TopoNode) => n.kind === "peer" || n.kind === "proxy";

export function computeLayout(
  model: TopoModel,
  opts: { showResources: boolean; aspect: number },
): Layout {
  const all = Object.values(model.nodes);
  const outside = all.filter((n) => (!n.siteId && n.kind !== "lan") || n.kind === "internet");
  const groups = [
    { id: "out", siteId: null as string | null, nodes: outside },
    ...model.sites.map((s) => ({
      id: s.id,
      siteId: s.id as string | null,
      nodes: all.filter((n) => n.siteId === s.id),
    })),
  ];
  const sized = groups
    .filter((g) => g.nodes.length || g.siteId)
    .map((g) => {
      const out = g.siteId === null;
      const peers = g.nodes
        .filter((n) => isPeerLike(n) && (out || !n.inLan))
        .sort(
          (a, b) =>
            Number(!!b.router) - Number(!!a.router) || a.name.localeCompare(b.name),
        );
      let res = g.nodes
        .filter((n) =>
          out
            ? n.kind === "internet"
            : n.kind === "res" || n.kind === "lan" || (isPeerLike(n) && !!n.inLan),
        )
        .sort(
          (a, b) =>
            Number(isPeerLike(b)) - Number(isPeerLike(a)) ||
            Number(a.kind === "lan") - Number(b.kind === "lan") ||
            a.name.localeCompare(b.name),
        );
      if (!opts.showResources) res = res.filter(isPeerLike);
      const cols = out ? 1 : peers.length + res.length > 9 ? 3 : 2;
      const w = PAD * 2 + cols * NODE_W + (cols - 1) * GAP;
      const rel: [TopoNode, number, number, number, number][] = [];
      let y = HEAD;
      peers.forEach((n, i) =>
        rel.push([n, PAD + (i % cols) * (NODE_W + GAP), y + Math.floor(i / cols) * (NODE_H + GAP), NODE_W, NODE_H]),
      );
      y += Math.ceil(peers.length / cols) * (NODE_H + GAP);
      let lan: (Rect & { label: string }) | undefined;
      if (res.length) {
        y += 10;
        const ly = y;
        y += out ? 0 : 30; // room for the LAN label
        const rc = Math.max(1, Math.floor((w - PAD * 2 + GAP) / (RES_W + GAP)));
        const rw = Math.floor((w - PAD * 2 - (rc - 1) * GAP) / rc);
        res.forEach((n, i) =>
          rel.push([n, PAD + (i % rc) * (rw + GAP), y + Math.floor(i / rc) * (RES_H + GAP), rw, RES_H]),
        );
        y += Math.ceil(res.length / rc) * (RES_H + GAP);
        if (!out) {
          const site = model.sites.find((s) => s.id === g.siteId);
          lan = {
            x: PAD - 8,
            y: ly,
            w: w - PAD * 2 + 16,
            h: y - ly + 4,
            label: `LAN · ${site?.subnets.map((c) => c.s).join(", ") ?? ""}`,
          };
        }
      }
      return { g, w, h: y + PAD, rel, lan };
    });

  const area = sized.reduce((t, b) => t + (b.w + BOX_GAP) * (b.h + BOX_GAP), 0);
  const widest = Math.max(0, ...sized.map((b) => b.w));
  const aspect = Math.max(0.6, opts.aspect || 1.6);
  const maxW = Math.max(widest + 80, Math.sqrt(area * aspect) * 1.12);
  let x = 0;
  let y = 0;
  let rowH = 0;
  const boxes: SiteBox[] = [];
  const rel: Layout["rel"] = {};
  // sites first, "Not in a site" last
  const ordered = [...sized.slice(1), ...sized.slice(0, 1)];
  for (const b of ordered) {
    if (x + b.w > maxW && x > 0) {
      x = 0;
      y += rowH + BOX_GAP;
      rowH = 0;
    }
    boxes.push({ id: `box:${b.g.id}`, siteId: b.g.siteId, x, y, w: b.w, h: b.h, lan: b.lan });
    for (const [n, dx, dy, w, h] of b.rel) rel[n.id] = { box: `box:${b.g.id}`, x: dx, y: dy, w, h };
    x += b.w + BOX_GAP;
    rowH = Math.max(rowH, b.h);
  }
  return { boxes, rel };
}
