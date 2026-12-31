"use client";

import { useLayoutEffect, useRef } from "react";
import Link from "next/link";
import { ArrowUpRight } from "lucide-react";
import StatusBadge from "@/components/ui/StatusBadge";
import { getDeploymentPhaseSummary } from "@/lib/deployment/deploymentStateModel";
import { describeDeploymentState } from "@/lib/deployment/stateCopy";
import { DeploymentState, Project } from "@/lib/api/types";
import {
  EASE_OUT_EXPO,
  animateElement,
  cancelElementAnimations,
  useMotionEngine,
} from "@/lib/motion-engine";

export const PROJECT_LIST_DESKTOP_COLS =
  "lg:grid-cols-[minmax(0,1.35fr)_minmax(0,1fr)_88px_204px] lg:gap-x-3 lg:gap-y-0 2xl:grid-cols-[minmax(0,1.4fr)_minmax(0,1.1fr)_96px_220px] 2xl:gap-x-4";

export function StatusDot({
  status,
  state,
}: {
  status: Project["status"];
  state?: DeploymentState | string;
}) {
  const { reducedMotion } = useMotionEngine();
  if (state) {
    const summary = getDeploymentPhaseSummary(state);
    const pulse = !reducedMotion ? " animate-pulse" : "";
    if (summary.isLive) {
      return (
        <span
          aria-hidden="true"
          className="h-2 w-2 shrink-0 rounded-full bg-emerald-400"
        />
      );
    }
    if (summary.isFailed) {
      return (
        <span
          aria-hidden="true"
          className="h-2 w-2 shrink-0 rounded-full bg-rose-400"
        />
      );
    }
    if (summary.isStopped) {
      return (
        <span
          aria-hidden="true"
          className="h-2 w-2 shrink-0 rounded-full bg-zinc-500"
        />
      );
    }
    if (summary.isRemediationWorking) {
      return (
        <span
          aria-hidden="true"
          className={`h-2 w-2 shrink-0 rounded-full bg-indigo-400${pulse}`}
        />
      );
    }
    if (summary.isActionRequired) {
      return (
        <span
          aria-hidden="true"
          className={`h-2 w-2 shrink-0 rounded-full bg-amber-400${pulse}`}
        />
      );
    }
    return (
      <span
        aria-hidden="true"
        className={`h-2 w-2 shrink-0 rounded-full bg-blue-400${pulse}`}
      />
    );
  }
  if (status === "Deployed") {
    return (
      <span
        aria-hidden="true"
        className="h-2 w-2 shrink-0 rounded-full bg-emerald-400"
      />
    );
  }
  if (status === "Failed") {
    return (
      <span
        aria-hidden="true"
        className="h-2 w-2 shrink-0 rounded-full bg-rose-400"
      />
    );
  }
  if (status === "Stopped") {
    return (
      <span
        aria-hidden="true"
        className="h-2 w-2 shrink-0 rounded-full bg-zinc-500"
      />
    );
  }
  return (
    <span
      aria-hidden="true"
      className={`h-2 w-2 shrink-0 rounded-full bg-blue-400${!reducedMotion ? " animate-pulse" : ""}`}
    />
  );
}

