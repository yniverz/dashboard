import type { Meta } from "@storybook/nextjs-vite";
import SettingsPage from "@/app/(dashboard)/settings/page";
import { inLayout, nav, resetStorage, type Story, text } from "@/storybook/core";
import { account } from "@/storybook/fixtures";

// [custom] Settings › Networks with the traffic event collection settings of
// the self-hosted receiver (interval, ICMP window, retention, DNS, exit nodes).
const withTraffic = {
  ...account,
  settings: {
    ...account.settings,
    extra: {
      ...account.settings.extra,
      network_traffic_logs_enabled: true,
      network_traffic_interval_seconds: 60,
      network_traffic_icmp_until: "2099-01-01T12:00:00Z",
      network_traffic_retention_days: 7,
      network_traffic_rollup_days: 365,
      network_traffic_dns_enabled: false,
      network_traffic_exit_node_enabled: false,
    },
  },
};

const meta: Meta = {
  title: "Pages/Core/Settings/TrafficEvents",
  parameters: {
    ...nav("/settings", { tab: "networks" }),
    api: { "GET /accounts": [withTraffic], "GET /accounts/:id": withTraffic },
  },
  beforeEach: resetStorage,
  render: inLayout(SettingsPage),
};
export default meta;

export const CollectionSettings: Story = {
  play: async () => {
    await text("Report Interval");
    document.querySelector("[data-testid='traffic-interval']")?.scrollIntoView({ block: "center" });
  },
};
