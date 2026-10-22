import { LuBot, LuRefreshCw, LuRocket } from "react-icons/lu";
import { navigate } from "../lib/router";
import { readinessScore } from "../lib/format";
import { useStore } from "../state/store";
import { ErrorNote, Panel } from "../ui/Panel";
import { languageIcon } from "../ui/icons";
import { AnalyzerPipeline } from "../viz/AnalyzerPipeline";
import { ComponentCard, EnvGrid, InfraTiles, IssueBoard } from "../viz/AnalysisParts";
import { EvidenceSunburst } from "../viz/EvidenceSunburst";
import { Gauge } from "../viz/Gauge";

export function Analysis() {
  const { repo, analysis, analysisStatus, analysisError, analysisStartedAt, runAnalysis, startDeployment } = useStore();

  if (!repo)
    return (
      <div className="page-grid">
        <Panel title="Pick a repository to inspect" wide>
          <button className="btn btn--primary" onClick={() => navigate("repositories")}>
            Choose a repository
          </button>
        </Panel>
      </div>
    );

  const running = analysisStatus === "running";
  const fixable = analysis?.readiness.issues.filter((i) => i.resolution.agent_allowed).length ?? 0;
  const score = analysis ? readinessScore(analysis.readiness.issues) : 0;

  return (
    <div className="page-grid">
      <Panel
        title={running ? `Inspecting ${repo.name}` : analysis ? `${repo.name} inspected` : `Inspect ${repo.name}`}
        hint="The analyzer runs inside a throwaway container. Your code never touches the server's disk."
        wide
        aside={
          <button className="btn btn--ghost" onClick={() => runAnalysis()} disabled={running}>
            <LuRefreshCw className={running ? "spin" : ""} aria-hidden /> {analysis ? "Inspect again" : "Inspect"}
          </button>
        }
      >
        <AnalyzerPipeline analysis={analysis} running={running} startedAt={analysisStartedAt} />
        {analysisError && <ErrorNote>The analysis failed: {analysisError}</ErrorNote>}
      </Panel>

      {analysis && (
        <>
          <Panel title="Readiness" className="panel--gauge">
            <Gauge value={score} />
            <div className="facts">
              <div>
                <span className="facts__n">{analysis.components.length}</span>
                <span className="facts__l">parts</span>
              </div>
              <div>
                <span className="facts__n">{analysis.readiness.blocking_count}</span>
                <span className="facts__l">blocking</span>
              </div>
              <div>
                <span className="facts__n">{analysis.readiness.warning_count}</span>
                <span className="facts__l">warnings</span>
              </div>
            </div>
            <div className="langs" aria-label="Languages">
              {analysis.languages.map((l) => {
                const L = languageIcon(l);
                return (
                  <span key={l} className="chip" title={l}>
                    <L aria-hidden /> {l}
                  </span>
                );
              })}
            </div>
            <div className="stack-actions">
              <button className="btn btn--primary" disabled={!fixable} onClick={() => navigate("remediation")}>
                <LuBot aria-hidden /> Let AI fix {fixable} issue{fixable === 1 ? "" : "s"}
              </button>
              <button
                className="btn"
                onClick={() => {
                  navigate("deploy");
                  startDeployment();
                }}
              >
                <LuRocket aria-hidden /> Deploy as is
              </button>
            </div>
          </Panel>

          <Panel title="What it found" hint="Detected parts of the app and how they build and start." className="panel--span2">
            <div className="comps">
              {analysis.components.map((c, i) => (
                <ComponentCard key={i} c={c} />
              ))}
            </div>
            <InfraTiles a={analysis} />
          </Panel>

          <Panel title="Issues before deploying" wide>
            <IssueBoard issues={analysis.readiness.issues} />
          </Panel>

          <Panel title="Why it thinks so" hint="Each slice is one clue from your code. Hover to see where it came from.">
            <EvidenceSunburst analysis={analysis} />
          </Panel>

          <Panel title="Environment variables" hint="Found by scanning code and config." className="panel--span2">
            <EnvGrid a={analysis} />
          </Panel>
        </>
      )}
    </div>
  );
}
