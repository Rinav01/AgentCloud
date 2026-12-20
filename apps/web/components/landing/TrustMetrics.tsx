import { Section, SectionHeader } from "@/components/marketing/Section";
import { SpecIcon, type SpecIconName } from "./SpecIcons";
import HeroLogo3D from "./hero3d/HeroLogo3D";

// Every value here is traceable to configuration:
//   repair attempts   apps/backend/orchestrator.py  (max_remediation_attempts = 3)
//   sandbox limits    services/docker-tester/src/sandbox/config.py (cpu 1.0, memory 512m, pids 100, timeout 30s)
//   languages         services/repo-scanner/analyzer/backend_detector.py
const SPECS: { label: string; value: string; icon: SpecIconName }[] = [
  { label: "Languages", value: "Python, Node.js, Go and Rust, or any project with a Dockerfile", icon: "languages" },
  { label: "Sandbox limits", value: "1 CPU, 512 MB memory and 100 processes per build by default", icon: "limits" },
  { label: "Command timeout", value: "30 seconds per sandbox command", icon: "timeout" },
  { label: "Repair attempts", value: "Up to 3 per failed build, each re-tested before it counts", icon: "repair" },
  { label: "Databases", value: "Provisioned automatically when your app needs one", icon: "database" },
  { label: "Routing", value: "An HTTPS subdomain for every live app", icon: "routing" },
  { label: "Sign-off", value: "Optional approval tied to a SHA-256 hash of the exact code that was tested", icon: "signoff" },
  { label: "Secrets", value: "Detected from your code, so you are only asked for what the app uses", icon: "secrets" },
];

export default function TrustMetrics() {
  return (
    <Section divided>
      <div className="grid gap-12 lg:grid-cols-12">
        <div className="lg:col-span-4">
          <SectionHeader
            title="Under the hood"
            lede="The specifics, for when you want to know exactly what runs your code."
            className="mb-0 sm:mb-0"
          />
          <div className="mt-8 overflow-hidden rounded-2xl border border-line-subtle bg-canvas/80">
            <div className="h-[260px] w-full sm:h-[290px]">
              <HeroLogo3D variant="specs" className="h-full w-full" />
            </div>
            <div className="flex items-center justify-between border-t border-line-subtle px-4 py-2.5 font-mono text-[11px] text-zinc-500">
              <span className="inline-flex items-center gap-1.5">
                <span className="h-1.5 w-1.5 rounded-full bg-success" aria-hidden="true" />
                Verified core
              </span>
              <span className="inline-flex items-center gap-1.5">
                <span className="h-1.5 w-1.5 rounded-full bg-info" aria-hidden="true" />
                Runtime
              </span>
              <span className="inline-flex items-center gap-1.5">
                <span className="h-1.5 w-1.5 rounded-full bg-brand" aria-hidden="true" />
                Sandbox cage
              </span>
            </div>
          </div>
        </div>
        <dl className="grid gap-x-10 sm:grid-cols-2 lg:col-span-8">
          {SPECS.map((spec, i) => (
            <div key={spec.label} className="flex gap-4 border-t border-line-subtle py-5">
              <SpecIcon name={spec.icon} index={i} />
              <div className="min-w-0">
                <dt className="text-sm font-medium text-zinc-200">{spec.label}</dt>
                <dd className="mt-1.5 text-sm leading-relaxed text-zinc-500">{spec.value}</dd>
              </div>
            </div>
          ))}
        </dl>
      </div>
    </Section>
  );
}
