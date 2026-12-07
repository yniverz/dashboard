import { TrafficEvent } from "@/cloud/traffic-events/interfaces/TrafficEvent";
import { toFlow } from "./adapters";
import { TopoFlow } from "./types";

/** One SSE block: `event: traffic` + `data: [...]` lines; pings are ignored. */
export function parseSseBlock(block: string): TopoFlow[] {
  let event = "message";
  const data: string[] = [];
  for (const line of block.split("\n")) {
    if (line.startsWith(":")) continue;
    if (line.startsWith("event:")) event = line.slice(6).trim();
    else if (line.startsWith("data:")) data.push(line.slice(5).replace(/^ /, ""));
  }
  if (event !== "traffic" || !data.length) return [];
  try {
    const parsed = JSON.parse(data.join("\n"));
    const list: TrafficEvent[] = Array.isArray(parsed) ? parsed : [parsed];
    return list.map(toFlow).filter((f): f is TopoFlow => !!f);
  } catch {
    return [];
  }
}
