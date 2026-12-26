import { AlertCircle, CheckCircle2, RefreshCw } from "lucide-react";
import HelpTip from "@/components/ui/HelpTip";
import type { GithubConnection } from "@/lib/projects/useGithubConnection";

/** GitHub connection notices and errors, then the four-step "how it works" strip. */
export default function WizardNotices({
  github,
  showTransfer,
}: {
  github: GithubConnection;
  /** GitHub is linked to another account: offer to move it here. */
  showTransfer: boolean;
}) {
  return (
    <>
      {/* Notices & Alerts */}
      {github.connectSuccessNotice && (
        <div className="mt-4 flex items-center justify-between gap-2 rounded-xl border border-emerald-500/30 bg-emerald-950/20 p-3 text-xs text-emerald-300">
          <div className="flex items-center gap-2">
            <CheckCircle2 className="h-4 w-4 shrink-0 text-emerald-400" />
            <span>{github.connectSuccessNotice}</span>
          </div>
          <button
            type="button"
            onClick={github.dismissConnectNotice}
            className="font-mono text-xs text-emerald-400 hover:text-emerald-200 cursor-pointer"
          >
            Dismiss
          </button>
        </div>
      )}

      {github.error && (
        <div role="alert" data-testid="wizard-error" className="mt-4 flex flex-wrap items-center justify-between gap-3 rounded-xl border border-rose-500/30 bg-rose-950/20 p-3 text-xs text-rose-300">
          <div className="flex items-center gap-2">
            <AlertCircle className="h-4 w-4 shrink-0 text-rose-400" />
            <span>{github.error}</span>
          </div>
          {showTransfer && (
            <button
              type="button"
              onClick={github.handleTransferGithub}
              className="inline-flex items-center gap-1.5 rounded-lg border border-rose-400/40 bg-rose-500/20 px-3 py-1.5 font-mono text-xs font-semibold text-rose-100 transition-colors hover:bg-rose-500/30 cursor-pointer"
            >
              <span>Transfer GitHub to This Account</span>
            </button>
          )}
        </div>
      )}

      {github.isExchangingCode && (
        <div className="mt-4 flex items-center gap-2.5 rounded-xl border border-indigo-500/30 bg-indigo-950/20 p-3 text-xs text-indigo-300">
          <RefreshCw className="h-4 w-4 shrink-0 animate-spin text-indigo-400" />
          <span>
            Verifying GitHub App credentials and establishing scoped session...
          </span>
        </div>
      )}

      {/* Student-Friendly How Deployment Works Strip */}
      <div className="mt-4 flex flex-wrap items-center justify-between gap-3 rounded-xl border border-zinc-800/90 bg-surface/80 px-4 py-2.5 text-xs text-zinc-400">
        <div className="flex flex-wrap items-center gap-x-4 gap-y-1">
          <span>
            <strong className="text-zinc-200">1. Scan:</strong> Auto-detects language &amp; start command
          </span>
          <span>
            <strong className="text-zinc-200">2. Sandbox:</strong> Safe test build
          </span>
          <span>
            <strong className="text-zinc-200">3. Gate:</strong> You approve before launch
          </span>
          <span>
            <strong className="text-zinc-200">4. Live:</strong> Instant HTTPS URL
          </span>
        </div>
        <HelpTip
          title="Deploying a student or hackathon repo?"
          body="You can paste any public GitHub URL or pick a 1-click demo repository. If your project doesn't use a database, simply click 'Skip Database' after the scan step."
          docsHref="/docs#deploy-repo"
          docsLabel="Quickstart guide"
          align="right"
        />
      </div>
    </>
  );
}
