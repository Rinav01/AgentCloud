"use client";

import StepLine from "@/components/ui/StepLine";
import type { WizardStep } from "@/lib/projects/wizardState";

const LABELS = ["Repository", "Branch & folders", "Review"];

interface WizardStepperProps {
  step: WizardStep;
  canContinueStep1: boolean;
  /** Step 2 is valid; step 3 can't be reached until it is. */
  canContinueStep2?: boolean;
  onSelectStep: (step: WizardStep) => void;
}

export default function WizardStepper({
  step,
  canContinueStep1,
  canContinueStep2 = true,
  onSelectStep,
}: WizardStepperProps) {
  const canReach = (target: number) =>
    target <= step || (canContinueStep1 && (target === 2 || canContinueStep2));

  return (
    <div className="mt-5">
      <StepLine
        label="Deployment setup steps"
        onSelect={(id) => onSelectStep(id as WizardStep)}
        steps={LABELS.map((label, i) => ({
          id: i + 1,
          label,
          status: i + 1 === step ? "current" : i + 1 < step ? "done" : "upcoming",
          reachable: canReach(i + 1),
        }))}
      />
    </div>
  );
}
