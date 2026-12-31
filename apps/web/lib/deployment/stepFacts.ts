import type { DeploymentRecord, DeploymentState } from "@/lib/api/types";
import type { StepId } from "@/lib/deployment/deploymentSteps";
import { deployedBranchLabel, deployedCommit, shortCommit } from "@/lib/deployment/revision";

export interface StepFact {
  label: string;
  value: string;
}

export interface StepSecrets {
  keys?: string[];
  missing?: unknown[];
}

const seconds = (ms: number) => (ms >= 1000 ? `${(ms / 1000).toFixed(1)} s` : `${Math.round(ms)} ms`);

const DATABASE: Record<string, string> = { provisioned: "Provided for you", external: "Your own", none: "Not used" };

/** The few facts worth showing for a step. Only what the run really reported; unknowns are left out. */
export function stepFacts(
  step: StepId,
  deployment: DeploymentRecord,
  secrets?: StepSecrets,
  state: DeploymentState = deployment.state
): StepFact[] {
  const report = deployment.scan_report;
  const app = report?.raw_analysis?.components?.[0];
  const database = report?.raw_analysis?.database;
  const test = deployment.last_test_result;
  const handle = deployment.deployment_handle;
  const attempt = deployment.remediation_timeline?.at(-1);
  const commit = shortCommit(deployedCommit(deployment));
  const facts: [string, string | number | null | undefined][] = [];

  if (step === "code") {
    facts.push(
      ["Repository", deployment.repository?.full_name],
      ["Branch", deployedBranchLabel(deployment)],
      ["Commit", commit]
    );
  } else if (step === "scan" && report) {
    facts.push(
      ["Framework", app?.framework || app?.language],
      ["Port", app?.port],
      ["Database", database?.detected ? database.type || "Detected" : database ? "None" : null],
      ["Blocking", report.blocking_count],
      ["Warnings", report.warning_count]
    );
  } else if (step === "secrets") {
    facts.push(
      ["Saved", secrets?.keys ? secrets.keys.join(", ") || "None needed" : null],
      ["Still needed", secrets?.missing?.length || null],
      ["Database", deployment.db_mode ? DATABASE[deployment.db_mode] ?? deployment.db_mode : null]
    );
  } else if (step === "build") {
    const running = state === "BUILDING" || state === "TESTING" || state === "SANDBOX_PROVISIONING";
    facts.push(
      ["Tests", running ? (state === "TESTING" ? "Running" : "Waiting") : test ? (test.passed ? "Passed" : "Failed") : null],
      ["Test time", !running && test?.duration_ms ? seconds(test.duration_ms) : null],
      ["Port", test?.port ?? app?.port],
      ["Framework", app?.framework || app?.language],
      ["Commit", commit]
    );
  } else if (step === "repair") {
    facts.push(
      ["Attempt", attempt ? `${attempt.attempt} of 3` : null],
      ["Problem", attempt?.failure_class?.replace(/_/g, " ").toLowerCase()],
      ["Change", attempt?.action],
      ["Files", attempt?.files_changed?.join(", ")]
    );
  } else if (step === "approve") {
    facts.push(
      ["Commit", commit],
      ["Build", deployment.approved_artifact_hash?.replace(/^sha256:/, "").slice(0, 12)],
      ["Tests", test ? (test.passed ? "Passed" : "Failed") : null],
      ["Blocking issues", report?.blocking_count],
      ["Approved by", deployment.approved_by]
    );
  } else if (step === "live") {
    facts.push(
      ["Health check", test?.probe_status || (handle?.health_status === "HEALTHY" ? "Healthy" : null)],
      ["Response time", test && "probe_latency_ms" in test ? `${(test as { probe_latency_ms?: number }).probe_latency_ms} ms` : null],
      ["Port", handle?.port ?? test?.port],
      ["Version", deployment.version],
      ["Commit", commit]
    );
  }

  return facts
    .filter(([, value]) => value !== null && value !== undefined && value !== "")
    .map(([label, value]) => ({ label, value: String(value) }));
}
