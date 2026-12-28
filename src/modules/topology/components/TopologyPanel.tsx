// Details panel on the right: why a node is where it is, its traffic,
// services, groups and policies; or the selected service/policy/group.
import { cn } from "@utils/helpers";
import { XIcon } from "lucide-react";
import * as React from "react";
import { TopoModel, TopoNode } from "@/modules/topology/model/placement";
import {
  accessLabel,
  groupNodes,
  GroupServices,
  groupServices,
  Pick,
  policiesUsingGroup,
  rulePorts,
  ServiceView,
} from "@/modules/topology/model/selection";
import {
  formatBytes,
  Segment,
  TrafficEdge,
} from "@/modules/topology/model/traffic";
import { TopologyInput } from "@/modules/topology/model/types";

export type PanelContext = {
  model: TopoModel;
  input: TopologyInput;
  services: ServiceView[];
  servicesAt: Map<string, ServiceView[]>;
  edges: TrafficEdge[];
  live: Record<string, number>;
  policy?: {
    pairs: number;
    matching: Segment[];
    src: Set<string>;
    dst: Set<string>;
  };
};

type Props = {
  ctx: PanelContext;
  pick: Pick | null;
  node: string | null;
  onPick: (p: Pick | null) => void;
  onClose: () => void;
  /** Distance from the bottom edge in px (room for the time strip). */
  bottom?: number;
};

const H3 = ({ children }: { children: React.ReactNode }) => (
  <h3
    className={
      "mb-1.5 mt-4 text-[11px] uppercase tracking-wider text-nb-gray-400"
    }
  >
    {children}
  </h3>
);

const KV = ({ rows }: { rows: [string, React.ReactNode][] }) => (
  <div className={"my-3 grid grid-cols-[96px_1fr] gap-x-2.5 gap-y-1 text-xs"}>
    {rows.map(([k, v]) => (
      <React.Fragment key={k}>
        <span className={"text-nb-gray-400"}>{k}</span>
        <b className={"break-words font-medium text-nb-gray-200"}>{v}</b>
      </React.Fragment>
    ))}
  </div>
);

const Row = ({
  title,
  meta,
  right,
  onClick,
}: {
  title: React.ReactNode;
  meta?: React.ReactNode;
  right?: React.ReactNode;
  onClick?: () => void;
}) => (
  <div
    onClick={onClick}
    className={cn(
      "grid grid-cols-[minmax(0,1fr)_auto] gap-x-2 border-t border-nb-gray-850 py-1.5 text-xs",
      onClick && "cursor-pointer hover:bg-nb-gray-900/50",
    )}
  >
    <div>
      <b className={"font-medium text-nb-gray-100"}>{title}</b>
      {meta && <div className={"text-[11px] text-nb-gray-400"}>{meta}</div>}
    </div>
    <div className={"text-right tabular-nums text-nb-gray-300"}>{right}</div>
  </div>
);

const Access = ({ s }: { s: ServiceView }) => (
  <span
    className={cn(
      "ml-1.5 rounded border px-1 text-[9.5px] font-bold",
      s.access === "netbird" && "border-netbird-400/40 text-netbird-300",
      s.access === "sso" && "border-sky-400/40 text-sky-400",
      s.access === "mixed" && "border-yellow-400/40 text-yellow-400",
      s.access === "l4" && "border-purple-400/40 text-purple-300",
      (s.access === "open" || s.access === "password") &&
        "border-nb-gray-700 text-nb-gray-300",
    )}
  >
    {accessLabel(s)}
  </span>
);

