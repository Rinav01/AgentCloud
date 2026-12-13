'use client';

import React, { useState } from 'react';
import Link from 'next/link';
import {
  Activity,
  ArrowRight,
  Bot,
  ChevronRight,
  FileCode2,
  KeyRound,
  Layers,
  Play,
  Rocket,
  Sparkles,
  X,
} from 'lucide-react';
import { Navbar } from '@/components/layout/Navbar';
import {
  ServiceSimProvider,
  useServiceSim,
  GUIDED_TOUR_STEPS,
  emitServicePacket,
  type ServiceTabId,
} from '@/lib/services/serviceSimStore';
import { SystemTopologyMap } from '@/components/services/SystemTopologyMap';
import { GithubHandshakeWire } from '@/components/services/GithubHandshakeWire';
import { RepositoryScannerDAG } from '@/components/services/RepositoryScannerDAG';
import { SandboxVitalsDashboard } from '@/components/services/SandboxVitalsDashboard';
import { RemediationOrbitStudio } from '@/components/services/RemediationOrbitStudio';
import { DeploymentOrchestrationView } from '@/components/services/DeploymentOrchestrationView';
import { TabPanel, useFlipShared } from '@/lib/motion-engine';

const SERVICE_TABS: {
  id: ServiceTabId;
  num: string;
  label: string;
  sub: string;
  icon: React.ComponentType<{ className?: string }>;
}[] = [
  {
    id: 'overview',
    num: '00',
    label: 'Architecture Map',
    sub: 'All 5 Services & Packet Bus',
    icon: Layers,
  },
  {
    id: 'github',
    num: '01',
    label: 'GitHub App Auth',
    sub: 'RS256 JWT Handshake',
    icon: KeyRound,
  },
  {
    id: 'scanner',
    num: '02',
    label: 'Repository Scanner',
    sub: '9-Stage AST & Sunburst',
    icon: FileCode2,
  },
  {
    id: 'sandbox',
    num: '03',
    label: 'Sandbox Tester',
    sub: '6-Point Shield & Vitals',
    icon: Activity,
  },
  {
    id: 'remediation',
    num: '04',
    label: 'Remediation Agent',
    sub: '9-Tool Gemini Orbit',
    icon: Bot,
  },
  {
    id: 'deployment',
    num: '05',
    label: 'Orchestration & Deploy',
    sub: '7-Gate Rail & Live App',
    icon: Rocket,
  },
];

