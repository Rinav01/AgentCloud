"use client";

import React, { useId, useRef, useState } from "react";
import { motion } from "motion/react";
import { Section, SectionHeader } from "@/components/marketing/Section";
import { ProductFrame } from "@/components/marketing/ProductFrame";
import { useMotionEngine } from "@/lib/motion-engine";
import { cn } from "@/lib/utils";

interface FixExample {
  id: string;
  label: string;
  log: string;
  cause: string;
  file: string;
  context?: string;
  removed: string;
  added: string;
}

// Illustrative examples of common first-deploy failures and the kind of diff the agent proposes.
const EXAMPLES: FixExample[] = [
  {
    id: "fastapi",
    label: "FastAPI",
    log: "GET /healthz → connection refused on :8000",
    cause: "Uvicorn binds to 127.0.0.1, so nothing outside the container can reach it.",
    file: "main.py",
    context: 'if __name__ == "__main__":',
    removed: '    uvicorn.run(app, host="127.0.0.1")',
    added: '    uvicorn.run(app, host="0.0.0.0", port=8000)',
  },
  {
    id: "express",
    label: "Express",
    log: "Health check timed out: nothing listening on the exposed port",
    cause: "The server listens on a hard-coded port instead of the one the container provides.",
    file: "server.js",
    removed: "app.listen(3000);",
    added: "app.listen(process.env.PORT || 3000);",
  },
  {
    id: "nextjs",
    label: "Next.js",
    log: 'Error: Could not find a production build in the ".next" directory',
    cause: "The image starts the app without ever running the build step.",
    file: "Dockerfile",
    context: "COPY . .",
    removed: 'CMD ["npm", "start"]',
    added: 'RUN npm run build\nCMD ["npm", "start"]',
  },
  {
    id: "django",
    label: "Django",
    log: "DisallowedHost: Invalid HTTP_HOST header",
    cause: "ALLOWED_HOSTS only lists localhost, so the health check host is rejected.",
    file: "settings.py",
    removed: 'ALLOWED_HOSTS = ["localhost"]',
    added: 'ALLOWED_HOSTS = os.getenv("ALLOWED_HOSTS", "*").split(",")',
  },
  {
    id: "gin",
    label: "Gin",
    log: "listen tcp 127.0.0.1:8080 · health check: connection refused",
    cause: "The router listens on the loopback interface only.",
    file: "main.go",
    removed: 'r.Run("127.0.0.1:8080")',
    added: 'r.Run(":8080")',
  },
];

