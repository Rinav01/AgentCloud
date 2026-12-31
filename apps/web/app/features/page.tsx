import Link from "next/link";
import { ArrowRight } from "lucide-react";
import { ButtonLink } from "@/components/ui/Button";
import { AnnouncementPill } from "@/components/marketing/AnnouncementPill";
import InteractiveConsolePreview from "@/components/deployment/InteractiveConsolePreview";
import AstScannerGraphic from "@/components/graphics/AstScannerGraphic";
import SandboxEnclaveGraphic from "@/components/graphics/SandboxEnclaveGraphic";
import RemediationLoopGraphic from "@/components/graphics/RemediationLoopGraphic";
import GatekeeperDigestGraphic from "@/components/graphics/GatekeeperDigestGraphic";

const capabilities = [
  {
    step: "1",
    title: "Repository scanner",
    target: "/features/scanner",
    graphic: AstScannerGraphic,
    description:
      "Reads your code and config to work out the framework, entrypoint, port and build command, and flags missing secrets before anything is built.",
  },
  {
    step: "2",
    title: "Isolated sandboxes",
    target: "/features/sandbox",
    graphic: SandboxEnclaveGraphic,
    description:
      "Each build runs in its own resource-limited container and must pass a real HTTP health check. Logs stream to you as it runs.",
  },
  {
    step: "3",
    title: "AI repair",
    target: "/features/remediation",
    graphic: RemediationLoopGraphic,
    description:
      "When a build fails, an agent reads the logs, proposes the smallest fix it can, and re-tests it in the sandbox. Up to three attempts.",
  },
  {
    step: "4",
    title: "Sign-off and release",
    target: "/features/gatekeeper",
    graphic: GatekeeperDigestGraphic,
    description:
      "Optionally approve the release. The approval is tied to a hash of the exact code that passed testing, so what you approved is what ships.",
  },
];

export default function FeaturesOverviewPage() {
  return (
    <div>
      <div className="grid items-center gap-12 lg:grid-cols-12">
        <header className="min-w-0 lg:col-span-6">
          <AnnouncementPill href="/features/remediation" className="mb-7">
            The repair agent now remembers past fixes
          </AnnouncementPill>
          <h1 className="font-display display-tune text-h1 text-zinc-50 text-balance sm:text-display">
            Everything between your repo and{" "}
            <span className="text-brand-gradient">a live URL</span>
          </h1>
          <p className="mt-5 max-w-2xl text-lg leading-relaxed text-zinc-400 text-pretty">
            AgentCloud scans, builds, repairs and releases your app in four
            visible steps. Each one is explained below with real examples of
            what it produces.
          </p>
          <div className="mt-9 flex flex-col gap-3 sm:flex-row">
            <ButtonLink
              variant="pixel"
              href="/signup"
              size="xl"
              rightIcon={<ArrowRight className="h-4 w-4" />}
            >
              Get started
            </ButtonLink>
            <ButtonLink href="/docs" variant="pixel-outline" size="xl">
              Read the docs
            </ButtonLink>
          </div>
        </header>
        <div className="min-w-0 lg:col-span-6">
          <InteractiveConsolePreview />
        </div>
      </div>

      <ol className="mt-20 grid gap-px overflow-hidden rounded-xl border border-line bg-line-subtle sm:grid-cols-2">
        {capabilities.map((cap) => {
          const Graphic = cap.graphic;
          return (
            <li key={cap.target} className="bg-canvas">
              <Link
                href={cap.target}
                className="corner-tick group relative flex h-full flex-col p-6 transition-colors duration-200 hover:bg-[#0d0d13] sm:p-8"
              >
                <div className="pointer-events-none" aria-hidden="true">
                  <Graphic />
                </div>
                <div className="mt-6 flex items-baseline gap-3">
                  <span className="label-pixel">
                    {cap.step}
                  </span>
                  <h2 className="font-heading text-h3 font-semibold text-zinc-50">
                    {cap.title}
                  </h2>
                </div>
                <p className="mt-3 text-[15px] leading-relaxed text-zinc-400">
                  {cap.description}
                </p>
                <span className="mt-6 inline-flex items-center gap-1.5 text-sm text-indigo-300 group-hover:text-indigo-200">
                  Learn more
                  <ArrowRight className="h-3.5 w-3.5 transition-transform duration-150 group-hover:translate-x-0.5" />
                </span>
              </Link>
            </li>
          );
        })}
      </ol>
    </div>
  );
}
