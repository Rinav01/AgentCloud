import React from 'react';
import { render, screen, fireEvent } from '@testing-library/react';
import { describe, it, expect } from 'vitest';
import { SystemTopologyMap } from '@/components/services/SystemTopologyMap';
import { GithubHandshakeWire } from '@/components/services/GithubHandshakeWire';
import { RepositoryScannerDAG } from '@/components/services/RepositoryScannerDAG';
import { SandboxVitalsDashboard } from '@/components/services/SandboxVitalsDashboard';
import { RemediationOrbitStudio } from '@/components/services/RemediationOrbitStudio';
import { DeploymentOrchestrationView } from '@/components/services/DeploymentOrchestrationView';

describe('AgentCloud 5 Core Animated Service Modules', () => {
  it('renders SystemTopologyMap with all 9 architecture nodes and isolated container boundary', () => {
    render(<SystemTopologyMap variant="full" />);
    expect(screen.getByText('Browser UI')).toBeInTheDocument();
    expect(screen.getByText('FastAPI Server')).toBeInTheDocument();
    expect(screen.getByText('GitHub')).toBeInTheDocument();
    expect(screen.getByText('Isolated Sandbox')).toBeInTheDocument();
    expect(screen.getByText('Repo Analyzer')).toBeInTheDocument();
    expect(screen.getByText('Remediation Agent')).toBeInTheDocument();
    expect(screen.getByText('Gemini 2.5')).toBeInTheDocument();
    expect(screen.getByText('Sandbox Tester')).toBeInTheDocument();
    expect(screen.getByText('Live Container')).toBeInTheDocument();
  });

  it('renders Service 1: GithubHandshakeWire with animated wire and repository picker', () => {
    render(<GithubHandshakeWire />);
    expect(screen.getByText(/Service 01 · GitHub App Authentication/i)).toBeInTheDocument();
    expect(screen.getByText('Installation Token')).toBeInTheDocument();
    expect(screen.getByText('acme/tasktrack')).toBeInTheDocument();
  });

  it('renders Service 2: RepositoryScannerDAG and toggles between Initial Scan (58) and After Agent Fixes (94)', () => {
    render(<RepositoryScannerDAG />);
    expect(screen.getByText(/9-Stage Heuristic & AST Analyzer Pipeline/i)).toBeInTheDocument();
    expect(screen.getByText('58')).toBeInTheDocument();

    const afterBtn = screen.getByText(/After Agent Fixes \(94\)/i);
    fireEvent.click(afterBtn);
    expect(screen.getByText('94')).toBeInTheDocument();
  });

  it('renders Service 3: SandboxVitalsDashboard with live area charts, 8-stage ribbon, and 6/6 isolation shield', () => {
    render(<SandboxVitalsDashboard />);
    expect(screen.getByText('CPU Utilization')).toBeInTheDocument();
    expect(screen.getByText('Memory RSS')).toBeInTheDocument();
    expect(screen.getByText('Active Processes')).toBeInTheDocument();
    expect(screen.getByText('6/6 Enforced')).toBeInTheDocument();
  });

  it('renders Service 4: RemediationOrbitStudio with Gemini 2.5 core, 15 tool calls, and sandbox diff viewer', () => {
    render(<RemediationOrbitStudio />);
    expect(screen.getByText('Gemini 2.5')).toBeInTheDocument();
    expect(screen.getByText(/Step 15 of 15/i)).toBeInTheDocument();
    expect(screen.getByText('docker-compose.yml')).toBeInTheDocument();
  });

  it('renders Service 5: DeploymentOrchestrationView with 7-stop stage rail, waterfall, and live app card', () => {
    render(<DeploymentOrchestrationView />);
    expect(screen.getByText(/Service 05 · Orchestration & Final Deployment/i)).toBeInTheDocument();
    expect(screen.getByText('LIVE · VERIFIED IN SANDBOX')).toBeInTheDocument();
    expect(screen.getByText('https://tasktrack.apps.agentcloud.dev')).toBeInTheDocument();
  });
});

