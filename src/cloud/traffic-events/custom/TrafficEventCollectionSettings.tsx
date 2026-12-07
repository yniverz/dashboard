// [custom] Collection settings for the self-hosted traffic event receiver:
// report interval, ICMP window, DNS and exit-node collection, retention.
// All values live in `account.settings.extra` and are persisted by the
// modified management server.
import FancyToggleSwitch from "@components/FancyToggleSwitch";
import HelpText from "@components/HelpText";
import { Label } from "@components/Label";
import { notify } from "@components/Notification";
import { SelectDropdown } from "@components/select/SelectDropdown";
import { useApiCall } from "@utils/api";
import dayjs from "dayjs";
import * as React from "react";
import { useState } from "react";
import { useSWRConfig } from "swr";
import { usePermissions } from "@/contexts/PermissionsProvider";
import { Account } from "@/interfaces/Account";
import {
  choicesWith,
  formatDays,
  formatSeconds,
  ICMP_CHOICE_LABELS,
  IcmpChoice,
  icmpState,
  icmpUntilFromChoice,
  INTERVAL_CHOICES,
  normalizeInterval,
  RETENTION_CHOICES,
  RETENTION_DEFAULT,
  ROLLUP_CHOICES,
  ROLLUP_DEFAULT,
} from "./trafficSettings";

type Extra = Account["settings"]["extra"];

type Props = {
  account: Account;
};

export const TrafficEventCollectionSettings = ({ account }: Props) => {
  const { permission } = usePermissions();
  const { mutate } = useSWRConfig();
  const saveRequest = useApiCall<Account>("/accounts/" + account.id);
  const extra = account.settings?.extra;
  const canEdit = !!permission.settings.update;

  const [interval, setIntervalValue] = useState(
    normalizeInterval(extra?.network_traffic_interval_seconds),
  );
  const [icmpUntil, setIcmpUntil] = useState(
    extra?.network_traffic_icmp_until ?? "",
  );
  const [dns, setDns] = useState(!!extra?.network_traffic_dns_enabled);
  const [exitNode, setExitNode] = useState(
    !!extra?.network_traffic_exit_node_enabled,
  );
  const [retention, setRetention] = useState(
    extra?.network_traffic_retention_days ?? RETENTION_DEFAULT,
  );
  const [rollup, setRollup] = useState(
    extra?.network_traffic_rollup_days ?? ROLLUP_DEFAULT,
  );

  const save = (
    patch: Partial<Extra>,
    what: string,
    onDone: () => void,
  ) =>
    notify({
      title: "Traffic Events",
      description: `${what} updated.`,
      loadingMessage: `Updating ${what.toLowerCase()}...`,
      promise: saveRequest
        .put({
          id: account.id,
          settings: {
            ...account.settings,
            extra: { ...account.settings?.extra, ...patch },
          },
        })
        .then(() => {
          onDone();
          mutate("/accounts");
        }),
    });

  const icmp = icmpState(icmpUntil, new Date());
  const icmpValue: IcmpChoice | "current" =
    icmp.kind === "off" ? "off" : icmp.kind === "forever" ? "forever" : "current";
  const icmpOptions = [
    ...(icmp.kind === "until"
      ? [
          {
            value: "current",
            label: `Until ${dayjs(icmp.until).format("D MMM, HH:mm")}`,
          },
        ]
      : []),
    ...(Object.keys(ICMP_CHOICE_LABELS) as IcmpChoice[]).map((k) => ({
      value: k,
      label: ICMP_CHOICE_LABELS[k],
    })),
  ];

  return (
    <div className={"flex flex-col gap-5 mt-2"}>
      <div className={"grid grid-cols-1 md:grid-cols-2 gap-5"}>
        <div>
          <Label>Report Interval</Label>
          <HelpText className={"mb-3"}>
            How often peers send their traffic events. Peers pick up a new
            interval on their next sync.
          </HelpText>
          <SelectDropdown
            value={String(interval)}
            disabled={!canEdit}
            data-testid="traffic-interval"
            onChange={(v) => {
              const n = Number(v);
              save(
                { network_traffic_interval_seconds: n },
                "Report interval",
                () => setIntervalValue(n),
              );
            }}
            options={choicesWith(INTERVAL_CHOICES, interval).map((s) => ({
              value: String(s),
              label: `Every ${formatSeconds(s)}`,
            }))}
          />
        </div>
        <div>
          <Label>Store ICMP</Label>
          <HelpText className={"mb-3"}>
            Pings are most of the traffic. Store them only while you need
            them; the time window ends by itself.
          </HelpText>
          <SelectDropdown
            value={icmpValue}
            disabled={!canEdit}
            data-testid="traffic-icmp"
            onChange={(v) => {
              if (v === "current") return;
              const until = icmpUntilFromChoice(v as IcmpChoice, new Date());
              save({ network_traffic_icmp_until: until }, "ICMP storage", () =>
                setIcmpUntil(until),
              );
            }}
            options={icmpOptions}
          />
        </div>
        <div>
          <Label>Keep Events</Label>
          <HelpText className={"mb-3"}>
            Every event is kept for this long.
          </HelpText>
          <SelectDropdown
            value={String(retention)}
            disabled={!canEdit}
            data-testid="traffic-retention"
            onChange={(v) => {
              const n = Number(v);
              save({ network_traffic_retention_days: n }, "Retention", () =>
                setRetention(n),
              );
            }}
            options={choicesWith(RETENTION_CHOICES, retention).map((d) => ({
              value: String(d),
              label: formatDays(d),
            }))}
          />
        </div>
        <div>
          <Label>Keep Hourly Summaries</Label>
          <HelpText className={"mb-3"}>
            Hourly totals per connection, kept after the events are gone.
          </HelpText>
          <SelectDropdown
            value={String(rollup)}
            disabled={!canEdit}
            data-testid="traffic-rollup"
            onChange={(v) => {
              const n = Number(v);
              save({ network_traffic_rollup_days: n }, "Summary retention", () =>
                setRollup(n),
              );
            }}
            options={choicesWith(ROLLUP_CHOICES, rollup).map((d) => ({
              value: String(d),
              label: formatDays(d),
            }))}
          />
        </div>
      </div>
      <FancyToggleSwitch
        variant={"blank"}
        value={dns}
        disabled={!canEdit}
        data-testid="traffic-dns"
        onChange={(v) =>
          save({ network_traffic_dns_enabled: v }, "DNS collection", () =>
            setDns(v),
          )
        }
        label={<>Collect DNS Traffic</>}
        helpText={
          <>Also report queries to NetBird&apos;s DNS resolver on the peers.</>
        }
      />
      <FancyToggleSwitch
        variant={"blank"}
        value={exitNode}
        disabled={!canEdit}
        data-testid="traffic-exit-node"
        onChange={(v) =>
          save(
            { network_traffic_exit_node_enabled: v },
            "Exit node collection",
            () => setExitNode(v),
          )
        }
        label={<>Collect Exit Node Traffic</>}
        helpText={
          <>
            Also report internet traffic that peers send through an exit node.
          </>
        }
      />
    </div>
  );
};
