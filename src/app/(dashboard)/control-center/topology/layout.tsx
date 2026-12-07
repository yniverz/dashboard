import { globalMetaTitle } from "@utils/meta";
import type { Metadata } from "next";
import React from "react";

export const metadata: Metadata = {
  title: `Topology - ${globalMetaTitle}`,
};

export default function TopologyLayout({ children }: { children: React.ReactNode }) {
  return children;
}
