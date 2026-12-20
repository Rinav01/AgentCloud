"use client";

import React, { useState } from "react";
import Link from "next/link";
import { ArrowLeft, ArrowRight, type LucideIcon } from "lucide-react";
import { ProductFrame } from "@/components/marketing/ProductFrame";
import { ButtonLink } from "@/components/ui/Button";
import { cn } from "@/lib/utils";

export interface WorkbenchStep {
  id: string;
  number: string;
  title: string;
  summary: string;
  details: string;
  tags?: string[];
  outputSnippet?: string;
}

export interface WorkbenchTab {
  id: string;
  label: string;
  icon?: LucideIcon;
  badge?: string;
  content: React.ReactNode;
}

export interface InteractiveFeatureWorkbenchProps {
  phaseNumber: string;
  /** @deprecated No longer rendered. */
  phaseBadge?: string;
  /** @deprecated No longer rendered: feature pages share one neutral palette. */
  accentColor?: "cyan" | "blue" | "purple" | "emerald";
  title: string;
  description: string;
  steps: WorkbenchStep[];
  tabs: WorkbenchTab[];
  quickSpecs: Array<{ label: string; value: string; icon?: LucideIcon }>;
  prevLink?: { title: string; href: string };
  nextLink?: { title: string; href: string };
}