/** The web services a group's members can open: by the group itself first, the rest folded. */
const GroupServiceList = ({
  access,
  meta,
  live,
  onPick,
}: {
  access: GroupServices<ServiceView>;
  meta: (s: ServiceView) => string;
  live: Record<string, number>;
  onPick: (p: Pick) => void;
}) => {
  const row = (s: ServiceView) => (
    <Row
      key={s.id}
      title={
        <>
          {s.domain}
          <Access s={s} />
        </>
      }
      meta={`${meta(s)}${s.access === "mixed" ? " · some paths open to everyone" : ""}${
        s.enabled ? "" : " · disabled"
      }`}
      right={live[s.domain] ? formatBytes(live[s.domain]) : ""}
      onClick={() => onPick({ t: "svc", id: s.id })}
    />
  );
  const folded: [string, ServiceView[]][] = [
    ["every signed-in user", access.anyUser],
    ["everyone, no NetBird sign-in", access.open],
  ];
  return (
    <div data-testid={"topo-group-services"}>
      <H3>Services it can open ({access.own.length})</H3>
      {access.own.length ? (
        <>
          {access.own.map(row)}
          <p className={"mt-1 text-[11px] text-nb-gray-400"}>
            NETBIRD checks the device&apos;s groups, SSO the signed-in user&apos;s groups.
          </p>
        </>
      ) : (
        <p className={"text-xs text-nb-gray-400"}>No service is limited to this group.</p>
      )}
      {access.viaAll.length > 0 && (
        <>
          <H3>Through the group All ({access.viaAll.length})</H3>
          {access.viaAll.map(row)}
        </>
      )}
      {folded.map(([label, list]) =>
        !list.length ? null : (
          <details key={label} className={"mt-2"}>
            <summary className={"cursor-pointer text-xs text-nb-gray-400 hover:text-nb-gray-100"}>
              {list.length} more for {label}
            </summary>
            {list.map(row)}
          </details>
        ),
      )}
    </div>
  );
};

export function TopologyPanel({
  ctx,
  pick,
  node,
  onPick,
  onClose,
  bottom = 16,
}: Props) {
  const content = renderContent(ctx, pick, node, onPick);
  const open = !!content;
  // Same entry as the Control Center's side panels: mount hidden, then slide/fade in on the next
  // frame. Switching to another node or selection keeps the panel mounted, so it doesn't replay.
  const [entered, setEntered] = React.useState(false);
  React.useEffect(() => {
    let inner = 0;
    const outer = requestAnimationFrame(() => {
      if (!open) {
        setEntered(false);
        return;
      }
      inner = requestAnimationFrame(() => setEntered(true));
    });
    return () => {
      cancelAnimationFrame(outer);
      cancelAnimationFrame(inner);
    };
  }, [open]);
  if (!open) return null;
  return (
    <div
      className={cn(
        "absolute right-4 top-[76px] z-10 w-[340px] overflow-y-auto rounded-xl border border-nb-gray-800 bg-nb-gray-940 px-4 py-3.5 shadow-xl",
        "transition-[opacity,transform] duration-300 ease-out will-change-transform",
        entered ? "translate-x-0 opacity-100" : "translate-x-12 opacity-0",
      )}
      style={{ bottom }}
      data-testid={"topo-panel"}
    >
      <button
        type={"button"}
        onClick={onClose}
        className={
          "absolute right-3 top-3 text-nb-gray-400 hover:text-nb-gray-100"
        }
        title={"Close"}
      >
        <XIcon size={15} />
      </button>
      {content}
    </div>
  );
}

