import React from "react";
import { cn } from "@/lib/utils";

export const CONTAINER = "mx-auto w-full max-w-[1480px] px-4 sm:px-6";

interface SectionProps extends React.HTMLAttributes<HTMLElement> {
  /** Adds a hairline above the section to separate it from the previous one. */
  divided?: boolean;
  /** Tighter vertical rhythm for compact bands (e.g. logo strips). */
  compact?: boolean;
  containerClassName?: string;
}

/** Marketing page section: consistent container width and vertical rhythm. */
export function Section({
  divided = false,
  compact = false,
  className,
  containerClassName,
  children,
  ...props
}: SectionProps) {
  return (
    <section
      className={cn(
        compact ? "py-12 sm:py-14" : "py-20 sm:py-28",
        divided && "border-t border-line-subtle",
        className
      )}
      {...props}
    >
      <div className={cn(CONTAINER, containerClassName)}>{children}</div>
    </section>
  );
}

interface SectionHeaderProps {
  title: React.ReactNode;
  lede?: React.ReactNode;
  /** Right-aligned slot on wide screens (e.g. a link or button). */
  action?: React.ReactNode;
  as?: "h1" | "h2";
  className?: string;
}

/** Left-aligned section title + lede. Deliberately no eyebrow/kicker. */
export function SectionHeader({
  title,
  lede,
  action,
  as: Heading = "h2",
  className,
}: SectionHeaderProps) {
  return (
    <div
      className={cn(
        "mb-12 flex flex-col gap-6 sm:mb-16 md:flex-row md:items-end md:justify-between",
        className
      )}
    >
      <div className="max-w-2xl">
        <Heading
          className={cn(
            "font-display display-tune text-zinc-50 text-balance",
            Heading === "h1" ? "text-h1 sm:text-display" : "text-h2 sm:text-h1"
          )}
        >
          {title}
        </Heading>
        {lede && (
          <p className="mt-4 max-w-xl text-base leading-relaxed text-zinc-400 text-pretty">
            {lede}
          </p>
        )}
      </div>
      {action && <div className="shrink-0">{action}</div>}
    </div>
  );
}

export default Section;