function ServicesWorkbenchInner() {
  const {
    activeTab,
    setActiveTab,
    githubConnected,
    setGithubConnected,
    selectedRepo,
    setSelectedRepo,
    remediated,
    guidedStep,
    startGuidedTour,
    stopGuidedTour,
    nextGuidedStep,
  } = useServiceSim();
  const serviceTabFlip = useFlipShared(activeTab);

  const [showStripMap, setShowStripMap] = useState(true);

  const currentTour = guidedStep >= 0 ? GUIDED_TOUR_STEPS[guidedStep] : null;

  return (
    <div className="min-h-screen bg-[#09090b] text-zinc-100">
      <Navbar />

      <main id="main-content" className="mx-auto max-w-[1440px] px-4 sm:px-8 py-8 space-y-6">
        {/* Top Command Header */}
        <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-4 rounded-md border border-zinc-800 bg-[#121215] p-6">
          <div className="space-y-1.5">
            <div className="inline-flex items-center gap-2 rounded border border-zinc-800 bg-[#09090b] px-2.5 py-1 text-[11px] font-mono uppercase tracking-wider text-emerald-400">
              <span className="h-2 w-2 rounded-full bg-emerald-400 animate-pulse" />
              Interactive Service Mapping &amp; Telemetry Workbench
            </div>
            <h1 className="text-2xl sm:text-3xl font-semibold tracking-tight text-zinc-100">
              AgentCloud Core Services Architecture
            </h1>
            <p className="text-sm text-zinc-400 max-w-3xl">
              Inspect how repositories flow through GitHub App JWT authentication, deterministic 9-stage AST scanning, Gemini 2.5 autonomous remediation, kernel-isolated sandbox testing, and final container promotion.
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2.5 shrink-0">
            {activeTab !== 'overview' && (
              <button
                type="button"
                onClick={() => setShowStripMap((v) => !v)}
                className="rounded-md border border-zinc-800 bg-[#09090b] hover:bg-zinc-900 px-3 py-2 text-xs font-mono text-zinc-300 transition-colors cursor-pointer"
              >
                {showStripMap ? 'Hide Topology Strip' : 'Show Topology Strip'}
              </button>
            )}

            <button
              type="button"
              onClick={guidedStep >= 0 ? stopGuidedTour : startGuidedTour}
              className="inline-flex items-center gap-2 rounded-md bg-zinc-100 hover:bg-white px-4 py-2 text-xs font-mono font-semibold text-zinc-950 transition-colors cursor-pointer"
            >
              <Play className="h-3.5 w-3.5" />
              {guidedStep >= 0 ? 'Stop Guided Demo' : 'Play 5-Service Guided Tour'}
            </button>
          </div>
        </div>

        {/* Guided Presentation Banner (if active) */}
        {currentTour && (
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 rounded-md border border-emerald-500/40 bg-emerald-500/[0.07] p-4">
            <div className="space-y-1">
              <div className="flex items-center gap-2 text-xs font-mono uppercase text-emerald-400 font-semibold">
                <Sparkles className="h-3.5 w-3.5" />
                {currentTour.title}
              </div>
              <p className="text-xs text-zinc-200">{currentTour.caption}</p>
            </div>
            <div className="flex items-center gap-2 shrink-0">
              <button
                type="button"
                onClick={nextGuidedStep}
                className="inline-flex items-center gap-1 rounded border border-emerald-500/40 bg-emerald-500/20 hover:bg-emerald-500/30 px-3 py-1.5 text-xs font-mono text-emerald-200 cursor-pointer"
              >
                Next Service
                <ChevronRight className="h-3.5 w-3.5" />
              </button>
              <button
                type="button"
                onClick={stopGuidedTour}
                className="rounded border border-zinc-700 bg-zinc-900 p-1.5 text-zinc-400 hover:text-zinc-200 cursor-pointer"
                aria-label="Close guided tour"
              >
                <X className="h-3.5 w-3.5" />
              </button>
            </div>
          </div>
        )}

        {/* Service Navigation Tabs */}
        <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-2.5">
          {SERVICE_TABS.map((tab) => {
            const Icon = tab.icon;
            const isActive = activeTab === tab.id;
            return (
              <button
                key={tab.id}
                ref={serviceTabFlip.registerItem(tab.id)}
                type="button"
                onClick={() => {
                  setActiveTab(tab.id);
                  emitServicePacket(
                    ['web', 'api'],
                    tab.id === 'github'
                      ? 'github'
                      : tab.id === 'scanner'
                      ? 'analyzer'
                      : tab.id === 'remediation'
                      ? 'agent'
                      : tab.id === 'sandbox'
                      ? 'sandbox'
                      : 'deploy',
                    `Switched to ${tab.label}`
                  );
                }}
                className={`relative text-left rounded-md border p-3.5 transition-colors cursor-pointer flex flex-col justify-between ${
                  isActive
                    ? 'border-transparent bg-transparent'
                    : 'border-zinc-800 bg-[#121215] hover:border-zinc-700'
                }`}
              >
                {isActive && (
                  <span
                    ref={serviceTabFlip.indicatorRef}
                    aria-hidden="true"
                    className="pointer-events-none absolute inset-0 rounded-md border border-zinc-200 bg-zinc-900/90 shadow-sm"
                  />
                )}
                <div className="relative z-10 flex h-full w-full flex-col justify-between">
                  <div className="flex items-center justify-between mb-2">
                    <span className="text-[10px] font-mono text-zinc-400">
                      SERVICE {tab.num}
                    </span>
                    <Icon
                      className={`h-4 w-4 ${
                        isActive ? 'text-emerald-400' : 'text-zinc-400'
                      }`}
                    />
                  </div>
                  <div>
                    <div className="text-xs font-semibold text-zinc-100">
                      {tab.label}
                    </div>
                    <div className="text-[10px] font-mono text-zinc-400 mt-0.5 truncate">
                      {tab.sub}
                    </div>
                  </div>
                </div>
              </button>
            );
          })}
        </div>

        {/* Persistent Compact System Topology Strip (when viewing a specific service tab) */}
        {activeTab !== 'overview' && showStripMap && (
          <SystemTopologyMap
            variant="strip"
            onSelectService={(tab) => setActiveTab(tab)}
          />
        )}

        {/* Active Service Tab View */}
        <TabPanel panelKey={activeTab}>
          {activeTab === 'overview' && (
          <div className="space-y-6">
            <SystemTopologyMap
              variant="full"
              onSelectService={(tab) => setActiveTab(tab)}
            />

            {/* 5 Service Summary Cards */}
            <div className="grid grid-cols-1 md:grid-cols-5 gap-4">
              {SERVICE_TABS.slice(1).map((svc) => {
                const Icon = svc.icon;
                return (
                  <div
                    key={svc.id}
                    onClick={() => setActiveTab(svc.id)}
                    className="rounded-md border border-zinc-800 bg-[#121215] hover:border-zinc-700 p-4 flex flex-col justify-between cursor-pointer transition-all group"
                  >
                    <div>
                      <div className="flex items-center justify-between mb-3">
                        <span className="rounded border border-zinc-800 bg-[#09090b] px-2 py-0.5 text-[10px] font-mono text-zinc-400">
                          SERVICE {svc.num}
                        </span>
                        <Icon className="h-4 w-4 text-emerald-400" />
                      </div>
                      <h3 className="text-sm font-semibold text-zinc-100">
                        {svc.label}
                      </h3>
                      <p className="text-xs text-zinc-400 mt-1">{svc.sub}</p>
                    </div>

                    <div className="mt-4 pt-3 border-t border-zinc-800/80 flex items-center justify-between text-[11px] font-mono text-zinc-300 group-hover:text-emerald-400">
                      <span>Open Interactive View</span>
                      <ArrowRight className="h-3.5 w-3.5" />
                    </div>
                  </div>
                );
              })}
            </div>

            {/* Direct Links to Project Pages Where These Services Live */}
            <div className="rounded-md border border-zinc-800 bg-[#121215] p-5 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
              <div>
                <div className="text-xs font-mono uppercase text-zinc-400">
                  Integrated Project Routes
                </div>
                <div className="text-sm font-semibold text-zinc-100 mt-0.5">
                  All 5 animated service modules are also embedded directly inside your Project Workspaces
                </div>
              </div>
              <div className="flex flex-wrap items-center gap-2">
                <Link
                  href="/projects/new"
                  className="rounded border border-zinc-700 bg-zinc-900 hover:bg-zinc-800 px-3 py-1.5 text-xs font-mono text-zinc-200"
                >
                  /projects/new (Connect &amp; Select Repo)
                </Link>
                <Link
                  href="/projects"
                  className="rounded border border-zinc-700 bg-zinc-900 hover:bg-zinc-800 px-3 py-1.5 text-xs font-mono text-zinc-200"
                >
                  /projects (Active Workspaces &amp; Monitor)
                </Link>
              </div>
            </div>
          </div>
        )}

        {activeTab === 'github' && (
          <GithubHandshakeWire
            connected={githubConnected}
            onToggleConnect={setGithubConnected}
            selectedRepoUrl={selectedRepo.html_url}
            onSelectRepo={setSelectedRepo}
          />
        )}

        {activeTab === 'scanner' && (
          <RepositoryScannerDAG initialRemediated={remediated} />
        )}

        {activeTab === 'sandbox' && <SandboxVitalsDashboard />}

        {activeTab === 'remediation' && <RemediationOrbitStudio />}

          {activeTab === 'deployment' && <DeploymentOrchestrationView />}
        </TabPanel>
      </main>
    </div>
  );
}

export default function ServicesPage() {
  return (
    <ServiceSimProvider>
      <ServicesWorkbenchInner />
    </ServiceSimProvider>
  );
}

