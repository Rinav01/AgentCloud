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
      "Your repository is in the queue. AgentCloud will copy it into a safe workspace and check the code. Nothing for you to do yet.",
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
      "Your repository is registered and waiting to be copied and checked.",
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
      "Copying your chosen branch into a clean, isolated workspace.",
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
    headline: "Working out how to build your app",
    explanation:
      "Reading your dependency files so everything installs cleanly during the build.",
    badgeLabel: "Planning build",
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
      "Reading your code, without running it, to find your framework, how your app starts, any database, and the secrets it needs.",
    badgeLabel: "Scanning code",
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
      "AgentCloud knows how your app starts. Next it builds and tests the app in a safe, isolated environment.",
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
      "Your app needs some settings (like API keys). Add them once: they're stored encrypted, and the deployment carries on by itself.",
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
      "Everything needed for the build is ready, including your encrypted settings.",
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
    headline: "Preparing a safe test environment",
    explanation:
      "Setting up an isolated space (and a database, if your app needs one) to build your app in.",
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
      "Installing dependencies and building your app in the test environment. The build log updates live.",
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
    headline: "Testing that your app starts and responds",
    explanation:
      "Starting your app in the test environment and checking it answers web requests before anyone else can reach it.",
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
      "A build or startup problem was caught safely in testing. AgentCloud is reading the logs to work out a small fix.",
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
      "Making a small change (for example the port or start command) and testing again in the safe environment.",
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
      "Checking that the fix works and your app now responds.",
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
      "Your app passed testing and this exact build is locked in. Approve it to make it live.",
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
      "All checks passed. Getting ready to switch visitors to the new version without downtime.",
    badgeLabel: "Test passed, still deploying",
    accent: "emerald",
    scene: "gatekeeper-seal",
    isTerminal: false,
    isActionRequired: false,
  },
  DEPLOYING: {
    stageIndex: 4,
    stepLabel: "Step 4 of 4 · Production Edge Routing",
    progressPct: 93,
    headline: "Connecting your app to its web address",
    explanation:
      "Pointing your web address at the tested app and running final checks.",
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
      "Checking that your public address responds before calling it live.",
    badgeLabel: "Final check",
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
      "Your app passed testing and its live checks. Visitors are reaching it now.",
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
      "Deployment complete with no downtime. Your settings are in place and the app keeps passing its health checks.",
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
    stepLabel: "Paused · App stopped",
    progressPct: 100,
    headline: "Production container is currently stopped",
    explanation:
      "You can start the app again or deploy a fresh version at any time.",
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
    stepLabel: "Needs attention · Unexpected error",
    progressPct: 100,
    headline: "An unexpected error stopped the deployment",
    explanation:
      "Look at the summary of what went wrong, or start the deployment again from scratch.",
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
      "Stopping the deployment and cleaning up safely.",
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
      "The deployment was stopped and cleaned up. Deploy again whenever you're ready.",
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
