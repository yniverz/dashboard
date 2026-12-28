import type { Meta } from "@storybook/nextjs-vite";
import { fireEvent, screen } from "storybook/test";
import TopologyRoute from "@/app/(dashboard)/control-center/topology/page";
import { historyApi } from "@/modules/topology/fixtures/history";
import { shiftClock } from "@/modules/topology/fixtures/history";
import { syntheticApi } from "@/modules/topology/fixtures/synthetic";
import { click, inLayout, nav, resetStorage, type Story, until } from "@/storybook/core";
import { settle } from "@/storybook/wait";

// [custom] Topology page with a synthetic account (made-up names, documentation
// address ranges) and one hour of synthetic traffic events.
const api = syntheticApi(Date.parse("2026-12-07T12:00:30Z"));
const history = historyApi(api.events, Date.parse("2026-12-07T12:00:30Z"));

const apiFixtures = {
  "GET /peers": api.peers,
  "GET /groups": api.groups,
  "GET /policies": api.policies,
  "GET /networks": api.networks,
  "GET /networks/resources": api.resources,
  "GET /networks/:id/routers": ({ path }: { path: string }) => api.routers[path.split("/")[2]] ?? [],
  "GET /reverse-proxies/services": api.services,
  "GET /topology": api.topology,
  "GET /events/network-traffic": {
    data: api.events,
    page: 1,
    page_size: api.events.length,
    total_records: api.events.length,
    total_pages: 1,
  },
  "GET /events/network-traffic/timeline": history.timeline,
  "GET /events/network-traffic/aggregate": history.aggregate,
};

const meta: Meta = {
  title: "Pages/Core/ControlCenterTopology",
  parameters: { ...nav("/control-center/topology"), api: apiFixtures },
  beforeEach: () => {
    const undoStorage = resetStorage();
    const undoClock = shiftClock(Date.parse("2026-12-07T12:00:30Z"));
    return () => {
      undoClock();
      undoStorage?.();
    };
  },
  render: inLayout(TopologyRoute),
};
export default meta;

const ready = async () => {
  await until(() => {
    if (document.querySelectorAll("[data-testid='topo-node-peer']").length < 5)
      throw new Error("no nodes yet");
    if (!document.querySelector(".topo-edge")) throw new Error("no traffic yet");
  });
  await settle(800);
};

const pick = async (search: string, kind: string) => {
  await click(screen.findByTestId("topo-selector"));
  const input = await screen.findByTestId("topo-selector-search");
  fireEvent.change(input, { target: { value: search } });
  await click(screen.findByTestId(`topo-pick-${kind}`));
  await settle(500);
};

export const Overview: Story = { play: ready };

export const ServiceSelected: Story = {
  play: async () => {
    await ready();
    await pick("app.example", "svc");
  },
};

export const PolicySelected: Story = {
  play: async () => {
    await ready();
    await pick("admins-to", "pol");
  },
};

export const GroupSelected: Story = {
  play: async () => {
    await ready();
    await pick("monitoring", "grp");
  },
};

export const GroupWithServices: Story = {
  play: async () => {
    await ready();
    await pick("admins", "grp");
    await screen.findByTestId("topo-group-services");
  },
};

export const PeerWhyItIsHere: Story = {
  play: async () => {
    await ready();
    const node = document.querySelector("[data-node-id='p-alex-phone']");
    if (node) await click(node);
    await screen.findByTestId("topo-why");
  },
};

export const WithoutTraffic: Story = {
  parameters: {
    api: {
      ...apiFixtures,
      "GET /events/network-traffic": { data: [], page: 1, page_size: 0, total_records: 0, total_pages: 0 },
      "GET /topology": [],
    },
  },
  play: async () => {
    await until(() => {
      if (!document.querySelector("[data-testid='topo-summary']")) throw new Error("not yet");
    });
  },
};
