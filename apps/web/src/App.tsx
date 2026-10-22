import { useEffect, useState, type ComponentType } from "react";
import { LuChevronDown, LuChevronUp, LuGitBranch, LuMonitorPlay, LuMoon, LuSun } from "react-icons/lu";
import { STATE_NODE } from "./api/trace";
import { PresenterProvider, usePresenter } from "./demo/Presenter";
import { ROUTES, useRoute, type RouteId } from "./lib/router";
import { Analysis } from "./pages/Analysis";
import { Connect } from "./pages/Connect";
import { Deploy } from "./pages/Deploy";
import { Overview } from "./pages/Overview";
import { Remediation } from "./pages/Remediation";
import { Repositories } from "./pages/Repositories";
import { Sandbox } from "./pages/Sandbox";
import { StoreProvider, useStore } from "./state/store";
import { SystemMap } from "./viz/SystemMap";

const PAGES: Record<RouteId, ComponentType> = {
  overview: Overview,
  connect: Connect,
  repositories: Repositories,
  analysis: Analysis,
  remediation: Remediation,
  deploy: Deploy,
  sandbox: Sandbox,
};

export default function App() {
  return (
    <StoreProvider>
      <PresenterProvider>
        <Shell />
      </PresenterProvider>
    </StoreProvider>
  );
}

type Theme = "light" | "dark" | "system";

function useTheme(): [Theme, (t: Theme) => void] {
  const [theme, setTheme] = useState<Theme>(() => {
    try {
      return (localStorage.getItem("agentcloud.theme") as Theme) || "system";
    } catch {
      return "system";
    }
  });
  useEffect(() => {
    const root = document.documentElement;
    if (theme === "system") root.removeAttribute("data-theme");
    else root.setAttribute("data-theme", theme);
    try {
      localStorage.setItem("agentcloud.theme", theme);
    } catch {
      /* ignore */
    }
  }, [theme]);
  return [theme, setTheme];
}

function Shell() {
  const { route } = useRoute();
  const s = useStore();
  const presenter = usePresenter();
  const [theme, setTheme] = useTheme();
  const [mapOpen, setMapOpen] = useState(true);
  const Page = PAGES[route];
  const current = ROUTES.find((r) => r.id === route)!;

  const done: Partial<Record<RouteId, boolean>> = {
    connect: !!s.sessionId,
    repositories: !!s.repo,
    analysis: !!s.analysis,
    remediation: !!s.remediationResult,
    deploy: s.deployment?.state === "RUNNING",
  };
  const focus = s.deployment && s.deployment.state !== "RUNNING" ? [STATE_NODE[s.deployment.state] ?? "api"] : [];
  const isDark = theme === "dark" || (theme === "system" && window.matchMedia?.("(prefers-color-scheme: dark)").matches);

  return (
    <div className={`shell ${presenter.active ? "is-presenting" : ""}`}>
      <a className="skip" href="#main">
        Skip to content
      </a>
      <nav className="rail" aria-label="Journey">
        <a className="brand" href="#/" aria-label="AgentCloud home">
          <BrandMark />
          <span className="brand__word">AgentCloud</span>
        </a>

        <ol className="rail__nav">
          {ROUTES.map((r) => (
            <li key={r.id}>
              <a href={`#${r.path}`} className={`navitem ${r.id === route ? "is-current" : ""} ${done[r.id] ? "is-done" : ""}`} aria-current={r.id === route ? "page" : undefined}>
                <span className="navitem__mark">{r.step ?? "◆"}</span>
                <span className="navitem__label">{r.label}</span>
              </a>
            </li>
          ))}
        </ol>

        <div className="rail__foot">
          <div className="modeswitch" role="radiogroup" aria-label="Data source">
            {(["live", "demo"] as const).map((m) => (
              <button key={m} role="radio" aria-checked={s.mode === m} className={s.mode === m ? "is-on" : ""} onClick={() => s.mode !== m && s.setMode(m)}>
                {m === "live" ? "Live" : "Demo"}
              </button>
            ))}
          </div>
          {s.mode === "demo" && (
            <button className="btn btn--ghost rail__present" onClick={presenter.start}>
              <LuMonitorPlay aria-hidden /> Present
            </button>
          )}
          <button className="iconbtn" onClick={() => setTheme(isDark ? "light" : "dark")} aria-label={isDark ? "Switch to light theme" : "Switch to dark theme"}>
            {isDark ? <LuSun /> : <LuMoon />}
          </button>
        </div>
      </nav>

      <div className="main">
        {route !== "overview" && (
          <header className="topbar">
            <div className="topbar__title">
              {current.step && <span className="topbar__step">{current.step}</span>}
              <h1>{current.label}</h1>
              {s.repo && (
                <span className="chip chip--repo">
                  <LuGitBranch aria-hidden /> {s.repo.full_name}
                </span>
              )}
              {s.mode === "demo" && <span className="chip chip--demo">Demo data</span>}
            </div>
            <button className="btn btn--ghost" onClick={() => setMapOpen((o) => !o)} aria-expanded={mapOpen} aria-controls="mapstrip">
              {mapOpen ? <LuChevronUp aria-hidden /> : <LuChevronDown aria-hidden />} System map
            </button>
          </header>
        )}
        {route !== "overview" && mapOpen && (
          <div id="mapstrip" className="mapstrip">
            <SystemMap variant="strip" focus={focus} />
          </div>
        )}
        <main id="main" className="content" key={route}>
          <Page />
        </main>
      </div>
    </div>
  );
}

/** Mark: a cloud outline drawn as a sealed container with one open port. */
function BrandMark() {
  return (
    <svg className="brand__mark" viewBox="0 0 32 32" aria-hidden>
      <rect x="4" y="9" width="24" height="16" rx="5" className="brand__box" />
      <path d="M10 9a6 6 0 0 1 12 0" className="brand__arc" />
      <circle cx="22" cy="17" r="2.6" className="brand__port" />
      <path d="M8 17h8" className="brand__slot" />
    </svg>
  );
}
