import React from "react";
import PublicNavbar from "@/components/layout/PublicNavbar";
import LandingHero from "@/components/landing/LandingHero";
import FrameworkTicker from "@/components/landing/FrameworkTicker";
import PipelineShowcase from "@/components/landing/PipelineShowcase";
import BentoIntelligence from "@/components/landing/BentoIntelligence";
import TrustMetrics from "@/components/landing/TrustMetrics";
import FixExamples from "@/components/landing/FixExamples";
import CapabilityGrid from "@/components/landing/CapabilityGrid";
import { LaunchBanner } from "@/components/landing/LaunchBanner";
import { MarketingFooter } from "@/components/marketing/MarketingFooter";

export default function LandingIntroductionPage() {
  return (
    <div className="min-h-screen bg-canvas text-zinc-100 selection:bg-brand/40 selection:text-white">
      {/* Architectural grid backdrop, fading out below the hero */}
      <div aria-hidden="true" className="pointer-events-none fixed inset-0 z-0">
        <div className="absolute inset-0 bg-[linear-gradient(to_right,#18181b_1px,transparent_1px),linear-gradient(to_bottom,#18181b_1px,transparent_1px)] bg-[size:5rem_5rem] opacity-25 [mask-image:radial-gradient(ellipse_75%_55%_at_50%_0%,#000_65%,transparent_100%)]" />
      </div>
      <PublicNavbar />
      <main id="main-content" className="relative z-10 overflow-x-clip">
        <LandingHero />
        <FrameworkTicker />
        <PipelineShowcase />
        <FixExamples />
        <BentoIntelligence />
        <CapabilityGrid />
        <TrustMetrics />
        <LaunchBanner />
      </main>
      <div className="relative z-10">
        <MarketingFooter />
      </div>
    </div>
  );
}
