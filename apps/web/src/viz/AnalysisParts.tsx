import { useState } from "react";
import {
  LuBot,
  LuCircleAlert,
  LuCircleCheck,
  LuCircleX,
  LuCog,
  LuInfo,
  LuKeyRound,
  LuTriangleAlert,
  LuUser,
} from "react-icons/lu";
import type { Analysis, ComponentInfo, ReadinessIssue } from "../api/types";
import { titleCase } from "../lib/format";
import { databaseIcon, DockerIcon, frameworkIcon, languageIcon, NginxIcon, packageManagerIcon } from "../ui/icons";

// ------------------------------------------------------------------ Components

export function ComponentCard({ c }: { c: ComponentInfo }) {
  const F = frameworkIcon(c.framework);
  const Lang = languageIcon(c.language);
  const PM = packageManagerIcon(c.package_manager);
  return (
    <article className={`comp comp--${c.type}`}>
      <div className="comp__logo">
        <F aria-hidden />
      </div>
      <div className="comp__body">
        <h4>
          {c.framework ?? "Unknown framework"} <span className="muted">{c.type}</span>
        </h4>
        <div className="comp__path">
          <code>{c.root === "." ? "/" : `/${c.root}`}</code>
        </div>
        <div className="comp__chips">
          <span className="chip" title={c.language ?? ""}>
            <Lang aria-hidden /> {c.language ?? "–"}
          </span>
          <span className="chip" title={c.package_manager ?? ""}>
            <PM aria-hidden /> {c.package_manager ?? "–"}
          </span>
          <span className={`chip ${c.port ? "" : "chip--miss"}`}>port {c.port ?? "?"}</span>
        </div>
        <dl className="comp__cmds">
          <dt>Build</dt>
          <dd>{c.build_command ? <code>{c.build_command}</code> : <span className="miss">not found</span>}</dd>
          <dt>Start</dt>
          <dd>{c.start_command ? <code>{c.start_command}</code> : <span className="miss">not found</span>}</dd>
        </dl>
        <div className="meter" aria-label={`Confidence ${Math.round(c.confidence * 100)}%`}>
          <span style={{ width: `${Math.round(c.confidence * 100)}%` }} />
        </div>
        <div className="meter__label muted">{Math.round(c.confidence * 100)}% confident</div>
      </div>
    </article>
  );
}

// ------------------------------------------------------------------ Issues

const SEV_ICON = { error: LuCircleX, warning: LuTriangleAlert, info: LuInfo } as const;

/**
 * Issues grouped by the part of the app they affect. The small avatar on each
 * tile says who resolves it: the robot means the AI agent may fix it in the
 * sandbox; the person means you need to act (usually a secret).
 */
export function IssueBoard({ issues, resolved = [] }: { issues: ReadinessIssue[]; resolved?: string[] }) {
  const [open, setOpen] = useState<string | null>(null);
  const groups = new Map<string, ReadinessIssue[]>();
  for (const i of issues) groups.set(i.component, [...(groups.get(i.component) ?? []), i]);
  if (!issues.length)
    return (
      <div className="empty">
        <LuCircleCheck /> No issues found. This repo is ready to deploy.
      </div>
    );

  return (
    <div className="issues">
      <div className="issues__legend muted">
        <span>
          <LuBot /> AI can fix
        </span>
        <span>
          <LuUser /> Needs you
        </span>
        <span>
          <span className="issues__blockswatch" /> Blocks deployment
        </span>
      </div>
      <div className="issues__cols">
        {[...groups.entries()].map(([component, list]) => (
          <section key={component} className="issues__col">
            <h5>{titleCase(component)}</h5>
            {list.map((i) => {
              const sev = (i.severity in SEV_ICON ? i.severity : "info") as keyof typeof SEV_ICON;
              const Icon = SEV_ICON[sev];
              const Who = i.resolution.agent_allowed ? LuBot : LuUser;
              const done = resolved.includes(i.id);
              return (
                <button
                  key={i.id}
                  className={`issue is-${sev} ${i.deployment_blocking ? "is-blocking" : ""} ${done ? "is-done" : ""}`}
                  onClick={() => setOpen(open === i.id ? null : i.id)}
                  aria-expanded={open === i.id}
                >
                  <span className="issue__sev">{done ? <LuCircleCheck /> : <Icon />}</span>
                  <span className="issue__title">{titleCase(i.id)}</span>
                  <span className={`issue__who ${i.resolution.agent_allowed ? "is-ai" : "is-you"}`} title={i.resolution.agent_allowed ? "AI can fix" : "Needs you"}>
                    <Who />
                  </span>
                  {open === i.id && (
                    <span className="issue__detail">
                      {i.message}
                      {i.resolution.target_path && (
                        <span className="issue__target">
                          Fix creates <code>{i.resolution.target_path}</code>
                        </span>
                      )}
                    </span>
                  )}
                </button>
              );
            })}
          </section>
        ))}
      </div>
    </div>
  );
}

// ------------------------------------------------------------------ Infrastructure + database

export function InfraTiles({ a }: { a: Analysis }) {
  const db = a.database;
  const DB = databaseIcon(db.engine);
  const tiles = [
    { icon: DockerIcon, name: "Dockerfile", ok: a.infrastructure.dockerfile_detected, detail: a.infrastructure.dockerfiles.map((d) => d.path).join(", ") },
    { icon: DockerIcon, name: "Compose", ok: a.infrastructure.compose_detected, detail: a.infrastructure.compose_files.map((c) => `${c.services.length} services`).join(", ") },
    { icon: NginxIcon, name: "Nginx", ok: a.infrastructure.nginx_detected, detail: "" },
    { icon: DB, name: db.engine_display ?? "Database", ok: db.detected, detail: db.orm_display ? `via ${db.orm_display}` : "" },
    { icon: LuCog, name: "Migrations", ok: db.migrations.detected, detail: db.migrations.tool_display ?? "" },
  ];
  return (
    <div className="tiles">
      {tiles.map((t) => (
        <div key={t.name} className={`tile ${t.ok ? "is-ok" : "is-miss"}`}>
          <t.icon className="tile__icon" aria-hidden />
          <span className="tile__name">{t.name}</span>
          <span className="tile__state">{t.ok ? <LuCircleCheck aria-label="present" /> : <LuCircleAlert aria-label="missing" />}</span>
          {t.detail && <span className="tile__detail muted">{t.detail}</span>}
        </div>
      ))}
    </div>
  );
}

export function EnvGrid({ a }: { a: Analysis }) {
  const vars = a.environment.required_variables;
  const missing = new Set(a.environment.missing_secrets);
  if (!vars.length) return <div className="empty muted">No environment variables detected.</div>;
  return (
    <ul className="envgrid">
      {vars.map((v) => {
        const isMissing = !v.provided && (missing.has(v.key) || v.secret);
        return (
          <li key={v.key} className={`env ${v.provided ? "is-ok" : isMissing ? "is-missing" : "is-open"}`} title={v.sources.join(", ")}>
            {v.secret ? <LuKeyRound aria-label="secret" /> : <LuCog aria-label="config" />}
            <code>{v.key}</code>
            <span className="env__state">{v.provided ? <LuCircleCheck aria-label="provided" /> : v.default ? "default" : <LuCircleAlert aria-label="missing" />}</span>
          </li>
        );
      })}
    </ul>
  );
}
