import Link from "next/link";
import {
  ArrowUpRight,
  Boxes,
  BrainCircuit,
  Database,
  FileSearch,
  Globe,
  KeyRound,
  ShieldCheck,
  SquareTerminal,
  Wrench,
} from "lucide-react";
import { Section, SectionHeader } from "@/components/marketing/Section";

// Each capability maps to shipped code:
//   scanner            services/repo-scanner
//   sandbox            services/docker-tester
//   repair             services/repo-scanner/agent (remediation agent)
//   memory             apps/backend/hindsight_memory.py (per user, off until turned on in the profile)
//   live logs          apps/web/lib/hooks/useDeploymentStream.ts (EventSource)
//   databases/secrets  repo-scanner detection + provisioning
//   sign-off           gatekeeper (workspace artifact hash)
//   HTTPS + health     Traefik routing + health probes
const CAPABILITIES = [
  {
    icon: FileSearch,
    title: "Repository scanner",
    body: "Finds the framework, entrypoint, port and build command without running your code.",
    href: "/features/scanner",
  },
  {
    icon: Boxes,
    title: "Sandboxed builds",
    body: "Each build runs in its own resource-limited container and must pass a health check.",
    href: "/features/sandbox",
  },
  {
    icon: Wrench,
    title: "AI repair",
    body: "Reads the logs, proposes the smallest fix, and re-tests it. Up to three attempts.",
    href: "/features/remediation",
  },
  {
    icon: BrainCircuit,
    title: "Agent memory",
    body: "Turn it on, and fixes that worked before are recalled when a similar failure shows up again.",
    href: "/features/remediation",
    badge: "New",
  },
  {
    icon: SquareTerminal,
    title: "Live logs",
    body: "Every stage streams to your browser while it runs, so you are never waiting blind.",
    href: "/docs",
  },
  {
    icon: Database,
    title: "Managed databases",
    body: "Detected from your code and provisioned automatically when the app needs one.",
    href: "/docs",
  },
  {
    icon: KeyRound,
    title: "Secrets detection",
    body: "You are only asked for the environment variables your app actually reads.",
    href: "/features/scanner",
  },
  {
    icon: ShieldCheck,
    title: "Sign-off",
    body: "Optionally approve a release. The approval is tied to the exact code that was tested.",
    href: "/features/gatekeeper",
  },
  {
    icon: Globe,
    title: "HTTPS and health checks",
    body: "Every live app gets its own subdomain and regular health probes from day one.",
    href: "/status",
  },
];

export default function CapabilityGrid() {
  return (
    <Section divided>
      <SectionHeader
        title="Everything between git push and production"
        lede="The pieces a first deploy usually needs, built in and switched on."
      />
      <ul className="grid gap-px overflow-hidden rounded-2xl border border-line bg-line-subtle sm:grid-cols-2 lg:grid-cols-3">
        {CAPABILITIES.map(({ icon: Icon, title, body, href, badge }) => (
          <li key={title} className="bg-canvas">
            <Link
              href={href}
              className="corner-tick group relative flex h-full flex-col p-6 transition-colors duration-200 hover:bg-[#0d0d13] sm:p-7"
            >
              <div className="flex items-center justify-between">
                <span className="flex h-9 w-9 items-center justify-center rounded-lg border border-line-subtle bg-surface text-zinc-300 transition-colors duration-150 group-hover:border-line group-hover:text-zinc-100">
                  <Icon className="h-[18px] w-[18px]" aria-hidden="true" />
                </span>
                <ArrowUpRight
                  className="h-4 w-4 text-zinc-700 transition-[color,transform] duration-150 group-hover:-translate-y-0.5 group-hover:translate-x-0.5 group-hover:text-zinc-300"
                  aria-hidden="true"
                />
              </div>
              <h3 className="mt-5 flex items-center gap-2 text-[15px] font-medium text-zinc-50">
                {title}
                {badge && (
                  <span className="rounded-[2px] border border-dashed border-ai/40 px-1.5 py-0.5 font-pixel text-[10px] uppercase leading-none text-ai">{badge}</span>
                )}
              </h3>
              <p className="mt-2 text-sm leading-relaxed text-zinc-400">{body}</p>
            </Link>
          </li>
        ))}
      </ul>
    </Section>
  );
}
