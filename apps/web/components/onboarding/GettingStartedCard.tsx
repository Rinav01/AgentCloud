"use client";

import React, { useLayoutEffect, useRef } from "react";
import Link from "next/link";
import {
  CheckCircle2,
  Circle,
  Sparkles,
  X,
  ArrowRight,
  GitBranch,
  Rocket,
  KeyRound,
  Globe,
} from "lucide-react";
import HelpTip from "@/components/ui/HelpTip";
import {
  SPRING_MICRO,
  animateSpring,
  cancelElementAnimations,
  useMotionEngine,
} from "@/lib/motion-engine";
import type { Project } from "@/lib/api/types";

function StepStatusIcon({ done }: { done: boolean }) {
  const { reducedMotion } = useMotionEngine();
  const iconRef = useRef<HTMLSpanElement | null>(null);
  const prevDoneRef = useRef(done);

  useLayoutEffect(() => {
    const el = iconRef.current;
    if (!prevDoneRef.current && done) {
      animateSpring(
        el,
        { scaleX: 0.72, scaleY: 0.72 },
        { scaleX: 1, scaleY: 1 },
        {
          spring: SPRING_MICRO,
          channel: "check-pop",
          reducedMotion,
        }
      );
    }
    prevDoneRef.current = done;
    return () => cancelElementAnimations(el, "check-pop");
  }, [done, reducedMotion]);

  return (
    <span ref={iconRef} className="inline-flex items-center justify-center">
      {done ? (
        <CheckCircle2 className="h-4 w-4 text-emerald-400" />
      ) : (
        <Circle className="h-4 w-4 text-zinc-600" />
      )}
    </span>
  );
}

interface GettingStartedCardProps {
  projects: Project[];
  githubConnected: boolean;
  onDismiss: () => void;
}