export default function InteractiveFeatureWorkbench({
  phaseNumber,
  title,
  description,
  steps,
  tabs,
  quickSpecs,
  prevLink,
  nextLink,
}: InteractiveFeatureWorkbenchProps) {
  const [activeStepId, setActiveStepId] = useState<string>(steps[0]?.id || "");
  const [activeTabId, setActiveTabId] = useState<string>(tabs[0]?.id || "");
  const currentTab = tabs.find((t) => t.id === activeTabId) || tabs[0];

  return (
    <div>
      {/* Header */}
      <header className="max-w-3xl">
        <span className="mb-6 inline-flex items-center gap-2 rounded-full border border-line bg-surface/80 px-3 py-1 text-[13px] text-zinc-400">
          <span className="font-mono text-[12px] text-zinc-300">{phaseNumber}</span>
          <span aria-hidden="true" className="h-3 w-px bg-line-hover" />
          Step {Number(phaseNumber)} of 4
        </span>
        <h1 className="font-display display-tune text-h1 text-zinc-50 text-balance sm:text-display">
          {title}
        </h1>
        <p className="mt-5 max-w-2xl text-lg leading-relaxed text-zinc-400 text-pretty">{description}</p>
        <div className="mt-8 flex flex-col gap-3 sm:flex-row">
          <ButtonLink href="/projects/new" variant="pixel" size="lg" rightIcon={<ArrowRight className="h-4 w-4" />}>
            Deploy a repository
          </ButtonLink>
          <ButtonLink href="/docs" variant="pixel-outline" size="lg">
            Read the docs
          </ButtonLink>
        </div>
      </header>

      {quickSpecs.length > 0 && (
        <dl className="mt-10 grid max-w-3xl grid-cols-1 gap-px overflow-hidden rounded-xl border border-line bg-line-subtle sm:grid-cols-3">
          {quickSpecs.map((spec) => (
            <div key={spec.label} className="bg-canvas px-5 py-4">
              <dt className="text-xs text-zinc-500">{spec.label}</dt>
              <dd className="mt-1 text-sm font-medium text-zinc-100">{spec.value}</dd>
            </div>
          ))}
        </dl>
      )}

      {/* Body */}
      <div className="mt-16 grid grid-cols-1 items-start gap-10 lg:grid-cols-12 lg:gap-14">
        <div className="lg:col-span-5">
          <h2 className="font-heading text-h3 font-semibold text-zinc-50">How it works</h2>
          <ol className="mt-6 border-t border-line-subtle">
            {steps.map((step) => {
              const selected = activeStepId === step.id;
              return (
                <li key={step.id} className="border-b border-line-subtle">
                  <button
                    type="button"
                    onClick={() => setActiveStepId(step.id)}
                    aria-expanded={selected}
                    className="group flex w-full cursor-pointer gap-4 py-5 text-left"
                  >
                    <span
                      className={cn(
                        "pt-0.5 font-mono text-sm tabular-nums transition-colors duration-150",
                        selected ? "text-zinc-200" : "text-zinc-600"
                      )}
                    >
                      {step.number}
                    </span>
                    <span className="min-w-0 flex-1">
                      <span
                        className={cn(
                          "block text-[15px] font-medium transition-colors duration-150",
                          selected ? "text-zinc-50" : "text-zinc-300 group-hover:text-zinc-100"
                        )}
                      >
                        {step.title}
                      </span>
                      <span className="mt-1 block text-sm leading-relaxed text-zinc-500">
                        {step.summary}
                      </span>
                      {selected && (
                        <span className="mt-3 block text-sm leading-relaxed text-zinc-400">
                          {step.details}
                          {step.tags && step.tags.length > 0 && (
                            <span className="mt-3 flex flex-wrap gap-1.5">
                              {step.tags.map((t) => (
                                <span
                                  key={t}
                                  className="rounded-md border border-line-subtle bg-sunken px-2 py-0.5 font-mono text-[12px] text-zinc-400"
                                >
                                  {t}
                                </span>
                              ))}
                            </span>
                          )}
                        </span>
                      )}
                    </span>
                  </button>
                </li>
              );
            })}
          </ol>
        </div>

        <div className="min-w-0 lg:sticky lg:top-24 lg:col-span-7">
          <ProductFrame
            title={`Example output · step ${phaseNumber.replace(/^0/, "")} of 4`}
            bodyClassName="p-0"
          >
            <div
              role="tablist"
              aria-label="Example output views"
              className="flex gap-1 overflow-x-auto border-b border-line-subtle px-3"
            >
              {tabs.map((tab) => {
                const isActive = currentTab?.id === tab.id;
                return (
                  <button
                    key={tab.id}
                    type="button"
                    role="tab"
                    aria-selected={isActive}
                    onClick={() => setActiveTabId(tab.id)}
                    className={cn(
                      "-mb-px shrink-0 cursor-pointer whitespace-nowrap border-b px-3 py-2.5 text-sm transition-colors duration-150",
                      isActive
                        ? "border-zinc-200 text-zinc-50"
                        : "border-transparent text-zinc-500 hover:text-zinc-200"
                    )}
                  >
                    {tab.label}
                  </button>
                );
              })}
            </div>
            <div
              role="tabpanel"
              className="min-h-[420px] overflow-x-auto bg-canvas p-5 font-mono text-[13px] leading-relaxed text-zinc-300"
            >
              {currentTab?.content}
            </div>
          </ProductFrame>
        </div>
      </div>

      {/* Pager */}
      {(prevLink || nextLink) && (
        <nav
          aria-label="Feature pages"
          className="mt-20 grid gap-4 border-t border-line-subtle pt-8 sm:grid-cols-2"
        >
          {prevLink ? (
            <Link
              href={prevLink.href}
              className="group rounded-xl border border-line px-5 py-4 transition-colors duration-150 hover:border-line-hover"
            >
              <span className="flex items-center gap-1.5 text-xs text-zinc-500">
                <ArrowLeft className="h-3.5 w-3.5" /> Previous
              </span>
              <span className="mt-1 block text-[15px] font-medium text-zinc-200 group-hover:text-white">
                {prevLink.title}
              </span>
            </Link>
          ) : (
            <span />
          )}
          {nextLink && (
            <Link
              href={nextLink.href}
              className="group rounded-xl border border-line px-5 py-4 text-right transition-colors duration-150 hover:border-line-hover"
            >
              <span className="flex items-center justify-end gap-1.5 text-xs text-zinc-500">
                Next <ArrowRight className="h-3.5 w-3.5" />
              </span>
              <span className="mt-1 block text-[15px] font-medium text-zinc-200 group-hover:text-white">
                {nextLink.title}
              </span>
            </Link>
          )}
        </nav>
      )}
    </div>
  );
}
