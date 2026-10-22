import { useEffect, useState } from "react";
import { LuGitBranch, LuGlobe, LuLock, LuRefreshCw, LuRocket, LuScanSearch, LuSearch } from "react-icons/lu";
import { SiGithub } from "react-icons/si";
import { navigate } from "../lib/router";
import { useStore } from "../state/store";
import { ErrorNote, Panel } from "../ui/Panel";

export function Repositories() {
  const { sessionId, repos, reposStatus, reposError, loadRepos, repo, selectRepo, runAnalysis, startDeployment } = useStore();
  const [q, setQ] = useState("");

  useEffect(() => {
    if (sessionId && reposStatus === "idle") loadRepos();
  }, [sessionId, reposStatus, loadRepos]);

  if (!sessionId)
    return (
      <div className="page-grid">
        <Panel title="Connect GitHub first" wide>
          <button className="btn btn--primary" onClick={() => navigate("connect")}>
            <SiGithub aria-hidden /> Connect GitHub
          </button>
        </Panel>
      </div>
    );

  const shown = repos.filter((r) => r.full_name.toLowerCase().includes(q.toLowerCase()));

  return (
    <div className="page-grid">
      <Panel
        title="Choose a repository"
        hint={reposStatus === "done" ? `${repos.length} repositories shared with AgentCloud` : undefined}
        wide
        aside={
          <div className="toolbar">
            <label className="search">
              <LuSearch aria-hidden />
              <input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Filter" aria-label="Filter repositories" />
            </label>
            <button className="btn btn--ghost" onClick={loadRepos} aria-label="Reload repositories">
              <LuRefreshCw className={reposStatus === "running" ? "spin" : ""} />
            </button>
          </div>
        }
      >
        {reposError && <ErrorNote>Couldn't load repositories: {reposError}</ErrorNote>}
        {reposStatus === "running" && !repos.length && (
          <div className="repos">
            {Array.from({ length: 4 }).map((_, i) => (
              <div key={i} className="repo repo--skeleton" />
            ))}
          </div>
        )}
        <div className="repos">
          {shown.map((r) => (
            <div key={r.id} className={`repo ${repo?.id === r.id ? "is-sel" : ""}`}>
              <button className="repo__pick" onClick={() => selectRepo(r)} aria-pressed={repo?.id === r.id}>
                <span className="repo__vis" title={r.private ? "Private" : "Public"}>
                  {r.private ? <LuLock /> : <LuGlobe />}
                </span>
                <span className="repo__name">
                  <span className="repo__owner">{r.full_name.split("/")[0]}/</span>
                  {r.name}
                </span>
                <span className="repo__branch muted">
                  <LuGitBranch aria-hidden /> {r.default_branch ?? "–"}
                </span>
              </button>
              {repo?.id === r.id && (
                <div className="repo__actions">
                  <button
                    className="btn btn--primary"
                    onClick={() => {
                      navigate("analysis");
                      runAnalysis(r);
                    }}
                  >
                    <LuScanSearch aria-hidden /> Inspect
                  </button>
                  <button
                    className="btn"
                    onClick={() => {
                      navigate("deploy");
                      startDeployment(r);
                    }}
                  >
                    <LuRocket aria-hidden /> Deploy
                  </button>
                </div>
              )}
            </div>
          ))}
        </div>
        {reposStatus === "done" && !shown.length && <div className="empty muted">No repositories match “{q}”.</div>}
      </Panel>
    </div>
  );
}