export default function FixExamples() {
  const { reducedMotion } = useMotionEngine();
  const [active, setActive] = useState(0);
  const tabRefs = useRef<(HTMLButtonElement | null)[]>([]);
  const baseId = useId();
  const ex = EXAMPLES[active];

  const onKeyDown = (e: React.KeyboardEvent) => {
    if (e.key !== "ArrowRight" && e.key !== "ArrowLeft") return;
    e.preventDefault();
    const next = (active + (e.key === "ArrowRight" ? 1 : -1) + EXAMPLES.length) % EXAMPLES.length;
    setActive(next);
    tabRefs.current[next]?.focus();
  };

  return (
    <Section divided>
      <SectionHeader
        title="Fixes, not just failures"
        lede="Examples of the first-deploy problems the agent handles on its own, and the diff it proposes for each. Every fix is re-tested in the sandbox before you see it."
      />

      <div className="grid gap-8 lg:grid-cols-12 lg:gap-12">
        <div className="min-w-0 lg:col-span-4">
          <div
            role="tablist"
            aria-label="Framework examples"
            onKeyDown={onKeyDown}
            className="flex gap-2 overflow-x-auto pb-1 lg:flex-col lg:overflow-visible"
          >
            {EXAMPLES.map((e, i) => {
              const selected = i === active;
              return (
                <button
                  key={e.id}
                  ref={(el) => {
                    tabRefs.current[i] = el;
                  }}
                  type="button"
                  role="tab"
                  id={`${baseId}-tab-${e.id}`}
                  aria-selected={selected}
                  aria-controls={`${baseId}-panel`}
                  tabIndex={selected ? 0 : -1}
                  onClick={() => setActive(i)}
                  className={cn(
                    "relative shrink-0 cursor-pointer rounded-lg border px-4 py-3 text-left transition-[border-color,background-color,color] duration-150 lg:w-full",
                    selected
                      ? "border-line-hover bg-surface text-zinc-50"
                      : "border-transparent text-zinc-500 hover:bg-surface/60 hover:text-zinc-200"
                  )}
                >
                  <span className="block text-sm font-medium">{e.label}</span>
                  <span className="mt-0.5 hidden truncate font-mono text-[12px] text-zinc-500 lg:block">{e.file}</span>
                </button>
              );
            })}
          </div>
        </div>

        <div className="min-w-0 lg:col-span-8">
          <div id={`${baseId}-panel`} role="tabpanel" aria-labelledby={`${baseId}-tab-${ex.id}`}>
            <motion.div
              key={ex.id}
              initial={reducedMotion ? false : { opacity: 0, y: 6 }}
              animate={{ opacity: 1, y: 0 }}
              transition={{ duration: 0.22, ease: [0.23, 1, 0.32, 1] }}
            >
              <ProductFrame
                title={`Example · ${ex.label}`}
                meta={<span className="text-zinc-500">attempt 1 of 3</span>}
                bodyClassName="p-0"
              >
                <motion.div
                  initial={reducedMotion ? false : { opacity: 0, x: -4 }}
                  animate={{ opacity: 1, x: 0 }}
                  transition={{ duration: 0.18, delay: 0.03, ease: [0.23, 1, 0.32, 1] }}
                  className="border-b border-line-subtle px-5 py-4 font-mono text-[13px]"
                >
                  <span className="select-none text-rose-400">✕ </span>
                  <span className="text-rose-300/90">{ex.log}</span>
                  <span
                    aria-hidden="true"
                    className={cn(
                      "ml-1.5 inline-block h-[11px] w-[5px] translate-y-[1px] bg-rose-400/70",
                      !reducedMotion && "ac-term-cursor"
                    )}
                  />
                </motion.div>
                <motion.div
                  initial={reducedMotion ? false : { opacity: 0 }}
                  animate={{ opacity: 1 }}
                  transition={{ duration: 0.18, delay: 0.1, ease: [0.23, 1, 0.32, 1] }}
                  className="border-b border-line-subtle px-5 py-4 text-sm text-zinc-300"
                >
                  <span className="text-ai">Cause:</span> {ex.cause}
                </motion.div>
                <div className="border-b border-line-subtle px-5 py-1.5 font-mono text-[12px] text-zinc-500">{ex.file}</div>
                <div className="overflow-x-auto font-mono text-[13px] leading-7">
                  <div className="min-w-max py-1">
                    {(() => {
                      let lineIdx = 0;
                      const diffDelay = (idx: number) => 0.16 + idx * 0.055;
                      return (
                        <>
                          {ex.context && (
                            <motion.div
                              initial={reducedMotion ? false : { opacity: 0, clipPath: "inset(0 100% 0 0)" }}
                              animate={{ opacity: 1, clipPath: "inset(0 0% 0 0)" }}
                              transition={{ duration: 0.22, delay: diffDelay(lineIdx++), ease: [0.23, 1, 0.32, 1] }}
                              className="whitespace-pre px-5 text-zinc-500"
                            >
                              {"  "}{ex.context}
                            </motion.div>
                          )}
                          {ex.removed.split("\n").map((l, i) => (
                            <motion.div
                              key={`r${i}`}
                              initial={reducedMotion ? false : { opacity: 0, clipPath: "inset(0 100% 0 0)" }}
                              animate={{ opacity: 1, clipPath: "inset(0 0% 0 0)" }}
                              transition={{ duration: 0.22, delay: diffDelay(lineIdx++), ease: [0.23, 1, 0.32, 1] }}
                              className="whitespace-pre bg-rose-500/[0.07] px-5 text-rose-300/90"
                            >
                              <span className="select-none text-rose-400/60">− </span>
                              {l}
                            </motion.div>
                          ))}
                          {ex.added.split("\n").map((l, i) => (
                            <motion.div
                              key={`a${i}`}
                              initial={reducedMotion ? false : { opacity: 0, clipPath: "inset(0 100% 0 0)" }}
                              animate={{ opacity: 1, clipPath: "inset(0 0% 0 0)" }}
                              transition={{ duration: 0.22, delay: diffDelay(lineIdx++), ease: [0.23, 1, 0.32, 1] }}
                              className="whitespace-pre bg-emerald-500/[0.07] px-5 text-emerald-300/90"
                            >
                              <span className="select-none text-emerald-400/60">+ </span>
                              {l}
                            </motion.div>
                          ))}
                        </>
                      );
                    })()}
                  </div>
                </div>
                <motion.div
                  initial={reducedMotion ? false : { opacity: 0 }}
                  animate={{ opacity: 1 }}
                  transition={{ duration: 0.2, delay: 0.34, ease: [0.23, 1, 0.32, 1] }}
                  className="flex items-center justify-between gap-4 border-t border-line-subtle px-5 py-3 text-sm"
                >
                  <span className="inline-flex items-center gap-2 text-zinc-400">
                    <span className="relative inline-flex h-1.5 w-1.5" aria-hidden="true">
                      <span
                        className={cn(
                          "absolute inset-0 rounded-full bg-success/60",
                          !reducedMotion && "ac-term-pulse-dot"
                        )}
                      />
                      <span className="relative h-1.5 w-1.5 rounded-full bg-success" />
                    </span>
                    <span>
                      Re-tested in the sandbox: <span className="text-success">health check passing</span>
                    </span>
                  </span>
                  <span className="hidden text-[12px] text-zinc-600 sm:inline">ready for review</span>
                </motion.div>
              </ProductFrame>
            </motion.div>
          </div>
        </div>
      </div>
    </Section>
  );
}
