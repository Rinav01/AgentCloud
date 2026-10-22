import { useEffect, useState } from "react";
import type { IconType } from "react-icons";
import { LuCircleCheck, LuCircleX, LuFolderTree, LuKeyRound, LuLayers, LuScanSearch } from "react-icons/lu";
import type { Analysis } from "../api/types";
import { readinessScore } from "../lib/format";
import { databaseIcon, DockerIcon, frameworkIcon } from "../ui/icons";

/**
 * The analyzer's internal pipeline (services/repo-scanner/analyzer/repository_analyzer.py):
 *
 *   RootDetector → EvidenceCollector → [Frontend, Backend] → ComponentClassifier
 *               → [Database, Infrastructure, Environment] → ReadinessEngine
 *
 * While the request is in flight the stages light up in order (an estimate:
 * the endpoint returns once, at the end). When the result arrives every stage
 * shows what it found.
 */

type StageId = "root" | "evidence" | "frontend" | "backend" | "classifier" | "database" | "infra" | "env" | "readiness";

const STAGES: { id: StageId; label: string; x: number; y: number; wave: number }[] = [
  { id: "root", label: "Find roots", x: 70, y: 110, wave: 0 },
  { id: "evidence", label: "Collect evidence", x: 210, y: 110, wave: 1 },
  { id: "frontend", label: "Frontend", x: 370, y: 50, wave: 2 },
  { id: "backend", label: "Backend", x: 370, y: 170, wave: 2 },
  { id: "classifier", label: "Classify", x: 530, y: 110, wave: 3 },
  { id: "database", label: "Database", x: 700, y: 30, wave: 4 },
  { id: "infra", label: "Infrastructure", x: 700, y: 110, wave: 4 },
  { id: "env", label: "Environment", x: 700, y: 190, wave: 4 },
  { id: "readiness", label: "Readiness", x: 880, y: 110, wave: 5 },
];

const LINKS: [StageId, StageId][] = [
  ["root", "evidence"],
  ["evidence", "frontend"],
  ["evidence", "backend"],
  ["frontend", "classifier"],
  ["backend", "classifier"],
  ["classifier", "database"],
  ["classifier", "infra"],
  ["classifier", "env"],
  ["database", "readiness"],
  ["infra", "readiness"],
  ["env", "readiness"],
];

const pos = (id: StageId) => STAGES.find((s) => s.id === id)!;

interface Found {
  icon: IconType;
  ok?: boolean;
  text?: string;
}

function results(a: Analysis): Record<StageId, Found> {
  const fe = a.components.find((c) => c.type === "frontend");
  const be = a.components.find((c) => c.type === "backend");
  const evidence = a.components.reduce((n, c) => n + c.evidence.length, 0);
  const score = readinessScore(a.readiness.issues);
  return {
    root: { icon: LuFolderTree, text: a.repository_type === "monorepo" ? "monorepo" : "single" },
    evidence: { icon: LuScanSearch, text: `${evidence} signals` },
    frontend: fe ? { icon: frameworkIcon(fe.framework), ok: true } : { icon: LuCircleX, ok: false },
    backend: be ? { icon: frameworkIcon(be.framework), ok: true } : { icon: LuCircleX, ok: false },
    classifier: { icon: LuLayers, text: `${a.components.length} parts` },
    database: a.database.detected ? { icon: databaseIcon(a.database.engine), ok: true } : { icon: LuCircleX, ok: false },
    infra: { icon: DockerIcon, ok: a.infrastructure.dockerfile_detected },
    env: { icon: LuKeyRound, text: `${a.environment.required_variables.length} vars` },
    readiness: { icon: a.readiness.deployment_ready ? LuCircleCheck : LuCircleX, ok: a.readiness.deployment_ready, text: `${score}` },
  };
}

export function AnalyzerPipeline({ analysis, running, startedAt }: { analysis: Analysis | null; running: boolean; startedAt: number | null }) {
  const [now, setNow] = useState(performance.now());
  useEffect(() => {
    if (!running) return;
    const h = setInterval(() => setNow(performance.now()), 120);
    return () => clearInterval(h);
  }, [running]);

  // Estimated active wave while waiting: ~0.9s per wave, holding on the last one.
  const elapsed = running && startedAt ? (now - startedAt) / 1000 : 0;
  const activeWave = running ? Math.min(5, Math.floor(elapsed / 0.9)) : analysis ? 6 : -1;
  const found = analysis ? results(analysis) : null;

  return (
    <figure className="apipe" aria-label="Analyzer pipeline">
      <svg viewBox="0 -14 960 250">
        {LINKS.map(([a, b]) => {
          const p = pos(a);
          const q = pos(b);
          const lit = pos(b).wave <= activeWave;
          const flowing = pos(b).wave === activeWave && running;
          const mx = (p.x + q.x) / 2;
          return (
            <path
              key={a + b}
              d={`M${p.x},${p.y} C${mx},${p.y} ${mx},${q.y} ${q.x},${q.y}`}
              className={`apipe__link ${lit ? "is-lit" : ""} ${flowing ? "is-flowing" : ""}`}
            />
          );
        })}
        {STAGES.map((s) => {
          const state = s.wave < activeWave ? "done" : s.wave === activeWave && running ? "active" : analysis ? "done" : "idle";
          const f = found?.[s.id];
          const Icon = f?.icon;
          return (
            <g key={s.id} transform={`translate(${s.x},${s.y})`} className={`apipe__stage is-${state}`}>
              {state === "active" && <circle r="30" className="apipe__scan" />}
              <circle r="22" className="apipe__disc" />
              {f && Icon ? (
                <foreignObject x="-12" y="-12" width="24" height="24">
                  <div className={`apipe__icon ${f.ok === false ? "is-miss" : f.ok ? "is-hit" : ""}`}>
                    <Icon size={24} />
                  </div>
                </foreignObject>
              ) : (
                <circle r="4" className="apipe__core" />
              )}
              <text y="38" className="apipe__label">
                {s.label}
              </text>
              {f?.text &&
                (s.wave === 4 ? (
                  <text x="30" y="5" className="apipe__found apipe__found--side">
                    {f.text}
                  </text>
                ) : (
                  <text y="-30" className="apipe__found">
                    {f.text}
                  </text>
                ))}
            </g>
          );
        })}
      </svg>
    </figure>
  );
}
