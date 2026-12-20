import Link from "next/link";
import { ArrowRight } from "lucide-react";
import { cn } from "@/lib/utils";

interface AnnouncementPillProps {
  href: string;
  /** Short badge text, e.g. "New". */
  badge?: string;
  children: React.ReactNode;
  className?: string;
}

/** Launch-page style announcement link shown above a page headline. */
export function AnnouncementPill({ href, badge = "New", children, className }: AnnouncementPillProps) {
  return (
    <Link
      href={href}
      className={cn(
        "group inline-flex max-w-full items-center gap-2.5 rounded-full border border-line bg-surface/80 py-1 pl-1 pr-3 text-[13px] text-zinc-300 backdrop-blur-sm transition-colors duration-150 hover:border-line-hover hover:text-zinc-100",
        className
      )}
    >
      <span className="shrink-0 rounded-full bg-brand/15 px-2 py-1 font-pixel text-[11px] uppercase leading-none tracking-[0.02em] text-ai">{badge}</span>
      <span className="truncate">{children}</span>
      <ArrowRight
        className="h-3.5 w-3.5 shrink-0 text-zinc-500 transition-transform duration-150 group-hover:translate-x-0.5 group-hover:text-zinc-300"
        aria-hidden="true"
      />
    </Link>
  );
}

export default AnnouncementPill;