export function ProjectListRow({
  project,
  selected,
  onSelect,
  onOpen,
  onKeyNavigate,
  rowRef,
  staggerIndex,
}: {
  project: Project;
  selected: boolean;
  onSelect: () => void;
  onOpen: () => void;
  onKeyNavigate: (dir: 1 | -1) => void;
  rowRef?: (el: HTMLElement | null) => void;
  staggerIndex: number;
}) {
  const { reducedMotion } = useMotionEngine();
  const elRef = useRef<HTMLDivElement | null>(null);
  const hasEnteredRef = useRef(false);

  useLayoutEffect(() => {
    if (hasEnteredRef.current) return;
    hasEnteredRef.current = true;
    if (staggerIndex >= 9) return;

    const el = elRef.current;
    animateElement(
      el,
      [
        { opacity: 0, transform: "translate3d(0, 6px, 0)" },
        { opacity: 1, transform: "translate3d(0, 0, 0)" },
      ],
      {
        duration: 160,
        delay: staggerIndex * 22,
        easing: EASE_OUT_EXPO,
        fill: "backwards",
        channel: "row-enter",
        reducedMotion,
      }
    );
    return () => cancelElementAnimations(el, "row-enter");
  }, [reducedMotion, staggerIndex]);

  const setRefs = (node: HTMLDivElement | null) => {
    elRef.current = node;
    rowRef?.(node);
  };

  const stateDescriptor = project.state
    ? describeDeploymentState(project.state)
    : null;
  const projectHref = `/projects/${project.deployment_id || project.id}`;

  return (
    <div
      ref={setRefs}
      role="option"
      aria-selected={selected}
      tabIndex={0}
      onClick={onSelect}
      onDoubleClick={onOpen}
      onKeyDown={(e) => {
        if (e.key === "ArrowDown") {
          e.preventDefault();
          onKeyNavigate(1);
        } else if (e.key === "ArrowUp") {
          e.preventDefault();
          onKeyNavigate(-1);
        } else if (e.key === "Enter" || e.key === " ") {
          e.preventDefault();
          onSelect();
        }
      }}
      className={`group grid flex-1 cursor-pointer content-center grid-cols-[minmax(0,1fr)_auto] items-center gap-x-3 gap-y-1.5 px-4 py-3.5 transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-indigo-500/60 ${PROJECT_LIST_DESKTOP_COLS} ${
        selected
          ? "bg-elevated ring-1 ring-inset ring-indigo-500/40"
          : "hover:bg-raised"
      }`}
    >
      {/* Column 1: Deployment & Repository */}
      <div className="col-start-1 row-start-1 min-w-0 space-y-0.5">
        <div className="flex items-center gap-2.5">
          <StatusDot status={project.status} state={project.state} />
          <span className="truncate font-heading text-sm font-semibold text-zinc-100">
            {project.name}
          </span>
        </div>
        <p className="truncate pl-[18px] text-xs text-zinc-400">
          {project.repo || project.description}
        </p>
        {project.owner && (
          <p className={`truncate pl-[18px] text-xs ${project.owner.isMe ? "text-zinc-500" : "text-amber-300"}`}>
            Owner: {project.owner.isMe ? "you" : project.owner.name}
          </p>
        )}
      </div>

      {/* Column 2: Endpoint */}
      <div className="col-start-1 row-start-2 min-w-0 pl-[18px] lg:col-start-2 lg:row-start-1 lg:pl-0">
        {project.url && project.status === "Deployed" ? (
          <span
            title={project.url}
            className="inline-block max-w-full truncate rounded border border-line bg-canvas px-2 py-0.5 font-mono text-xs text-emerald-300"
          >
            {project.url.replace(/^https?:\/\//, "")}
          </span>
        ) : (
          <span
            title={stateDescriptor ? stateDescriptor.headline : "Not live yet"}
            className="block truncate font-mono text-xs text-zinc-400"
          >
            {stateDescriptor ? stateDescriptor.headline : "Not live yet"}
          </span>
        )}
      </div>

      {/* Column 3: Last Updated */}
      <div className="col-start-2 row-start-2 whitespace-nowrap text-right font-mono text-xs text-zinc-400 tabular-nums lg:col-start-3 lg:row-start-1 lg:text-left lg:text-zinc-400">
        {project.updated}
      </div>

      {/* Column 4: Status & Open Action */}
      <div className="col-start-2 row-start-1 flex min-w-0 items-center justify-end gap-2 overflow-hidden lg:col-start-4 lg:row-start-1">
        <StatusBadge
          state={
            project.state ||
            (project.status === "Deployed"
              ? "LIVE"
              : project.status === "Stopped"
                ? "STOPPED"
                : project.status === "Failed"
                  ? "FAILED"
                  : "BUILDING")
          }
          size="sm"
          className="max-w-[124px] whitespace-nowrap"
        />
        <Link
          href={projectHref}
          onClick={(e) => e.stopPropagation()}
          aria-label={`Open workspace for ${project.name}`}
          className="inline-flex h-7 shrink-0 items-center gap-1 rounded-md border border-line bg-sidebar px-2.5 font-mono text-xs font-medium text-zinc-300 transition-colors hover:border-line-hover hover:text-white"
        >
          <span>Open</span>
          <ArrowUpRight className="h-3 w-3" />
        </Link>
      </div>
    </div>
  );
}
