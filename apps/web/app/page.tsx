import React from "react";
import PublicNavbar from "@/components/layout/PublicNavbar";
import LandingHero from "@/components/landing/LandingHero";
import FrameworkTicker from "@/components/landing/FrameworkTicker";
import PipelineShowcase from "@/components/landing/PipelineShowcase";
import BentoIntelligence from "@/components/landing/BentoIntelligence";
import TrustMetrics from "@/components/landing/TrustMetrics";
import { LaunchBanner } from "@/components/landing/LaunchBanner";

export default function LandingIntroductionPage() {
  return (
    <main id="main-content" className="relative min-h-screen bg-[#09090b] text-zinc-100 flex flex-col selection:bg-[#4f46e5] selection:text-white overflow-x-hidden">
      {/* Crisp Architectural Grid Backdrop (No blur / No glassmorphism) */}
      <div className="pointer-events-none fixed inset-0 z-0">
        <div className="absolute inset-0 bg-[linear-gradient(to_right,#18181b_1px,transparent_1px),linear-gradient(to_bottom,#18181b_1px,transparent_1px)] bg-[size:5rem_5rem] opacity-25 [mask-image:radial-gradient(ellipse_75%_55%_at_50%_0%,#000_65%,transparent_100%)]" />
      </div>

      <PublicNavbar />

      <div className="relative z-10 mx-auto w-full max-w-[1360px] px-4 sm:px-6 lg:px-8 space-y-24 lg:space-y-32">
        {/* 1. Interactive Hero with Big Pulsating Light-Tone SVG Backdrop Logo */}
        <LandingHero />

        {/* 2. Native Stack Framework Ticker */}
        <FrameworkTicker />

        {/* 3. 4-Stage Autonomous Pipeline Showcase */}
        <PipelineShowcase />

        {/* 4. Visual-First Bento Intelligence (Diffs, Cgroups, State Machine) */}
        <BentoIntelligence />

        {/* 5. Trust Metrics & Engine Specifications */}
        <TrustMetrics />

        {/* 6. Solid Matte Launch Banner + Footer */}
        <LaunchBanner />
      </div>
    </main>
  );
}