export default function GettingStartedCard({
  projects,
  githubConnected,
  onDismiss,
}: GettingStartedCardProps) {
  const hasAnyProject = projects.length > 0;
  const hasDeployedProject = projects.some((p) => p.status === "Deployed");
  const waitingSecretsProject = projects.find(
    (p) => p.state === "AWAITING_SECRETS"
  );
  const secretsStepDone =
    hasDeployedProject ||
    (hasAnyProject &&
      !waitingSecretsProject &&
      projects.some(
        (p) => p.status === "Processing" || p.status === "Deployed"
      ));
  const liveProject = projects.find((p) => p.status === "Deployed" && p.url);

  const steps = [
    {
      id: "connect-repo",
      title: "Connect GitHub or pick a demo repo",
      desc: "Link your GitHub App once, or paste any public repository URL — no extra config needed.",
      done: githubConnected || hasAnyProject,
      href: "/projects/new",
      cta: "Connect / Pick Repo",
      icon: GitBranch,
    },
    {
      id: "first-deploy",
      title: "Launch your first repository",
      desc: "AgentCloud scans your framework (FastAPI, Next.js, Node, Go) and tests it inside an isolated 512 MB sandbox.",
      done: hasAnyProject,
      href: "/projects/new",
      cta: "New Deployment",
      icon: Rocket,
    },
    {
      id: "secrets-or-skip",
      title: "Configure environment secrets (or skip database)",
      desc: "Paste API keys or DB URLs if your app needs them, or click Skip Database for static/stateless apps.",
      done: secretsStepDone,
      href: waitingSecretsProject
        ? `/projects/${waitingSecretsProject.deployment_id || waitingSecretsProject.id}`
        : "/projects/new",
      cta: waitingSecretsProject ? "Add Secrets" : "Learn More",
      icon: KeyRound,
    },
    {
      id: "open-live",
      title: "Open your verified HTTPS URL",
      desc: "Once health checks pass HTTP 2xx, click your live subdomain to share with teammates or judges.",
      done: hasDeployedProject,
      href: liveProject
        ? liveProject.url!
        : projects[0]
          ? `/projects/${projects[0].deployment_id || projects[0].id}`
          : "/projects/new",
      external: Boolean(liveProject?.url),
      cta: liveProject?.url ? "Open Live App" : "View Status",
      icon: Globe,
    },
  ];

  const completedCount = steps.filter((s) => s.done).length;
  const pct = Math.round((completedCount / steps.length) * 100);

  return (
    <section
      aria-label="Getting started checklist"
      className="mt-6 overflow-hidden rounded-2xl border border-indigo-500/30 bg-gradient-to-br from-indigo-950/25 via-[#121215] to-[#121215] p-5 sm:p-6"
    >
      <div className="flex flex-wrap items-start justify-between gap-4">
        <div className="space-y-1">
          <div className="flex items-center gap-2">
            <span className="inline-flex items-center gap-1.5 rounded-full border border-indigo-500/30 bg-indigo-500/15 px-2.5 py-0.5 font-mono text-[10px] font-semibold uppercase tracking-wider text-indigo-300">
              <Sparkles className="h-3 w-3" />
              First-Time Launch Guide
            </span>
            <HelpTip
              title="How AgentCloud deploys your project"
              body="1) Scan checks your language and dependencies. 2) Sandbox runs your build safely in isolation. 3) Gate lets you verify secrets and approve launch. 4) Live routes HTTPS traffic to your container."
              docsHref="/docs#deploy-repo"
              docsLabel="Read quickstart guide"
            />
          </div>
          <h2 className="font-heading text-lg font-bold text-white">
            Get your app live in 4 guided steps
          </h2>
          <p className="text-xs text-zinc-400">
            {completedCount} of {steps.length} complete &middot; progress saves automatically to your account.
          </p>
        </div>

        <button
          type="button"
          onClick={onDismiss}
          aria-label="Dismiss getting started guide"
          className="inline-flex items-center gap-1.5 rounded-lg border border-zinc-800 bg-zinc-900/80 px-2.5 py-1.5 font-mono text-[11px] text-zinc-400 transition-colors hover:border-zinc-700 hover:text-zinc-200 cursor-pointer"
        >
          <X className="h-3.5 w-3.5" />
          <span>Dismiss</span>
        </button>
      </div>

      {/* Progress bar */}
      <div className="mt-4 h-1.5 w-full overflow-hidden rounded-full bg-zinc-800">
        <div
          className="h-full rounded-full bg-gradient-to-r from-indigo-500 to-emerald-400 transition-[width] duration-500 ease-out"
          style={{ width: `${pct}%` }}
        />
      </div>

      {/* Steps grid */}
      <div className="mt-4 grid grid-cols-1 gap-3 sm:grid-cols-2 xl:grid-cols-4">
        {steps.map((s) => {
          const Icon = s.icon;
          const cardInner = (
            <div
              className={`flex h-full flex-col justify-between rounded-xl border p-3.5 transition-all ${
                s.done
                  ? "border-emerald-500/25 bg-emerald-950/10"
                  : "border-zinc-800 bg-[#0d0d11] hover:border-zinc-700"
              }`}
            >
              <div>
                <div className="flex items-center justify-between gap-2">
                  <span
                    className={`flex h-7 w-7 items-center justify-center rounded-lg border ${
                      s.done
                        ? "border-emerald-500/30 bg-emerald-500/15 text-emerald-300"
                        : "border-zinc-800 bg-zinc-900 text-zinc-300"
                    }`}
                  >
                    <Icon className="h-3.5 w-3.5" />
                  </span>
                  <StepStatusIcon done={s.done} />
                </div>
                <h3 className="mt-2.5 text-xs font-semibold text-zinc-100">
                  {s.title}
                </h3>
                <p className="mt-1 text-[11px] leading-relaxed text-zinc-400">
                  {s.desc}
                </p>
              </div>
              {!s.done && (
                <span className="mt-3 inline-flex items-center gap-1 font-mono text-[11px] font-medium text-indigo-300">
                  <span>{s.cta}</span>
                  <ArrowRight className="h-3 w-3" />
                </span>
              )}
            </div>
          );

          if (s.external) {
            return (
              <a
                key={s.id}
                href={s.href}
                target="_blank"
                rel="noreferrer"
                className="block h-full"
              >
                {cardInner}
              </a>
            );
          }

          return (
            <Link key={s.id} href={s.href} className="block h-full">
              {cardInner}
            </Link>
          );
        })}
      </div>
    </section>
  );
}
