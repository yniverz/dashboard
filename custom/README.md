# Modified NetBird dashboard

This repository is a fork of [netbirdio/dashboard](https://github.com/netbirdio/dashboard).
The branch `custom` is an upstream release tag plus a few commits marked `[custom]`.
The image built from it is a drop-in replacement for `netbirdio/dashboard:<same version>`
(static files served by nginx, same environment variables) in both directions.

It is meant for a self-hosted management server that is modified as well
([yniverz/netbird](https://github.com/yniverz/netbird)): that server stores traffic
events and serves the endpoints below. Against a stock server the dashboard still works;
the new parts just stay empty.

## What is modified

Changes relative to the upstream release tag (first modified 2026-12-07):

| Path | Change |
|---|---|
| `src/cloud/cloud-hooks/useIsFeatureLocked.tsx` | `TRAFFIC_EVENTS` is an open-source feature: the Traffic Events page and settings are unlocked on self-hosted deployments (1 line) |
| `src/interfaces/Account.ts` | New optional `settings.extra` fields: `network_traffic_interval_seconds`, `network_traffic_icmp_until`, `network_traffic_dns_enabled`, `network_traffic_exit_node_enabled`, `network_traffic_retention_days`, `network_traffic_rollup_days` |
| `src/cloud/traffic-events/TrafficEventSetting.tsx` | Self-hosted: retention text points to the setting; renders the collection settings below the group selector (2 spots + imports) |
| `src/cloud/traffic-events/custom/` | Collection settings (report interval, ICMP storage window, retention, hourly summaries, DNS and exit-node collection) + helpers and tests (new) |
| `src/modules/control-center/header/FlowSelector.tsx` | One more view, **Topology**, that navigates to its own page (not part of `FlowView`, so the Control Center canvas and assistant are untouched) |
| `src/app/(dashboard)/control-center/topology/` | Route of the Topology page, its layout (title) and Storybook stories (new) |
| `src/app/(dashboard)/settings/TrafficEventsSettings.stories.tsx` | Story of the collection settings (new) |
| `src/modules/topology/` | The Topology page (new, see below) |
| `src/modules/reverse-proxy/targets/custom/` | Backend path of a reverse proxy target: rules (same as the server's), example text, tests (new) |
| `src/modules/reverse-proxy/targets/ReverseProxyTargetModal.tsx`, `useReverseProxyTargetOptions.ts`, `src/contexts/ReverseProxiesProvider.tsx`, `src/interfaces/ReverseProxy.ts`, `src/modules/assistant/lib/profiles.ts` | Field "Backend Path", its check, shown in the destination column (spots marked `[custom]`); needs the server fork's `backend_path` |
| `custom/`, `.github/workflows/custom-dashboard-image.yml` | This document and the image build (new) |

`git diff v<upstream version> custom` shows everything; `grep -rn "\[custom\]" src` lists the
spots inside upstream files.

## API used beyond upstream

Contract with the modified management server (kept in sync on both sides):

- `GET /api/events/network-traffic` – the existing (cloud-only upstream) endpoint, used by the
  stock Traffic Events page and by the Topology replay (last hour, all pages).
- `GET /api/events/network-traffic/stream` – Server-Sent Events, `event: traffic` with a JSON
  array of traffic events per stored batch, `: ping` keep-alives. Read with `fetch` (the bearer
  token must be sent, `EventSource` can't; the dashboard's fetch helper always sends
  `Accept: application/json`). A response that is not `text/event-stream` (or a 404) means
  "not supported": the page then refreshes the history every minute.
- `GET /api/topology` – `{"proxy_peers":[{id, name, ip, cluster, connection_ip, country_code,
  city_name, network_addresses, connected}]}`: the hidden reverse-proxy peers. Optional.
- Account settings `settings.extra.network_traffic_*` as listed above.

## Topology page (`/control-center/topology`)

Built only from NetBird data, no hand-made placement:

- **Sites** = NetBird networks; their subnet resources are the site's LAN, host resources are
  drawn inside it.
- **Placement**, each with a "why it is here" explanation (`model/placement.ts`):
  1. a routing peer of network N is in site N;
  2. a connection IP inside one of N's subnet resources puts a peer into N (and "inside
     resource X" when that IP is a host resource of N);
  3. the same public connection IP as N's routing peers puts it into N – strong with a LAN
     address in N's subnets, weak (amber) without;
  4. reverse-proxy peers only: a private connection IP inside exactly one peer's own range =
     same host as that peer.
  Everything else is "Not in a site" (with geo). A host resource with a peer's own LAN address
  is merged into that peer.
- **Selector** (searchable): services, policies, groups, peers, networks.
  Service = entry (public / peers sending to the proxy's host on :443) → proxy → routing peer
  (the one the traffic shows, else all routing peers of the target's site) → target; L4
  services start at the site of their allowed range. Policy = sources blue, destinations
  orange, pairs drawn through routing peers for LAN destinations (only the matching traffic
  when there are more than 40 pairs); traffic is matched by the reporter's rule ID when given,
  else by groups (a host inside a destination subnet resource counts), protocol and port.
  Group = members highlighted + the services it can open (cards and chips marked; NetBird-only
  services by the peer's groups, SSO by the user's groups; services open to every signed-in user
  or to everyone are listed folded) + the policies using it.
- **Traffic**: edges between nodes for the selected two-minute window, width = bytes, dash
  speed = connections, red = only drops; traffic a routing peer forwarded to a non-peer is
  drawn through it. "Quiet group" greys out traffic whose sources are all in that group.
  Live follows the newest minute (stream, or a refresh every minute); the time strip replays
  older windows: swipe sideways or drag to move, swipe up/down or pinch to zoom at the cursor.

Code: `model/` = pure functions with unit tests (`model/model.test.ts`, synthetic account in
`fixtures/synthetic.ts`), `components/` = React Flow nodes/edges, selector, details panel,
`TopologyView.tsx` = the canvas (data as props), `TopologyPage.tsx` + `useTopologyData.ts` =
API wiring. Layout is a deterministic packing of site frames (no stored positions).

## Look at it locally

```bash
npm ci
npx storybook dev -p 6006
```

Stories `Pages/Core/ControlCenterTopology` (synthetic account and traffic) and
`Pages/Core/Settings/TrafficEvents`. Unit tests: `npx vitest run src/modules/topology src/cloud/traffic-events`.

## Build

Push a tag on a commit that is based on the upstream tag `v<upstream version>`:

```bash
git tag custom-2.100.0-1            # release: :2.100.0-1 and the moving :2.100.0
git tag custom-2.100.0-topo.1       # trial:   :2.100.0-topo.1 only
git push origin custom <tag>
```

The workflow checks the base, runs the unit tests, builds the static export with the same
IronRDP release as upstream, builds `docker/Dockerfile` for linux/amd64, smoke-tests it and
pushes `ghcr.io/<owner>/dashboard:<tag without "custom-">`. The dashboard reports the plain
upstream version (`v<upstream version>`).

All upstream workflows are disabled in this fork (`gh workflow list --all`); `build_and_push.yml`
would otherwise run on every tag. Never push upstream-style `v*` tags or a `main` branch here.

## Moving to a new upstream release

```bash
git fetch upstream --tags
git rebase --onto v2.101.0 v2.100.0 custom     # old base -> new base
grep -rn "\[custom\]" src                      # hook spots still in place (see the table)
npx vitest run && npx tsc --noEmit -p .        # (asset-module errors without a prior build are expected)
npx storybook dev -p 6006                      # look at the Topology + Settings stories
git tag custom-2.101.0-1
git push --force-with-lease origin custom
git push origin custom-2.101.0-1
```

Conflicts can only come from the files in the table; `FlowSelector.tsx` and
`TrafficEventSetting.tsx` are the likely ones. After a rebase, check that new upstream
workflows are disabled too.

## License

Upstream licensing is unchanged (BSD-3-Clause, see `LICENSE`).
