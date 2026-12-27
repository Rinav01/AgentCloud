import PublicNavbar from "@/components/layout/PublicNavbar";
import { MarketingFooter } from "@/components/marketing/MarketingFooter";
import { CONTAINER } from "@/components/marketing/Section";
import { CtaBand } from "@/components/marketing/CtaBand";

const teamMembers = [
  {
    name: "Srishti Sinha",
    role: "Frontend Developer",
    contribution:
      "Developed the AgentCloud dashboard, project management, analysis results, testing, and deployment interfaces.",
    tags: ["Dashboard", "Project UI", "Deployment"],
  },
  {
    name: "Anushka Gahlowt",
    role: "Frontend Developer",
    contribution:
      "Developed authentication, GitHub integration, job monitoring, logs and results visualization, and frontend testing.",
    tags: ["Authentication", "GitHub", "Monitoring"],
  },
  {
    name: "Shaivi Pandey",
    role: "Backend Developer",
    contribution:
      "Developed backend APIs, authentication, GitHub integration, project management, database functionality, and security.",
    tags: ["Backend APIs", "Database", "Security"],
  },
  {
    name: "Rinav Vaish",
    role: "Backend & Orchestration Developer",
    contribution:
      "Developed job orchestration, service integration, deployment pipeline, and error handling.",
    tags: ["Orchestration", "Services", "Deployment"],
  },
  {
    name: "Rohan Das",
    role: "Repository Analysis Engineer",
    contribution:
      "Developed repository analysis for project structure, dependencies, configuration, commands, and frontend-backend relationships.",
    tags: ["Code Analysis", "Dependencies", "Architecture"],
  },
  {
    name: "Shreya",
    role: "Docker & Sandbox Engineer",
    contribution:
      "Developed secure sandboxing, Docker infrastructure, application testing, health checks, logging, and cleanup.",
    tags: ["Docker", "Sandbox", "Infrastructure"],
  },
];

function initials(name: string) {
  const parts = name.trim().split(/\s+/);
  return (parts[0][0] + (parts.length > 1 ? parts[parts.length - 1][0] : "")).toUpperCase();
}

export default function AboutPage() {
  return (
    <div className="flex min-h-screen flex-col bg-canvas text-zinc-100">
      <PublicNavbar />

      <main id="main-content" className={`${CONTAINER} flex-1 py-16 sm:py-24`}>
        <header className="max-w-3xl">
          <span className="mb-6 inline-flex items-center gap-2 rounded-full border border-line bg-surface/80 px-3 py-1 text-[13px] text-zinc-400">
            <span className="h-1.5 w-1.5 rounded-full bg-success" aria-hidden="true" />
            {teamMembers.length} engineers, one pipeline
          </span>
          <h1 className="font-display display-tune text-h1 text-zinc-50 text-balance sm:text-display">
            The team behind <span className="text-brand-gradient">AgentCloud</span>
          </h1>
          <p className="mt-5 max-w-2xl text-lg leading-relaxed text-zinc-400 text-pretty">
            AgentCloud is built by {teamMembers.length} engineers who between them cover every step a
            deploy takes: the dashboard, the API, repository analysis, orchestration and the sandbox
            runtime.
          </p>
        </header>

        <ul className="mt-16 grid gap-px overflow-hidden rounded-xl border border-line bg-line-subtle sm:grid-cols-2 lg:grid-cols-3">
          {teamMembers.map((member) => (
            <li key={member.name} className="flex flex-col bg-canvas p-6 sm:p-7">
              <div className="flex items-center gap-4">
                <span
                  aria-hidden="true"
                  className="flex h-11 w-11 shrink-0 items-center justify-center rounded-full border border-line bg-elevated font-heading text-sm font-semibold text-zinc-200"
                >
                  {initials(member.name)}
                </span>
                <div className="min-w-0">
                  <h2 className="truncate text-[15px] font-medium text-zinc-50">{member.name}</h2>
                  <p className="mt-0.5 text-sm text-zinc-500">{member.role}</p>
                </div>
              </div>
              <p className="mt-5 text-sm leading-relaxed text-zinc-400">{member.contribution}</p>
              <p className="mt-auto pt-5 text-xs text-zinc-600">{member.tags.join(" · ")}</p>
            </li>
          ))}
        </ul>
      </main>

      <CtaBand />
      <MarketingFooter />
    </div>
  );
}
