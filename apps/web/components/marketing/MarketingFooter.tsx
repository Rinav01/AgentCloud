import Link from "next/link";
import AgentCloudLogo from "@/components/ui/AgentCloudLogo";
import { CONTAINER } from "./Section";
import { CopyrightYear } from "./CopyrightYear";

const COLUMNS: { title: string; links: { label: string; href: string }[] }[] = [
  {
    title: "Product",
    links: [
      { label: "How it works", href: "/#how" },
      { label: "Features", href: "/features" },
      { label: "Architecture tour", href: "/services" },
    ],
  },
  {
    title: "Resources",
    links: [
      { label: "Documentation", href: "/docs" },
      { label: "System status", href: "/status" },
    ],
  },
  {
    title: "Company",
    links: [
      { label: "About", href: "/about" },
      { label: "Legal", href: "/legal" },
    ],
  },
];

export function MarketingFooter() {
  return (
    <footer className="relative overflow-hidden border-t border-line-subtle">
      {/* Oversized wordmark behind the footer content (adds no height), cropped by the bottom edge */}
      <div
        aria-hidden="true"
        className={`pointer-events-none absolute inset-x-0 bottom-0 select-none ${CONTAINER} translate-y-[0.3em] bg-gradient-to-b from-zinc-800/70 to-transparent bg-clip-text font-heading text-[clamp(4rem,17vw,15rem)] font-semibold leading-none tracking-[-0.05em] text-transparent`}
      >
        AgentCloud
      </div>
      <div className={`relative ${CONTAINER} py-14`}>
        <div className="grid grid-cols-2 gap-10 md:grid-cols-5">
          <div className="col-span-2">
            <Link href="/" className="group inline-flex items-center gap-2.5 text-zinc-100">
              <AgentCloudLogo size={24} animation="ambient" />
              <span className="font-heading text-sm font-semibold">AgentCloud</span>
            </Link>
            <p className="mt-4 max-w-xs text-sm leading-relaxed text-zinc-500">
              From GitHub repository to a verified HTTPS endpoint, with an AI
              agent that fixes failed builds.
            </p>
          </div>

          {COLUMNS.map((col) => (
            <div key={col.title}>
              <h3 className="text-xs font-medium text-zinc-300">{col.title}</h3>
              <ul className="mt-4 space-y-3">
                {col.links.map((link) => (
                  <li key={link.href}>
                    <Link
                      href={link.href}
                      className="text-sm text-zinc-500 transition-colors duration-150 hover:text-zinc-100"
                    >
                      {link.label}
                    </Link>
                  </li>
                ))}
              </ul>
            </div>
          ))}
        </div>

        <div className="mt-14 flex flex-col gap-2 border-t border-line-subtle pt-6 text-xs text-zinc-600 sm:flex-row sm:items-center sm:justify-between">
          <span>© <CopyrightYear /> AgentCloud</span>
          <span>Built for teams shipping their first deploy and their hundredth.</span>
        </div>
      </div>

    </footer>
  );
}

export default MarketingFooter;
