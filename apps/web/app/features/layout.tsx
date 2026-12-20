import React from "react";
import PublicNavbar from "@/components/layout/PublicNavbar";
import { FeatureTabs } from "@/components/marketing/FeatureTabs";
import { MarketingFooter } from "@/components/marketing/MarketingFooter";
import { CtaBand } from "@/components/marketing/CtaBand";
import { CONTAINER } from "@/components/marketing/Section";

export default function FeaturesLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  return (
    <div className="flex min-h-screen flex-col bg-canvas text-zinc-100">
      <PublicNavbar />
      <FeatureTabs />
      <main id="main-content" className={`${CONTAINER} flex-1 py-16 sm:py-20`}>
        {children}
      </main>
      <CtaBand />
      <MarketingFooter />
    </div>
  );
}
