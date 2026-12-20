"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { CONTAINER } from "@/components/marketing/Section";
import { cn } from "@/lib/utils";

const FEATURE_NAV = [
  { title: "Overview", href: "/features" },
  { title: "Scanner", href: "/features/scanner" },
  { title: "Sandbox", href: "/features/sandbox" },
  { title: "AI repair", href: "/features/remediation" },
  { title: "Sign-off", href: "/features/gatekeeper" },
];

/** Secondary navigation across the /features pages. */
export function FeatureTabs() {
  const pathname = usePathname();

  return (
    <div className="border-b border-line-subtle">
      <nav aria-label="Product sections" className={cn(CONTAINER, "flex gap-1 overflow-x-auto")}>
        {FEATURE_NAV.map((item) => {
          const isActive = pathname === item.href;
          return (
            <Link
              key={item.href}
              href={item.href}
              aria-current={isActive ? "page" : undefined}
              className={cn(
                "-mb-px shrink-0 whitespace-nowrap border-b px-3 py-3 text-sm transition-colors duration-150",
                isActive
                  ? "border-zinc-200 text-zinc-50"
                  : "border-transparent text-zinc-500 hover:text-zinc-200"
              )}
            >
              {item.title}
            </Link>
          );
        })}
      </nav>
    </div>
  );
}

export default FeatureTabs;
