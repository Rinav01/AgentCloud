"use client";

import Image from "next/image";
import PublicNavbar from "@/components/layout/PublicNavbar";

const teamMembers = [
  {
    name: "Srishti Sinha",
    role: "Frontend Developer",
    image: "/team/girl.png",
    contribution:
      "Developed the AgentCloud dashboard, project management, analysis results, testing, and deployment interfaces.",
    tags: ["Dashboard", "Project UI", "Deployment"],
  },
  {
    name: "Anushka Gahlowt",
    role: "Frontend Developer",
    image: "/team/girl.png",
    contribution:
      "Developed authentication, GitHub integration, job monitoring, logs and results visualization, and frontend testing.",
    tags: ["Authentication", "GitHub", "Monitoring"],
  },
  {
    name: "Shaivi Pandey",
    role: "Backend Developer",
    image: "/team/girl.png",
    contribution:
      "Developed backend APIs, authentication, GitHub integration, project management, database functionality, and security.",
    tags: ["Backend APIs", "Database", "Security"],
  },
  {
    name: "Rinav Vaish",
    role: "Backend & Orchestration Developer",
    image: "/team/boy.png",
    contribution:
      "Developed job orchestration, service integration, deployment pipeline, and error handling.",
    tags: ["Orchestration", "Services", "Deployment"],
  },
  {
    name: "Rohan Das",
    role: "Repository Analysis Engineer",
    image: "/team/boy.png",
    contribution:
      "Developed repository analysis for project structure, dependencies, configuration, commands, and frontend-backend relationships.",
    tags: ["Code Analysis", "Dependencies", "Architecture"],
  },
  {
    name: "Shreya",
    role: "Docker & Sandbox Engineer",
    image: "/team/girl.png",
    contribution:
      "Developed secure sandboxing, Docker infrastructure, application testing, health checks, logging, and cleanup.",
    tags: ["Docker", "Sandbox", "Infrastructure"],
  },
];

export default function AboutPage() {
  return (
    <main className="min-h-screen bg-[#09090b] text-zinc-100">
      <PublicNavbar />

      <div className="mx-auto max-w-[1440px] px-4 py-6 sm:px-6">
        {/* Engineering Team Header */}
        <section className="border-b border-zinc-800 pb-5">
          <span className="inline-flex items-center gap-2 rounded-full border border-zinc-800 bg-[#121215] px-3 py-1 font-mono text-[11px] text-zinc-300">
            <span className="h-1.5 w-1.5 rounded-full bg-emerald-500" />
            <span>ENGINEERING TEAM & CONTRIBUTORS</span>
          </span>

          <h1 className="mt-3 text-2xl font-semibold tracking-tight text-zinc-100 sm:text-3xl">
            Engineering Contributors
          </h1>

          <p className="mt-2 max-w-2xl text-sm leading-relaxed text-zinc-400">
            Full-stack, orchestration, static analysis, container runtime, and security contributors building AgentCloud.
          </p>
        </section>

        {/* Team Grid */}
        <section className="py-6">
          <div className="grid grid-cols-1 gap-4 md:grid-cols-2 lg:grid-cols-3">
            {teamMembers.map((member, index) => (
              <article
                key={member.name}
                className="flex flex-col justify-between rounded-lg border border-zinc-800 bg-[#121215] p-4 transition-colors hover:border-zinc-700"
              >
                <div>
                  <div className="flex items-center gap-3.5">
                    <div className="relative h-14 w-14 shrink-0 overflow-hidden rounded-md border border-zinc-800 bg-zinc-950">
                      <Image
                        src={member.image}
                        alt={member.name}
                        width={56}
                        height={56}
                        className="h-full w-full object-contain object-bottom"
                      />
                    </div>
                    <div className="min-w-0 flex-1">
                      <div className="flex items-center justify-between">
                        <h3 className="truncate text-sm font-semibold text-zinc-100">
                          {member.name}
                        </h3>
                        <span className="font-mono text-[10px] text-zinc-500">
                          0{index + 1}
                        </span>
                      </div>
                      <p className="mt-0.5 font-mono text-[11px] text-zinc-400">
                        {member.role}
                      </p>
                    </div>
                  </div>

                  <p className="mt-3 text-xs leading-relaxed text-zinc-400">
                    {member.contribution}
                  </p>
                </div>

                <div className="mt-4 flex flex-wrap gap-1.5 border-t border-zinc-800/80 pt-3">
                  {member.tags.map((tag) => (
                    <span
                      key={tag}
                      className="rounded border border-zinc-800 bg-zinc-900 px-2 py-0.5 font-mono text-[10px] text-zinc-300"
                    >
                      {tag}
                    </span>
                  ))}
                </div>
              </article>
            ))}
          </div>
        </section>
      </div>
    </main>
  );
}
