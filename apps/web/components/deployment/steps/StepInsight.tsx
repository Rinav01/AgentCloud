import StepArt from "@/components/deployment/steps/StepArt";
import { stepFacts, type StepSecrets } from "@/lib/deployment/stepFacts";
import type { StepId } from "@/lib/deployment/deploymentSteps";
import type { DeploymentRecord, DeploymentState } from "@/lib/api/types";

/** A step's drawing with its own facts under it. No boxes: it fills the space without competing with the card. */
export default function StepInsight({
  step,
  deployment,
  secrets,
  state,
  failed,
}: {
  step: StepId;
  deployment: DeploymentRecord;
  secrets?: StepSecrets;
  state?: DeploymentState;
  failed?: boolean;
}) {
  const facts = stepFacts(step, deployment, secrets, state);
  return (
    <div data-testid="step-insight" className="py-2">
      <StepArt step={step} failed={failed} />
      {facts.length > 0 && (
        <dl className="mt-4 flex flex-wrap justify-center gap-x-10 gap-y-3 text-center">
          {facts.map((fact) => (
            <div key={fact.label} className="min-w-0 max-w-full">
              <dt className="text-[11px] text-zinc-500">{fact.label}</dt>
              <dd className="mt-0.5 break-words font-mono text-sm text-zinc-100">{fact.value}</dd>
            </div>
          ))}
        </dl>
      )}
    </div>
  );
}
