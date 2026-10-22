import { LuBot, LuRocket, LuUser } from "react-icons/lu";
import type { Analysis, ReadinessOutput } from "../api/types";
import { navigate } from "../lib/router";
import { readinessScore, titleCase } from "../lib/format";
import { useStore } from "../state/store";
import { ErrorNote, Note, Panel } from "../ui/Panel";
import { AgentOrbit } from "../viz/AgentOrbit";
import { IssueBoard } from "../viz/AnalysisParts";
import { DiffViewer } from "../viz/DiffViewer";
import { Gauge } from "../viz/Gauge";

function postReadiness(p: unknown): ReadinessOutput | null {
  if (!p || typeof p !== "object") return null;
  if ("issues" in p) return p as ReadinessOutput;
  if ("readiness" in p) return (p as Analysis).readiness;
  return null;
}

export function Remediation() {
  const {
    mode,
    analysis,
    sandboxId,
    setSandboxId,
    remediation,
    remediationResult,
    changes,
    remediationError,
    startRemediation,
    startDeployment,
  } = useStore();

  if (!analysis)
    return (
      <div className="page-grid">
        <Panel title="Inspect a repository first" hint="The agent works from the analyzer's list of issues." wide>
          <button className="btn btn--primary" onClick={() => navigate("repositories")}>
            Choose a repository
          </button>
        </Panel>
      </div>
    );

  const running = remediation?.status === "running" || remediation?.status === "pending";
  const done = !!remediationResult;
  const before = readinessScore(analysis.readiness.issues);
  const post = postReadiness(remediationResult?.post_analysis);
  const after = post ? readinessScore(post.issues) : before;
  const fixable = analysis.readiness.issues.filter((i) => i.resolution.agent_allowed);

  return (
    <div className="page-grid">
      <Panel
        title={done ? "The agent finished" : running ? "The agent is working" : "Let the AI agent fix it"}
        hint={`${fixable.length} issues are safe for the agent to fix. It can only touch files inside the sandbox.`}
        wide
        aside={
          <div className="toolbar">
            {mode === "live" && (
              <label className="field">
                <span>Sandbox</span>
                <input value={sandboxId} onChange={(e) => setSandboxId(e.target.value)} placeholder="container id" spellCheck={false} />
              </label>
            )}
            <button className="btn btn--primary" onClick={startRemediation} disabled={running || !sandboxId || !fixable.length}>
              <LuBot aria-hidden /> {done ? "Run again" : "Start the agent"}
            </button>
          </div>
        }
      >
        {mode === "live" && !sandboxId && (
          <Note>
            The backend's agent works inside an existing sandbox container that already has the repo at <code>/workspace/repository</code>. Enter that
            container's id to start.
          </Note>
        )}
        {remediationError && <ErrorNote>{remediationError}</ErrorNote>}
        {remediation?.status === "failed" && <ErrorNote>The agent stopped: {remediation.error ?? "unknown error"}</ErrorNote>}
        <AgentOrbit calls={remediationResult?.tool_calls ?? []} liveCount={remediation?.tool_calls_count ?? 0} running={running} />
      </Panel>

      {done && (
        <>
          <Panel title="Before and after" className="panel--gauge">
            <Gauge value={after} ghost={before} />
            <div className="facts">
              <div>
                <span className="facts__n">{remediationResult!.issues_resolved.length}</span>
                <span className="facts__l">fixed</span>
              </div>
              <div>
                <span className="facts__n">{remediationResult!.files_changed.length}</span>
                <span className="facts__l">files</span>
              </div>
              <div>
                <span className="facts__n">{remediationResult!.tool_calls.length}</span>
                <span className="facts__l">tool calls</span>
              </div>
            </div>
            <button
              className="btn btn--primary"
              onClick={() => {
                navigate("deploy");
                startDeployment();
              }}
            >
              <LuRocket aria-hidden /> Deploy
            </button>
          </Panel>

          <Panel title="What changed in the sandbox" hint="Review every line before it ships." className="panel--span2">
            {changes && changes.changes.length ? <DiffViewer manifest={changes} /> : <div className="empty muted">No file changes were reported.</div>}
          </Panel>

          <Panel title="Issues now" wide>
            <IssueBoard issues={analysis.readiness.issues} resolved={remediationResult!.issues_resolved} />
          </Panel>

          {remediationResult!.user_actions.length > 0 && (
            <Panel title="Waiting on you" hint="The agent never invents secrets or credentials." wide>
              <div className="actions">
                {remediationResult!.user_actions.map((u) => (
                  <article key={u.issue_id} className="action">
                    <LuUser className="action__icon" aria-hidden />
                    <div>
                      <h4>{titleCase(u.issue_id)}</h4>
                      <p>{u.message}</p>
                      {u.actions.length > 0 && (
                        <ul>
                          {u.actions.map((a) => (
                            <li key={a}>{a}</li>
                          ))}
                        </ul>
                      )}
                    </div>
                  </article>
                ))}
              </div>
            </Panel>
          )}
        </>
      )}
    </div>
  );
}
