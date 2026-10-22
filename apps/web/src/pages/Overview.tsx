import { useEffect, useState } from "react";
import { LuBot, LuGlobe, LuMonitorPlay, LuPlay, LuRocket, LuScanSearch } from "react-icons/lu";
import { SiGithub } from "react-icons/si";
import { LuBox } from "react-icons/lu";
import { navigate } from "../lib/router";
import { useStore } from "../state/store";
import { SystemMap } from "../viz/SystemMap";
import { usePresenter } from "../demo/Presenter";

const JOURNEY = [
  { icon: SiGithub, title: "Connect", text: "Install the GitHub App on the repos you choose." },
  { icon: LuBox, title: "Isolate", text: "Your code is cloned inside a locked-down container." },
  { icon: LuScanSearch, title: "Inspect", text: "The analyzer finds frameworks, ports, databases and gaps." },
  { icon: LuBot, title: "Fix", text: "An AI agent writes missing Dockerfiles and config, in the sandbox." },
  { icon: LuRocket, title: "Test and ship", text: "The app is built, health-checked and deployed." },
  { icon: LuGlobe, title: "Watch", text: "Live CPU, memory, logs and security of every sandbox." },
];

export function Overview() {
  const { api, mode, setMode } = useStore();
  const presenter = usePresenter();
  const [health, setHealth] = useState<"checking" | "up" | "down">("checking");

  useEffect(() => {
    let on = true;
    setHealth("checking");
    api
      .health()
      .then(() => on && setHealth("up"))
      .catch(() => on && setHealth("down"));
    return () => {
      on = false;
    };
  }, [api]);

  return (
    <div className="overview">
      <section className="hero">
        <div className="hero__text">
          <h1 className="hero__title">Watch a repository become a live app.</h1>
          <div className="hero__side">
          <p className="hero__lede">
            AgentCloud clones your code into a sandbox, works out how it runs, lets an AI agent fix what's missing, then tests and
            deploys it. This map lights up as each part of the system does its work.
          </p>
          <div className="hero__cta">
            <button className="btn btn--primary" onClick={() => navigate("connect")}>
              <LuPlay aria-hidden /> Start with your GitHub
            </button>
            <button
              className="btn"
              onClick={() => {
                if (mode !== "demo") setMode("demo");
                setTimeout(() => presenter.start(), 50);
              }}
            >
              <LuMonitorPlay aria-hidden /> Play the guided demo
            </button>
          </div>
          <p className={`hero__status is-${health}`}>
            <span className="dot" />
            {mode === "demo"
              ? "Demo data. No backend needed."
              : health === "up"
                ? "Backend is online."
                : health === "down"
                  ? "Backend is unreachable. Start it on port 8000, or switch to Demo."
                  : "Checking the backend…"}
          </p>
          </div>
        </div>
        <SystemMap variant="full" />
      </section>

      <ol className="journey" aria-label="What happens to your repository">
        {JOURNEY.map((j, i) => (
          <li key={j.title} className="journey__step" style={{ ["--i" as string]: i }}>
            <span className="journey__icon">
              <j.icon aria-hidden />
            </span>
            <span className="journey__n">{i + 1}</span>
            <h3>{j.title}</h3>
            <p>{j.text}</p>
          </li>
        ))}
      </ol>
    </div>
  );
}
