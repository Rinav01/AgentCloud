import type { Dispatch } from "react";
import type { WizardAction, WizardState, WizardView } from "@/lib/projects/wizardState";

/** What every wizard step gets: the form, what follows from it, and the way to change it. */
export interface WizardStepProps {
  state: WizardState;
  view: WizardView;
  dispatch: Dispatch<WizardAction>;
}
