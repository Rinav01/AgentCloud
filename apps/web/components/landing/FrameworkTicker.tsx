import { Section } from "@/components/marketing/Section";

// Frameworks recognised by services/repo-scanner (analyzer/backend_detector.py).
const FRAMEWORKS = [
  "FastAPI",
  "Django",
  "Flask",
  "Express",
  "NestJS",
  "Next.js",
  "Koa",
  "Gin",
  "Fiber",
  "Echo",
  "Axum",
];

export default function FrameworkTicker() {
  return (
    <Section compact divided aria-label="Supported frameworks">
      <div className="flex flex-col gap-6 md:flex-row md:items-center md:gap-12">
        <p className="shrink-0 text-sm text-zinc-500">
          Detects and builds
        </p>
        <ul className="flex flex-wrap gap-2">
          {FRAMEWORKS.map((name) => (
            <li
              key={name}
              className="rounded-md border border-line-subtle bg-surface/70 px-3 py-1.5 font-heading text-sm font-medium text-zinc-300 transition-colors duration-150 hover:border-line-hover hover:text-zinc-100"
            >
              {name}
            </li>
          ))}
        </ul>
      </div>
    </Section>
  );
}
