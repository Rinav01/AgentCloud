import { LuActivity, LuCircleCheck, LuCircleX, LuRocket } from "react-icons/lu";
import { navigate } from "../lib/router";
import { useStore } from "../state/store";
import { ErrorNote, Note, Panel } from "../ui/Panel";
import { LiveAppCard, StateRail, StateWaterfall } from "../viz/DeployParts";

export function Deploy() {
  const { mode, repo, deployment, deployError, startDeployment, setSandboxId } = useStore();

  if (!repo && !deployment)
    return (
      <div className="page-grid">
        <Panel title="Pick a repository to deploy" wide>
          <button className="btn btn--primary" onClick={() => navigate("repositories")}>
            Choose a repository
          </button>
        </Panel>
      </div>
    );

  const d = deployment;
  const live = d?.state === "RUNNING";
  const failed = d?.state === "ERROR" || d?.state === "FAILED";
  const name = d?.repository.name ?? repo!.name;

  return (
    <div className="page-grid">
      <Panel
        title={!d ? `Deploy ${name}` : live ? `${name} is live` : failed ? `${name} didn't deploy` : `Deploying ${name}`}
        wide
        aside={
          <button className="btn btn--primary" onClick={() => startDeployment()} disabled={!!d && !live && !failed}>
            <LuRocket aria-hidden /> {d ? "Deploy again" : "Start deployment"}
          </button>
        }
      >
        {deployError && <ErrorNote>{deployError}</ErrorNote>}
        {mode === "live" && (
          <Note>
            The backend's docker-tester <code>/test</code> and <code>/deploy</code> endpoints are placeholders today. This screen shows exactly what they
            report.
          </Note>
        )}
        {d ? <StateRail deployment={d} /> : <div className="empty muted">Start a deployment to follow it here, stage by stage.</div>}
        {d?.error && <ErrorNote>{d.error}</ErrorNote>}
      </Panel>

      {d && (
        <>
          <Panel title="Time per stage" hint="How long the deployment spent in each state." className="panel--span2">
            <StateWaterfall deployment={d} />
          </Panel>
          <Panel title="Checks">
            {!d.test_result && <div className="empty muted">Test results appear once the sandbox finishes testing.</div>}
            {d.test_result && (
              <div className={`checkresult ${d.test_result.passed ? "is-ok" : "is-bad"}`}>
                {d.test_result.passed ? <LuCircleCheck aria-hidden /> : <LuCircleX aria-hidden />}
                <span>{d.test_result.passed ? "Tests passed" : "Tests failed"}</span>
                {d.test_result.logs && <span className="muted">{d.test_result.logs}</span>}
              </div>
            )}
            {d.sandbox_id && (
              <button
                className="btn btn--ghost"
                onClick={() => {
                  setSandboxId(d.sandbox_id!);
                  navigate("sandbox");
                }}
              >
                <LuActivity aria-hidden /> Watch the sandbox
              </button>
            )}
          </Panel>
          {live && d.deployment_result?.url && (
            <Panel title="Your app" wide>
              <LiveAppCard url={d.deployment_result.url} name={name} />
            </Panel>
          )}
        </>
      )}
    </div>
  );
}
