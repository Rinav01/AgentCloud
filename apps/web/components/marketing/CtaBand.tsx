import { ArrowRight } from "lucide-react";
import { ButtonLink } from "@/components/ui/Button";
import { CONTAINER } from "./Section";
import { cn } from "@/lib/utils";

/** Closing call to action used at the bottom of secondary marketing pages. */
export function CtaBand({ className }: { className?: string }) {
  return (
    <section className={cn("border-t border-line-subtle", className)}>
      <div className={cn(CONTAINER, "py-16 sm:py-20")}>
        <div className="corner-tick relative overflow-hidden rounded-2xl border border-dashed border-white/15 bg-surface px-6 py-12 sm:px-12 sm:py-14">
          <div
            aria-hidden="true"
            className="pointer-events-none absolute inset-0 bg-[linear-gradient(to_right,#18181b_1px,transparent_1px),linear-gradient(to_bottom,#18181b_1px,transparent_1px)] bg-[size:3rem_3rem] opacity-60 [mask-image:radial-gradient(ellipse_60%_80%_at_100%_50%,#000_30%,transparent_100%)]"
          />
          <div
            aria-hidden="true"
            className="pointer-events-none absolute -right-24 top-1/2 h-80 w-80 -translate-y-1/2 rounded-full bg-[radial-gradient(closest-side,rgba(99,102,241,0.18),transparent)]"
          />
          <div className="relative flex flex-col gap-8 md:flex-row md:items-center md:justify-between">
            <div className="max-w-xl">
              <h2 className="font-display display-tune text-h2 text-zinc-50 text-balance">
                Ship your next repository{" "}
                <span className="text-brand-gradient">today</span>
              </h2>
              <p className="mt-3 text-base leading-relaxed text-zinc-400">
                Install the GitHub app, pick a repository, and watch every step until it is live.
              </p>
            </div>
            <div className="flex shrink-0 flex-col gap-3 sm:flex-row">
              <ButtonLink href="/projects/new" variant="pixel" size="xl" rightIcon={<ArrowRight className="h-4 w-4" />}>
                Deploy a repository
              </ButtonLink>
              <ButtonLink href="/docs" variant="pixel-outline" size="xl">
                Read the docs
              </ButtonLink>
            </div>
          </div>
        </div>
      </div>
    </section>
  );
}

export default CtaBand;
