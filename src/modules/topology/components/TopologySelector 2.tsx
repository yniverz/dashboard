// Searchable selector for services, policies, groups, peers and networks.
import { Popover, PopoverContent, PopoverTrigger } from "@components/Popover";
import { cn } from "@utils/helpers";
import { ChevronDownIcon, SearchIcon, XIcon } from "lucide-react";
import * as React from "react";
import {
  filterItems,
  Pick,
  PickKind,
  SelectorItem,
} from "@/modules/topology/model/selection";
import { formatBytes } from "@/modules/topology/model/traffic";

export const KIND_LABEL: Record<PickKind, string> = {
  svc: "Service",
  pol: "Policy",
  grp: "Group",
  peer: "Peer",
  net: "Network",
};

const SECTION: Record<PickKind, string> = {
  svc: "Services",
  pol: "Policies",
  grp: "Groups",
  peer: "Peers",
  net: "Networks",
};

export const KIND_CLASS: Record<PickKind, string> = {
  svc: "text-netbird-300 border-netbird-400/40",
  pol: "text-sky-400 border-sky-400/40",
  grp: "text-green-400 border-green-400/40",
  peer: "text-nb-gray-300 border-nb-gray-700",
  net: "text-nb-gray-300 border-nb-gray-700",
};

const ORDER: PickKind[] = ["svc", "pol", "grp", "peer", "net"];

type Props = {
  items: Record<PickKind, SelectorItem[]>;
  value: Pick | null;
  label: string;
  onChange: (p: Pick | null) => void;
};

export function TopologySelector({ items, value, label, onChange }: Props) {
  const [open, setOpen] = React.useState(false);
  const [q, setQ] = React.useState("");
  const [tab, setTab] = React.useState<"all" | PickKind>("all");
  const filtered = React.useMemo(
    () => ORDER.map((k) => [k, filterItems(items[k], q)] as const),
    [items, q],
  );

  return (
    <div className={"flex items-center gap-1.5"}>
      <Popover open={open} onOpenChange={setOpen}>
        <PopoverTrigger asChild>
          <button
            type={"button"}
            data-testid={"topo-selector"}
            className={
              "flex h-[40px] min-w-[240px] max-w-[420px] items-center gap-2.5 rounded-md border border-nb-gray-800 bg-nb-gray-920 px-3 text-sm text-nb-gray-100 hover:bg-nb-gray-910"
            }
          >
            <span
              className={cn(
                "rounded border px-1.5 text-[10px] font-bold uppercase tracking-wide",
                value ? KIND_CLASS[value.t] : "text-nb-gray-400 border-nb-gray-700",
              )}
            >
              {value ? KIND_LABEL[value.t] : "View"}
            </span>
            <span className={"flex-1 truncate text-left font-medium"}>{label}</span>
            <ChevronDownIcon size={14} className={"text-nb-gray-400"} />
          </button>
        </PopoverTrigger>
        <PopoverContent
          align={"start"}
          className={"w-[440px] p-0"}
          onOpenAutoFocus={(e) => e.preventDefault()}
        >
          <div className={"flex items-center gap-2 border-b border-nb-gray-800 px-3"}>
            <SearchIcon size={14} className={"text-nb-gray-400"} />
            <input
              autoFocus
              value={q}
              onChange={(e) => setQ(e.target.value)}
              placeholder={"Search services, policies, groups, peers, networks…"}
              className={"h-10 flex-1 bg-transparent text-sm text-nb-gray-100 outline-none placeholder:text-nb-gray-500"}
              data-testid={"topo-selector-search"}
            />
          </div>
          <div className={"flex flex-wrap gap-1 px-2 pt-2"}>
            {(["all", ...ORDER] as const).map((k) => (
              <button
                key={k}
                type={"button"}
                onClick={() => setTab(k)}
                className={cn(
                  "rounded-md border px-2 py-0.5 text-[11.5px]",
                  tab === k
                    ? "border-nb-gray-700 bg-nb-gray-850 text-nb-gray-100"
                    : "border-transparent text-nb-gray-400 hover:text-nb-gray-200",
                )}
              >
                {k === "all"
                  ? "All"
                  : `${SECTION[k]} ${filtered.find(([x]) => x === k)?.[1].length ?? 0}`}
              </button>
            ))}
          </div>
          <div className={"max-h-[min(60vh,560px)] overflow-y-auto pb-2"}>
            {filtered
              .filter(([k]) => tab === "all" || tab === k)
              .map(([k, list]) =>
                !list.length ? null : (
                  <div key={k}>
                    <div className={"px-3.5 pb-1 pt-2.5 text-[10.5px] uppercase tracking-wider text-nb-gray-500"}>
                      {SECTION[k]}
                    </div>
                    {list.slice(0, tab === "all" ? 8 : 400).map((i) => (
                      <button
                        key={`${i.t}:${i.id}`}
                        type={"button"}
                        data-testid={`topo-pick-${i.t}`}
                        onClick={() => {
                          onChange({ t: i.t, id: i.id });
                          setOpen(false);
                        }}
                        className={cn(
                          "grid w-full grid-cols-[minmax(0,1fr)_auto] gap-x-2.5 px-3.5 py-1.5 text-left hover:bg-nb-gray-900",
                          value?.t === i.t && value.id === i.id && "bg-netbird-400/10 shadow-[inset_3px_0_0_var(--color-netbird-400)]",
                        )}
                      >
                        <span className={cn("truncate text-sm font-medium", i.off ? "text-nb-gray-500" : "text-nb-gray-100")}>
                          {i.title}
                          {i.tag && (
                            <span className={"ml-1.5 rounded border border-nb-gray-700 px-1 text-[9.5px] font-bold text-nb-gray-300"}>
                              {i.tag}
                            </span>
                          )}
                        </span>
                        <span className={"text-[11px] tabular-nums text-nb-gray-300"}>
                          {i.live ? formatBytes(i.live) : ""}
                        </span>
                        <span className={"col-span-2 truncate text-[11px] text-nb-gray-400"}>{i.meta}</span>
                      </button>
                    ))}
                    {tab === "all" && list.length > 8 && (
                      <button
                        type={"button"}
                        onClick={() => setTab(k)}
                        className={"px-3.5 py-1 text-[11px] text-netbird-400 hover:underline"}
                      >
                        show all {list.length} {SECTION[k].toLowerCase()} →
                      </button>
                    )}
                  </div>
                ),
              )}
            {filtered.every(([, l]) => !l.length) && (
              <p className={"px-3.5 py-3 text-sm text-nb-gray-400"}>Nothing matches.</p>
            )}
          </div>
        </PopoverContent>
      </Popover>
      {value && (
        <button
          type={"button"}
          title={"Clear selection"}
          onClick={() => onChange(null)}
          className={"flex h-[40px] w-[34px] items-center justify-center rounded-md border border-nb-gray-800 bg-nb-gray-920 text-nb-gray-400 hover:text-nb-gray-100"}
        >
          <XIcon size={14} />
        </button>
      )}
    </div>
  );
}
