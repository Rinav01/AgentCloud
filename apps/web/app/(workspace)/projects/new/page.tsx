"use client";

import { Suspense, useState } from "react";
import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import { ChevronRight } from "lucide-react";
import AppShell from "@/components/layout/AppShell";
import WizardStepper from "@/components/projects/new/WizardStepper";
import WizardTopologySvg from "@/components/projects/new/WizardTopologySvg";
import WizardNotices from "@/components/projects/new/WizardNotices";
import RepositoryStep from "@/components/projects/new/steps/RepositoryStep";
import BranchFoldersStep from "@/components/projects/new/steps/BranchFoldersStep";
import SafetyStep from "@/components/projects/new/steps/SafetyStep";
import ReviewStep from "@/components/projects/new/steps/ReviewStep";
import BrandedLoader from "@/components/ui/BrandedLoader";
import HelpTip from "@/components/ui/HelpTip";
import { deploymentsApi } from "@/lib/api/deploymentsApi";
import { StepTransition } from "@/lib/motion-engine";
import { clearWizardDraft } from "@/lib/projects/wizardDraft";
import { useWizardState, type WizardStep } from "@/lib/projects/wizardState";
import { useGithubConnection } from "@/lib/projects/useGithubConnection";
import { buildOrchestrateRequest } from "@/lib/projects/buildOrchestrateRequest";

function NewProjectContent() {
  const router = useRouter();
  const searchParams = useSearchParams();

  const { state, dispatch, view } = useWizardState();
  const { step } = state;
  const goToStep = (next: WizardStep) => dispatch({ type: "goToStep", step: next });

  const github = useGithubConnection({
    searchParams,
    onClearSelection: ({ frontend }) => dispatch({ type: "clearSelection", frontend }),
  });

  const [isSubmitting, setIsSubmitting] = useState(false);
  // Errors from starting the deployment, shown next to the launch button.
  const [submitError, setSubmitError] = useState("");

  const handleCreate = async () => {
    setSubmitError("");
    const built = buildOrchestrateRequest(state);
    if (!built.ok) {
      setSubmitError(built.error);
      return;
    }
    setIsSubmitting(true);
    try {
      const record = await deploymentsApi.orchestrate(built.request);
      // The deployment exists now, so the draft has done its job.
      clearWizardDraft();
      router.push(`/projects/${record.deployment_id}`);
      return;
    } catch (err: unknown) {
      setSubmitError(
        err instanceof Error ? err.message : "Couldn't start the deployment. Please try again."
      );
    } finally {
      setIsSubmitting(false);
    }
  };

  return (
    <AppShell>
      <div className="mx-auto max-w-[1280px] px-4 py-6 pb-24 sm:px-6 sm:py-8">
        {/* Breadcrumb & Header */}
        <div className="flex items-center gap-1.5 font-mono text-xs text-zinc-400">
          <Link
            href="/projects"
            className="transition-colors hover:text-zinc-100"
          >
            Projects
          </Link>
          <ChevronRight className="h-3.5 w-3.5 text-zinc-600" />
          <span className="text-zinc-200">Deploy New Repository</span>
        </div>

        <div className="mt-2">
          <h1 className="font-heading text-xl font-bold tracking-tight text-zinc-50 sm:text-2xl">
            Deploy a Git Repository
          </h1>
          <div className="mt-1 flex max-w-2xl items-start gap-2">
            <p className="text-xs text-zinc-400 sm:text-sm">
              Pick a repository. AgentCloud checks your code, test-builds it safely, fixes common startup problems, and confirms your app responds before it goes live.
            </p>
            <HelpTip
              title="Deploying a student or hackathon repo?"
              body="You can paste any public GitHub URL or pick a 1-click demo repository. If your project doesn't use a database, simply click 'Skip Database' after the scan step."
              docsHref="/docs#deploy-repo"
              docsLabel="Quickstart guide"
            />
          </div>
        </div>

        <WizardNotices
          github={github}
          showTransfer={searchParams.get("reason") === "github_already_linked"}
        />

        {/* Responsive 4-Step Progress Bar */}
        <WizardStepper
          step={step}
          canContinueStep1={view.canContinueStep1}
          canContinueStep2={view.canContinueStep2}
          onSelectStep={goToStep}
        />

        {/* Responsive 12-Column Split: Active Step Form (8) + Live SVG Topology Blueprint (4) */}
        <div className="mt-5 grid grid-cols-1 items-start gap-6 lg:grid-cols-12">
          <StepTransition
            stepKey={step}
            direction={state.stepDirection}
            className="space-y-5 lg:col-span-8"
          >
            {step === 1 && (
              <RepositoryStep state={state} view={view} dispatch={dispatch} github={github} />
            )}
            {step === 2 && (
              <BranchFoldersStep
                state={state}
                view={view}
                dispatch={dispatch}
                installationId={github.installationId}
              />
            )}
            {step === 3 && <SafetyStep state={state} dispatch={dispatch} />}
            {step === 4 && (
              <ReviewStep
                state={state}
                view={view}
                dispatch={dispatch}
                isSubmitting={isSubmitting}
                submitError={submitError}
                onSubmit={handleCreate}
              />
            )}
          </StepTransition>

          {/* Sticky Right-Column Live SVG Architecture Blueprint */}
          <div className="lg:sticky lg:top-16 lg:col-span-4">
            <WizardTopologySvg
              step={step}
              archMode={state.archMode}
              targetRepo={view.targetRepo}
              targetFrontendRepo={view.targetFrontendRepo}
              branch={state.branch}
              frontendBranch={state.frontendBranch}
              requireManualGate={state.requireManualGate}
              onJumpStep={goToStep}
              canAdvanceFromStep1={view.canContinueStep1}
            />
          </div>
        </div>
      </div>
    </AppShell>
  );
}

export default function NewProjectPage() {
  return (
    <Suspense
      fallback={
        <BrandedLoader
          message="Preparing deployment wizard"
          hint="Checking your GitHub connection and available repositories"
        />
      }
    >
      <NewProjectContent />
    </Suspense>
  );
}
