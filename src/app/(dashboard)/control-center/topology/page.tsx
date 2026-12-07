"use client";

// [custom] Topology view of the Control Center (sites, placement, services,
// policies, live traffic). Code lives in src/modules/topology.
import { ReactFlowProvider } from "@xyflow/react";
import React from "react";
import PageContainer from "@/layouts/PageContainer";
import { TopologyPage } from "@/modules/topology/TopologyPage";

export default function ControlCenterTopology() {
  return (
    <PageContainer>
      <ReactFlowProvider>
        <div className={"relative h-full w-full overflow-hidden"}>
          <TopologyPage />
        </div>
      </ReactFlowProvider>
    </PageContainer>
  );
}
