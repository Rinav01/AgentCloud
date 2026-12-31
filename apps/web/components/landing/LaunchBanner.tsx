import { ArrowRight } from "lucide-react";
import { ButtonLink } from "@/components/ui/Button";
import { Section } from "@/components/marketing/Section";

export function LaunchBanner() {
  return (
    <Section divided>
      <div className="flex flex-col gap-10 md:flex-row md:items-end md:justify-between">
        <div className="max-w-2xl">
          <h2 className="font-heading text-h2 font-semibold text-zinc-50 text-balance sm:text-h1">
            Bring a repository. Leave with a URL.
          </h2>
          <p className="mt-4 text-base leading-relaxed text-zinc-400">
            Connect GitHub, choose a branch, and watch every step as it runs.
          </p>
        </div>
        <div className="flex shrink-0 flex-col gap-3 sm:flex-row">
          <ButtonLink
            variant="pixel"
            href="/projects/new"
            size="xl"
            rightIcon={<ArrowRight className="h-4 w-4" />}
          >
            Deploy a repository
          </ButtonLink>
          <ButtonLink href="/docs" variant="pixel-outline" size="xl">
            Read the docs
          </ButtonLink>
        </div>
      </div>
    </Section>
  );
}

export default LaunchBanner;
