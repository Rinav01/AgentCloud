import { createContext, useCallback, useContext, useEffect, useRef, useState, type ReactNode } from "react";
import { LuPause, LuPlay, LuSkipBack, LuSkipForward, LuX } from "react-icons/lu";
import { DEMO_REPOS } from "../api/demo/fixtures";
import { navigate, type RouteId } from "../lib/router";
import { useStore } from "../state/store";

/**
 * Guided demo for presentations. Each scene opens a screen, triggers the
 * action a person would take, and waits until the visual has finished telling
 * its story before moving on. Keys: Space play/pause, → next, ← back, Esc exit.
 */

type S = ReturnType<typeof useStore>;
interface Scene {
  route: RouteId;
  caption: string;
  enter?: (s: S) => void;
  /** Scene may advance once this is true and minMs has passed. */
  ready?: (s: S) => boolean;
  minMs: number;
}

const SCENES: Scene[] = [
  { route: "overview", caption: "AgentCloud turns a GitHub repository into a running app. This map shows every service involved.", minMs: 6000 },
  {
    route: "connect",
    caption: "First, the GitHub App gives AgentCloud access to only the repositories you choose.",
    enter: () => setTimeout(() => (window.location.hash = "#/repositories?github_connected=true&session_id=demo"), 2600),
    minMs: 3000,
  },
  {
    route: "repositories",
    caption: "AgentCloud lists the repositories it was given. We pick a full-stack app.",
    enter: (s) => {
      if (s.reposStatus === "idle") s.loadRepos();
    },
    ready: (s) => s.repos.length > 0,
    minMs: 3500,
  },
  {
    route: "analysis",
    caption: "The repo is cloned inside an isolated container, and the analyzer works out how it runs.",
    enter: (s) => s.runAnalysis(DEMO_REPOS[0]),
    ready: (s) => s.analysisStatus === "done",
    minMs: 12000,
  },
  {
    route: "remediation",
    caption: "An AI agent fixes what it's allowed to: Dockerfiles, compose, an env template. Secrets stay with you.",
    enter: (s) => s.startRemediation(),
    ready: (s) => !!s.remediationResult,
    minMs: 26000,
  },
  {
    route: "deploy",
    caption: "The deployment moves through scanning, testing and shipping. The highlighted service is doing the work.",
    enter: (s) => s.startDeployment(DEMO_REPOS[0]),
    ready: (s) => s.deployment?.state === "RUNNING",
    minMs: 8000,
  },
  { route: "sandbox", caption: "Every sandbox is observable: CPU, memory, processes, lifecycle and isolation guarantees.", minMs: 12000 },
  { route: "overview", caption: "That's the full path from repository to live app.", minMs: 4000 },
];

interface PresenterApi {
  active: boolean;
  start(): void;
  stop(): void;
}
const Ctx = createContext<PresenterApi>({ active: false, start() {}, stop() {} });
export const usePresenter = () => useContext(Ctx);

export function PresenterProvider({ children }: { children: ReactNode }) {
  const store = useStore();
  const latest = useRef(store);
  latest.current = store;

  const [active, setActive] = useState(false);
  const [index, setIndex] = useState(0);
  const [playing, setPlaying] = useState(true);
  const [elapsed, setElapsed] = useState(0);
  const entered = useRef<number>(-1);
  const enteredAt = useRef(0);

  const start = useCallback(() => {
    latest.current.resetJourney();
    entered.current = -1;
    setIndex(0);
    setPlaying(true);
    setActive(true);
  }, []);
  const stop = useCallback(() => setActive(false), []);

  const go = useCallback((i: number) => {
    entered.current = -1;
    setIndex(Math.max(0, Math.min(SCENES.length - 1, i)));
  }, []);

  // Enter the scene.
  useEffect(() => {
    if (!active || entered.current === index) return;
    entered.current = index;
    enteredAt.current = performance.now();
    setElapsed(0);
    const scene = SCENES[index];
    navigate(scene.route);
    // Let the route render before acting on it.
    setTimeout(() => scene.enter?.(latest.current), 400);
  }, [active, index]);

  // Advance when the scene is done.
  useEffect(() => {
    if (!active) return;
    const h = setInterval(() => {
      const t = performance.now() - enteredAt.current;
      setElapsed(t);
      if (!playing) return;
      const scene = SCENES[index];
      const ready = scene.ready ? scene.ready(latest.current) : true;
      if (t >= scene.minMs && ready) {
        if (index < SCENES.length - 1) go(index + 1);
        else setPlaying(false);
      }
    }, 250);
    return () => clearInterval(h);
  }, [active, playing, index, go]);

  // Keyboard control.
  useEffect(() => {
    if (!active) return;
    const on = (e: KeyboardEvent) => {
      if ((e.target as HTMLElement)?.closest("input, textarea")) return;
      if (e.key === " ") {
        e.preventDefault();
        setPlaying((p) => !p);
      } else if (e.key === "ArrowRight") go(index + 1);
      else if (e.key === "ArrowLeft") go(index - 1);
      else if (e.key === "Escape") setActive(false);
    };
    window.addEventListener("keydown", on);
    return () => window.removeEventListener("keydown", on);
  }, [active, index, go]);

  // Pause autoplay when the mode changes away from demo.
  useEffect(() => {
    if (store.mode !== "demo") setActive(false);
  }, [store.mode]);

  const scene = SCENES[index];
  const progress = Math.min(1, elapsed / scene.minMs);

  return (
    <Ctx.Provider value={{ active, start, stop }}>
      {children}
      {active && (
        <div className="presenter" role="region" aria-label="Guided demo">
          <div className="presenter__caption" aria-live="polite">
            {scene.caption}
          </div>
          <div className="presenter__controls">
            <button className="iconbtn" onClick={() => go(index - 1)} disabled={index === 0} aria-label="Previous scene">
              <LuSkipBack />
            </button>
            <button className="iconbtn iconbtn--main" onClick={() => setPlaying((p) => !p)} aria-label={playing ? "Pause" : "Play"}>
              {playing ? <LuPause /> : <LuPlay />}
            </button>
            <button className="iconbtn" onClick={() => go(index + 1)} disabled={index === SCENES.length - 1} aria-label="Next scene">
              <LuSkipForward />
            </button>
            <ol className="presenter__dots" aria-label="Scenes">
              {SCENES.map((_, i) => (
                <li key={i}>
                  <button className={`pdot ${i === index ? "is-current" : i < index ? "is-past" : ""}`} onClick={() => go(i)} aria-label={`Scene ${i + 1}`}>
                    {i === index && <span style={{ transform: `scaleX(${progress})` }} />}
                  </button>
                </li>
              ))}
            </ol>
            <button className="iconbtn" onClick={stop} aria-label="Exit guided demo">
              <LuX />
            </button>
          </div>
        </div>
      )}
    </Ctx.Provider>
  );
}