function renderContent(
  ctx: PanelContext,
  pick: Pick | null,
  nodeId: string | null,
  onPick: (p: Pick | null) => void,
): React.ReactNode {
  const { model, input } = ctx;
  const name = (id: string) => model.nodes[id]?.name ?? id;
  const groups = new Map(input.groups.map((g) => [g.id, g]));
  const gname = (id: string) => groups.get(id)?.name ?? id;
  const siteName = (id: string | null) =>
    model.sites.find((s) => s.id === id)?.name;

  if (pick?.t === "svc") {
    const s = ctx.services.find((x) => x.id === pick.id);
    if (!s) return null;
    const live = ctx.live[s.domain] ?? 0;
    return (
      <>
        <h2 className={"pr-6 text-[15px] font-medium text-nb-gray-100"}>
          {s.domain}
        </h2>
        <div className={"text-xs text-nb-gray-400"}>
          {s.l4
            ? `${s.mode.toUpperCase()} service, port ${s.listen_port}`
            : "HTTP service"}{" "}
          · cluster {s.cluster}
          {s.status ? ` · ${s.status}` : ""}
        </div>
        <KV
          rows={[
            [
              "Access",
              <>
                <Access s={s} />{" "}
                {s.access === "netbird"
                  ? `NetBird only – ${s.accessGroups.map(gname).join(", ") || "no group, so nobody"}`
                  : s.sso
                  ? `NetBird SSO${
                      s.ssoGroups.length
                        ? ` – ${s.ssoGroups.map(gname).join(", ")}`
                        : ""
                    }`
                  : s.l4
                  ? "no auth (L4)"
                  : s.password || s.pin
                  ? "password/PIN"
                  : "open – the app's own login"}
              </>,
            ],
            ...(s.l4 && s.allowedCidrs.length
              ? ([["Allowed from", s.allowedCidrs.join(", ")]] as [
                  string,
                  string,
                ][])
              : []),
            [
              "Served by",
              s.proxies.map(name).join(", ") ||
                "no proxy of this cluster known",
            ],
            ["Traffic now", live ? formatBytes(live) : "none in this window"],
          ]}
        />
        <H3>Targets</H3>
        {s.tg.map((t, i) => (
          <Row
            key={i}
            title={
              <>
                {t.path} → {t.node ? name(t.node) : t.host} :{t.port}
              </>
            }
            meta={`${t.protocol}${
              t.direct ? " · direct upstream (not through the mesh)" : ""
            }${t.preserve ? " · path kept" : ""}`}
            right={
              t.access === "bypass"
                ? "public path"
                : t.access === "block"
                ? "blocked"
                : ""
            }
          />
        ))}
        <H3>Path</H3>
        <p className={"text-xs text-nb-gray-400"}>
          {s.l4
            ? `Clients in the allowed range → proxy :${s.listen_port} → `
            : `Entry (violet): ${s.private ? "" : "public clients, plus "}every peer that sent requests to the proxy's host on :443 in this window – traffic events carry no hostnames, so that part is per proxy, not per service. Clients → proxy → `}
          routing peer of the target&apos;s network (the one the traffic shows,
          or all of them) → target. Orange moving = traffic in this window.
        </p>
      </>
    );
  }

  if (pick?.t === "pol") {
    const p = input.policies.find((x) => x.id === pick.id);
    if (!p || !ctx.policy) return null;
    const { src, dst, pairs, matching } = ctx.policy;
    const bytes = matching.reduce((t, x) => t + x.bytes, 0);
    return (
      <>
        <h2 className={"pr-6 text-[15px] font-medium text-nb-gray-100"}>
          {p.name}
        </h2>
        <div className={"text-xs text-nb-gray-400"}>
          Policy · {p.enabled ? "enabled" : "disabled"}
          {p.description ? ` · ${p.description}` : ""}
        </div>
        {p.rules.map((r, i) => (
          <KV
            key={i}
            rows={[
              [
                "Sources",
                <span key={"s"} className={"text-sky-400"}>
                  {r.sources.map(gname).join(", ") || "–"}
                </span>,
              ],
              [
                "Destinations",
                <span key={"d"} className={"text-netbird-300"}>
                  {[
                    ...r.destinations.map(gname),
                    r.dstResource
                      ? name(model.byRef[r.dstResource] ?? r.dstResource)
                      : null,
                  ]
                    .filter(Boolean)
                    .join(", ")}
                </span>,
              ],
              [
                "Allows",
                `${rulePorts(r)}${
                  r.bidirectional ? " · both ways" : " · one way"
                }`,
              ],
              ["Action", r.action],
            ]}
          />
        ))}
        <KV
          rows={[
            [
              "Peers/resources",
              `${src.size} source → ${dst.size} destination${
                pairs > 40
                  ? ` (${pairs} pairs – drawing only the traffic it carried)`
                  : ""
              }`,
            ],
            [
              "Traffic now",
              matching.length
                ? `${formatBytes(bytes)} in ${matching.length} flows match`
                : "none matching in this window",
            ],
          ]}
        />
        <H3>Matching traffic in this window</H3>
        {matching.length ? (
          [...matching]
            .sort((a, b) => b.bytes - a.bytes)
            .slice(0, 12)
            .map((x, i) => (
              <Row
                key={i}
                title={`${name(x.a)} → ${name(x.b)}`}
                meta={`${x.proto} ${x.port ?? ""}${
                  x.via ? ` · via ${name(x.via)}` : ""
                }`}
                right={formatBytes(x.bytes)}
              />
            ))
        ) : (
          <p className={"text-xs text-nb-gray-400"}>
            Matched by sources, destinations, protocol and port; kernel-mode
            peers report no rule IDs, so this is inferred.
          </p>
        )}
      </>
    );
  }

  if (pick?.t === "grp") {
    const g = groups.get(pick.id);
    if (!g) return null;
    const mem = groupNodes(model, g);
    const used = policiesUsingGroup(input.policies, g.id);
    const unshown = g.peers.length + g.resources.length - mem.length;
    return (
      <>
        <h2 className={"pr-6 text-[15px] font-medium text-nb-gray-100"}>
          {g.name}
        </h2>
        <div className={"text-xs text-nb-gray-400"}>
          Group · {g.peers.length} peers · {g.resources.length} resources
        </div>
        <GroupServiceList
          key={g.id}
          access={groupServices(ctx.services, input.groups, g.id)}
          meta={(s) =>
            `→ ${Array.from(
              new Set(s.tg.map((t) => `${t.node ? name(t.node) : t.host} :${t.port}`)),
            ).join(", ")}`
          }
          live={ctx.live}
          onPick={onPick}
        />
        <H3>Members on the map</H3>
        {mem.length ? (
          mem.map((id) => (
            <Row
              key={id}
              title={name(id)}
              meta={`${model.nodes[id].sub}${
                siteName(model.nodes[id].siteId)
                  ? ` · ${siteName(model.nodes[id].siteId)}`
                  : ""
              }`}
              onClick={
                model.nodes[id].kind === "peer" ||
                model.nodes[id].kind === "proxy"
                  ? () => onPick({ t: "peer", id })
                  : undefined
              }
            />
          ))
        ) : (
          <p className={"text-xs text-nb-gray-400"}>None.</p>
        )}
        {unshown > 0 && (
          <p className={"mt-1 text-xs text-nb-gray-400"}>
            {unshown} member(s) shown as a LAN area or not drawn.
          </p>
        )}
        <H3>Used by policies</H3>
        {used.length ? (
          used.map((p) => {
            const asSrc = p.rules.some((r) => r.sources.includes(g.id));
            const asDst = p.rules.some((r) => r.destinations.includes(g.id));
            return (
              <Row
                key={p.id}
                title={p.name}
                meta={`${asSrc ? "as source" : ""}${
                  asSrc && asDst ? " and " : ""
                }${asDst ? "as destination" : ""} · ${p.rules
                  .map(rulePorts)
                  .join(", ")}`}
                onClick={() => onPick({ t: "pol", id: p.id })}
              />
            );
          })
        ) : (
          <p className={"text-xs text-nb-gray-400"}>
            No policy uses this group.
          </p>
        )}
      </>
    );
  }

  if (pick?.t === "net") return null;

  const n: TopoNode | undefined = nodeId ? model.nodes[nodeId] : undefined;
  if (!n) return null;
  const mine = ctx.edges
    .filter((e) => e.a === n.id || e.b === n.id)
    .sort((p, q) => q.bytes - p.bytes);
  const kind =
    n.kind === "peer"
      ? n.router
        ? "Routing peer"
        : "Peer"
      : n.kind === "proxy"
      ? "Reverse proxy (hidden peer)"
      : n.kind === "res"
      ? "Network resource"
      : "Address range";
  const svcs =
    n.kind === "proxy"
      ? ctx.services.filter((s) => s.proxies.includes(n.id))
      : ctx.servicesAt.get(n.id) ?? [];
  const peerGroups =
    n.kind === "peer"
      ? input.groups.filter((g) => g.peers.includes(n.id) && g.name !== "All")
      : [];
  const peerPolicies = input.policies.filter(
    (p) =>
      p.enabled &&
      p.rules.some(
        (r) =>
          r.sources.some((x) => peerGroups.some((g) => g.id === x)) ||
          r.destinations.some((x) => peerGroups.some((g) => g.id === x)),
      ),
  );
  return (
    <>
      <h2 className={"pr-6 text-[15px] font-medium text-nb-gray-100"}>
        {n.name}
      </h2>
      <div className={"text-xs text-nb-gray-400"}>
        {kind}
        {n.online === false ? " · offline" : n.online ? " · online" : ""}
      </div>
      <H3>Why it is here</H3>
      <div
        className={cn(
          "rounded-lg border px-2.5 py-2 text-xs text-nb-gray-200",
          n.strength === "strong" && "border-green-500/30 bg-green-500/5",
          n.strength === "weak" && "border-yellow-400/40 bg-yellow-400/5",
          n.strength === "none" && "border-red-500/40 bg-red-500/5",
        )}
        data-testid={"topo-why"}
      >
        <b>{siteName(n.siteId) ?? "Not placed in a site"}</b>
        <ul className={"mt-1 list-disc pl-4"}>
          {n.why.map((w, i) => (
            <li key={i}>{w}</li>
          ))}
        </ul>
      </div>
      <KV
        rows={[
          ["Mesh / IP", n.sub],
          ...(n.conn
            ? ([
                ["Connects from", `${n.conn}${n.geo ? ` (${n.geo})` : ""}`],
              ] as [string, string][])
            : []),
          ...(n.addrs.length && n.kind !== "res"
            ? ([["LAN addresses", n.addrs.join(", ")]] as [string, string][])
            : []),
          ...(n.os ? ([["OS", n.os]] as [string, string][]) : []),
          ...(n.cluster
            ? ([["Cluster", n.cluster]] as [string, string][])
            : []),
          ...(n.alsoRes?.length
            ? ([["Also resource", n.alsoRes.map((r) => r.name).join(", ")]] as [
                string,
                string,
              ][])
            : []),
        ]}
      />
      {svcs.length > 0 && (
        <>
          <H3>{n.kind === "proxy" ? "Serves" : "Services here"}</H3>
          {svcs.map((s) => (
            <Row
              key={s.id}
              title={
                <>
                  {s.domain}
                  <Access s={s} />
                </>
              }
              meta={
                s.tg
                  .filter((t) => t.node === n.id || n.kind === "proxy")
                  .map(
                    (t) =>
                      `${n.kind === "internet" ? t.host : ""}:${t.port}${
                        t.path !== "/" ? ` ${t.path}` : ""
                      }`,
                  )
                  .slice(0, 3)
                  .join(", ") +
                (n.kind === "internet"
                  ? " · direct upstream, outside the tunnel – never in traffic data"
                  : "")
              }
              right={ctx.live[s.domain] ? formatBytes(ctx.live[s.domain]) : ""}
              onClick={() => onPick({ t: "svc", id: s.id })}
            />
          ))}
        </>
      )}
      <H3>Traffic in this window</H3>
      {mine.length ? (
        mine.map((e) => {
          const out = e.a === n.id;
          return (
            <Row
              key={e.id}
              title={`${out ? "→" : "←"} ${name(out ? e.b : e.a)}`}
              meta={`${e.ports.slice(0, 4).join(", ")}${
                e.via ? ` · via ${name(e.via)}` : ""
              }`}
              right={
                <>
                  {formatBytes(e.bytes)}
                  <div className={"text-[11px] text-nb-gray-400"}>
                    {e.conns} conn{e.drops ? ` · ${e.drops} blocked` : ""}
                  </div>
                </>
              }
            />
          );
        })
      ) : (
        <p className={"text-xs text-nb-gray-400"}>No traffic in this window.</p>
      )}
      {n.kind === "peer" && (
        <>
          <H3>Groups</H3>
          <div className={"flex flex-wrap gap-1.5"}>
            {peerGroups.length ? (
              peerGroups.map((g) => (
                <button
                  key={g.id}
                  type={"button"}
                  onClick={() => onPick({ t: "grp", id: g.id })}
                  className={
                    "rounded-md border border-nb-gray-800 bg-nb-gray-920 px-2 py-0.5 text-xs text-nb-gray-200 hover:border-green-400/50"
                  }
                >
                  {g.name}
                </button>
              ))
            ) : (
              <span className={"text-xs text-nb-gray-400"}>only All</span>
            )}
          </div>
          <H3>Policies</H3>
          {peerPolicies.length ? (
            peerPolicies.map((p) => (
              <Row
                key={p.id}
                title={p.name}
                meta={p.rules.map(rulePorts).join(", ")}
                onClick={() => onPick({ t: "pol", id: p.id })}
              />
            ))
          ) : (
            <p className={"text-xs text-nb-gray-400"}>none</p>
          )}
        </>
      )}
    </>
  );
}
