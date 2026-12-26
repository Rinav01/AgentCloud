import { AlertCircle, CheckCircle2 } from "lucide-react";
import GithubConnectionDiagram from "@/components/projects/new/GithubConnectionDiagram";
import type { GithubConnection } from "@/lib/projects/useGithubConnection";

/**
 * GitHub connection notices and errors. The connection diagram appears at the moment
 * it describes: animated while connecting, then as the finished link with the success notice.
 */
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
        <div className="mt-4 space-y-3 rounded-xl border border-emerald-500/30 bg-emerald-950/20 p-3 text-xs text-emerald-300">
          <div className="flex items-center justify-between gap-2">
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
          <GithubConnectionDiagram phase="connected" />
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
        <div
          role="status"
          className="mt-4 space-y-3 rounded-xl border border-indigo-500/30 bg-indigo-950/20 p-3 text-xs text-indigo-200"
        >
          <p className="font-semibold">Connecting to GitHub…</p>
          <GithubConnectionDiagram phase="connecting" />
        </div>
      )}
    </>
  );
}
