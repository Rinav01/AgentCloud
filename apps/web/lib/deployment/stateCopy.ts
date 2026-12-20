import { DeploymentState } from "@/lib/api/types";

export type StageVisualScene =
  | "ast-scan"
  | "secrets-vault"
  | "sandbox-enclave"
  | "ai-remediation"
  | "gatekeeper-seal"
  | "live-ingress"
  | "fault-diagnostic";

export type PrimaryActionKind =
  | "open-live"
  | "configure-secrets"
  | "review-gate"
  | "view-fixes"
  | "view-logs"
  | "retry";

export interface DeploymentStateDescriptor {
  stageIndex: 1 | 2 | 3 | 4;
  stepLabel: string;
  progressPct: number;
  headline: string;
  explanation: string;
  badgeLabel: string;
  accent: "blue" | "indigo" | "emerald" | "rose";
  scene: StageVisualScene;
  isTerminal: boolean;
  isActionRequired: boolean;
  primaryAction?: {
    kind: PrimaryActionKind;
    label: string;
    hrefSuffix?: string;
  };
}

const STATE_MAP: Record<DeploymentState, DeploymentStateDescriptor> = {
  QUEUED: {
    stageIndex: 1,
    stepLabel: "Step 1 of 4 · Repository Discovery",
    progressPct: 8,
    headline: "Preparing your deployment workspace",
    explanation:
      "Your repository is queued for isolated checkout and static syntax analysis. No manual action is required.",
    badgeLabel: "Queued",
    accent: "blue",
    scene: "ast-scan",
    isTerminal: false,
    isActionRequired: false,
    primaryAction: {
      kind: "view-logs",
      label: "Watch Live Pipeline",
      hrefSuffix: "/deploy",
    },
  },
  REPOSITORIES_UPLOADED: {
    stageIndex: 1,
    stepLabel: "Step 1 of 4 · Repository Discovery",
    progressPct: 10,
    headline: "Preparing your deployment workspace",
    explanation:
      "Your repository snapshot is registered and queued for isolated checkout and static analysis.",
    badgeLabel: "Queued",
    accent: "blue",
    scene: "ast-scan",
    isTerminal: false,
    isActionRequired: false,
    primaryAction: {
      kind: "view-logs",
      label: "Watch Live Pipeline",
      hrefSuffix: "/deploy",
    },
  },
  CLONING: {
    stageIndex: 1,
    stepLabel: "Step 1 of 4 · Repository Discovery",
    progressPct: 16,
    headline: "Checking out your Git repository",
    explanation:
      "Fetching the target branch and commit snapshot into a clean, network-isolated workspace.",
    badgeLabel: "Fetching Repo",
    accent: "blue",
    scene: "ast-scan",
    isTerminal: false,
    isActionRequired: false,
    primaryAction: {
      kind: "view-logs",
      label: "View Build Stream",
      hrefSuffix: "/deploy",
    },
  },
  INSTALLING: {
    stageIndex: 1,
    stepLabel: "Step 1 of 4 · Repository Discovery",
    progressPct: 24,
    headline: "Resolving project manifests & build plan",
    explanation:
      "Inspecting package manifests so dependencies install cleanly inside the container build layer.",
    badgeLabel: "Manifest Check",
    accent: "blue",
    scene: "ast-scan",
    isTerminal: false,
    isActionRequired: false,
  },
  SCANNING: {
    stageIndex: 1,
    stepLabel: "Step 1 of 4 · Repository Discovery",
    progressPct: 30,
    headline: "Scanning framework, ports & readiness checklist",
    explanation:
      "Statically parsing your codebase AST to detect frameworks, entrypoints, databases, and required app secrets without executing untrusted code.",
    badgeLabel: "AST Scanning",
    accent: "blue",
    scene: "ast-scan",
    isTerminal: false,
    isActionRequired: false,
  },
  SCAN_COMPLETED: {
    stageIndex: 2,
    stepLabel: "Step 2 of 4 · Isolated Sandbox Build",
    progressPct: 38,
    headline: "Readiness scan complete — preparing container build",
    explanation:
      "Your stack and entrypoints were identified. Moving into an isolated Docker sandbox to build and verify the service.",
    badgeLabel: "Scan Complete",
    accent: "blue",
    scene: "ast-scan",
    isTerminal: false,
    isActionRequired: false,
  },
  AWAITING_SECRETS: {
    stageIndex: 2,
    stepLabel: "Action Needed · Encrypted App Secrets",
    progressPct: 42,
    headline: "Paused: Add your required application secrets",
    explanation:
      "Your app references external environment variables. Provide them once—values are encrypted with AES-256-GCM and deployment resumes automatically.",
    badgeLabel: "Needs Secrets",
    accent: "indigo",
    scene: "secrets-vault",
    isTerminal: false,
    isActionRequired: true,
    primaryAction: {
      kind: "configure-secrets",
      label: "Configure App Secrets",
      hrefSuffix: "#guided-secrets",
    },
  },
  CONFIGURATION_READY: {
    stageIndex: 2,
    stepLabel: "Step 2 of 4 · Isolated Sandbox Build",
    progressPct: 48,
    headline: "Configuration sealed — launching isolated sandbox",
    explanation:
      "Dockerfile, runtime network rules, and encrypted environment bindings are ready for container build.",
    badgeLabel: "Config Ready",
    accent: "blue",
    scene: "sandbox-enclave",
    isTerminal: false,
    isActionRequired: false,
  },
  SANDBOX_PROVISIONING: {
    stageIndex: 2,
    stepLabel: "Step 2 of 4 · Isolated Sandbox Build",
    progressPct: 54,
    headline: "Provisioning isolated 512 MB cgroup sandbox",
    explanation:
      "Allocating a locked container enclave and any required companion database before building your image.",
    badgeLabel: "Provisioning",
    accent: "blue",
    scene: "sandbox-enclave",
    isTerminal: false,
    isActionRequired: false,
  },
  BUILDING: {
    stageIndex: 2,
    stepLabel: "Step 2 of 4 · Isolated Sandbox Build",
    progressPct: 64,
    headline: "Building your container image & installing packages",
    explanation:
      "Compiling layers and installing dependencies inside the sandbox enclave. Live build output streams below.",
    badgeLabel: "Building Image",
    accent: "blue",
    scene: "sandbox-enclave",
    isTerminal: false,
    isActionRequired: false,
    primaryAction: {
      kind: "view-logs",
      label: "Open Build Console",
      hrefSuffix: "/deploy",
    },
  },
  TESTING: {
    stageIndex: 2,
    stepLabel: "Step 2 of 4 · Isolated Sandbox Build",
    progressPct: 74,
    headline: "Running container smoke tests & HTTP health probes",
    explanation:
      "Booting your container inside the sandbox and verifying real HTTP 2xx responses before allowing production traffic.",
    badgeLabel: "Testing Health",
    accent: "blue",
    scene: "sandbox-enclave",
    isTerminal: false,
    isActionRequired: false,
  },
  REMEDIATION_REQUIRED: {
    stageIndex: 3,
    stepLabel: "Step 3 of 4 · Autonomous AI Repair",
    progressPct: 68,
    headline: "Issue detected — starting autonomous AI diagnosis",
    explanation:
      "A build or startup issue was caught safely in the sandbox. AgentCloud is inspecting logs to synthesize a minimal fix.",
    badgeLabel: "AI Diagnosing",
    accent: "indigo",
    scene: "ai-remediation",
    isTerminal: false,
    isActionRequired: false,
    primaryAction: {
      kind: "view-fixes",
      label: "Inspect AI Repair",
      hrefSuffix: "/fixes",
    },
  },
  REMEDIATING: {
    stageIndex: 3,
    stepLabel: "Step 3 of 4 · Autonomous AI Repair",
    progressPct: 72,
    headline: "AI SWE Agent is patching & verifying your configuration",
    explanation:
      "Generating a minimal Git diff for ports, entrypoints, or Dockerfile setup and re-testing inside the isolated sandbox.",
    badgeLabel: "Auto-Healing",
    accent: "indigo",
    scene: "ai-remediation",
    isTerminal: false,
    isActionRequired: false,
    primaryAction: {
      kind: "view-fixes",
      label: "View Live AI Diff",
      hrefSuffix: "/fixes",
    },
  },
  RE_TESTING: {
    stageIndex: 3,
    stepLabel: "Step 3 of 4 · Autonomous AI Repair",
    progressPct: 80,
    headline: "Re-testing AI-patched container in sandbox",
    explanation:
      "Verifying that the automated patch resolves the failure and passes HTTP 2xx readiness probes.",
    badgeLabel: "Verifying Fix",
    accent: "indigo",
    scene: "ai-remediation",
    isTerminal: false,
    isActionRequired: false,
    primaryAction: {
      kind: "view-fixes",
      label: "Review Patched Files",
      hrefSuffix: "/fixes",
    },
  },
  AWAITING_APPROVAL: {
    stageIndex: 4,
    stepLabel: "Action Needed · Pre-Deployment Gatekeeper",
    progressPct: 86,
    headline: "Ready to launch — awaiting your sign-off",
    explanation:
      "Sandbox tests passed and the container SHA-256 digest is sealed. Approve the gate to promote traffic to production.",
    badgeLabel: "Awaiting Sign-Off",
    accent: "indigo",
    scene: "gatekeeper-seal",
    isTerminal: false,
    isActionRequired: true,
    primaryAction: {
      kind: "review-gate",
      label: "Review & Approve Deploy",
    },
  },
  PASSED: {
    stageIndex: 4,
    stepLabel: "Step 4 of 4 · Production Edge Routing",
    progressPct: 88,
    headline: "Sandbox verification passed — promoting to production",
    explanation:
      "All readiness checks and container probes succeeded. Preparing zero-downtime ingress cutover.",
    badgeLabel: "Verified",
    accent: "emerald",
    scene: "gatekeeper-seal",
    isTerminal: false,
    isActionRequired: false,
  },
  DEPLOYING: {
    stageIndex: 4,
    stepLabel: "Step 4 of 4 · Production Edge Routing",
    progressPct: 93,
    headline: "Routing live traffic & sealing ingress rules",
    explanation:
      "Binding your verified container to the edge router and running final live endpoint checks.",
    badgeLabel: "Deploying",
    accent: "emerald",
    scene: "gatekeeper-seal",
    isTerminal: false,
    isActionRequired: false,
  },
  HEALTH_CHECKING: {
    stageIndex: 4,
    stepLabel: "Step 4 of 4 · Production Edge Routing",
    progressPct: 96,
    headline: "Confirming live HTTP 2xx endpoint health",
    explanation:
      "Running final live health probes to guarantee your public URL responds cleanly before marking LIVE.",
    badgeLabel: "Health Probe",
    accent: "emerald",
    scene: "live-ingress",
    isTerminal: false,
    isActionRequired: false,
  },
  RUNNING: {
    stageIndex: 4,
    stepLabel: "Step 4 of 4 · Live in Production",
    progressPct: 100,
    headline: "Your application is live and healthy",
    explanation:
      "Container passed sandbox verification and live HTTP 2xx health checks. Traffic is actively routed to your endpoint.",
    badgeLabel: "Live & Healthy",
    accent: "emerald",
    scene: "live-ingress",
    isTerminal: true,
    isActionRequired: false,
    primaryAction: {
      kind: "open-live",
      label: "Open Live App",
    },
  },
  LIVE: {
    stageIndex: 4,
    stepLabel: "Step 4 of 4 · Live in Production",
    progressPct: 100,
    headline: "Your application is live and verified",
    explanation:
      "Zero-downtime deployment complete. Encrypted secrets are mounted and continuous HTTP 2xx health probes are green.",
    badgeLabel: "Live",
    accent: "emerald",
    scene: "live-ingress",
    isTerminal: true,
    isActionRequired: false,
    primaryAction: {
      kind: "open-live",
      label: "Open Live App",
    },
  },
  STOPPED: {
    stageIndex: 4,
    stepLabel: "Runtime Paused · Container Stopped",
    progressPct: 100,
    headline: "Production container is currently stopped",
    explanation:
      "You can restart the verified container or trigger a fresh deployment at any time.",
    badgeLabel: "Stopped",
    accent: "indigo",
    scene: "sandbox-enclave",
    isTerminal: true,
    isActionRequired: false,
    primaryAction: {
      kind: "retry",
      label: "Redeploy Latest",
    },
  },
  BLOCKED: {
    stageIndex: 1,
    stepLabel: "Action Needed · Policy or Scan Blocker",
    progressPct: 35,
    headline: "Deployment paused by preflight findings",
    explanation:
      "Review the highlighted readiness findings or sign-off gate to unblock this deployment.",
    badgeLabel: "Blocked",
    accent: "rose",
    scene: "fault-diagnostic",
    isTerminal: false,
    isActionRequired: true,
    primaryAction: {
      kind: "review-gate",
      label: "Review Blockers",
    },
  },
  FAILED: {
    stageIndex: 3,
    stepLabel: "Needs Attention · Pipeline Halted",
    progressPct: 100,
    headline: "Deployment could not complete automatically",
    explanation:
      "Review the plain-language root cause and AI repair summary below, adjust secrets or code if needed, and retry.",
    badgeLabel: "Failed",
    accent: "rose",
    scene: "fault-diagnostic",
    isTerminal: true,
    isActionRequired: true,
    primaryAction: {
      kind: "retry",
      label: "Retry Deployment",
    },
  },
  ERROR: {
    stageIndex: 3,
    stepLabel: "Needs Attention · Runtime Error",
    progressPct: 100,
    headline: "An unexpected runtime error halted the pipeline",
    explanation:
      "Inspect the diagnostic summary or re-run the pipeline from a clean sandbox.",
    badgeLabel: "Error",
    accent: "rose",
    scene: "fault-diagnostic",
    isTerminal: true,
    isActionRequired: true,
    primaryAction: {
      kind: "retry",
      label: "Retry Deployment",
    },
  },
  CANCELLING: {
    stageIndex: 2,
    stepLabel: "Stopping · Cleaning Up Sandbox",
    progressPct: 100,
    headline: "Stopping active build & tearing down sandbox",
    explanation:
      "Releasing isolated container and network resources safely.",
    badgeLabel: "Cancelling",
    accent: "indigo",
    scene: "fault-diagnostic",
    isTerminal: false,
    isActionRequired: false,
  },
  CANCELLED: {
    stageIndex: 2,
    stepLabel: "Stopped · Pipeline Cancelled",
    progressPct: 100,
    headline: "Deployment was cancelled",
    explanation:
      "Sandbox resources were cleaned up. Trigger a redeploy whenever you are ready to resume.",
    badgeLabel: "Cancelled",
    accent: "indigo",
    scene: "fault-diagnostic",
    isTerminal: true,
    isActionRequired: false,
    primaryAction: {
      kind: "retry",
      label: "Redeploy Latest",
    },
  },
};

export function describeDeploymentState(
  state?: DeploymentState | string | null
): DeploymentStateDescriptor {
  if (!state) return STATE_MAP.QUEUED;
  const normalized = state.toUpperCase() as DeploymentState;
  return STATE_MAP[normalized] || STATE_MAP.QUEUED;
}
