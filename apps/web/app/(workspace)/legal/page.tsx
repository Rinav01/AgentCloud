import type { ReactNode } from "react";
import Link from "next/link";
import { ShieldCheck } from "lucide-react";
import AppShell from "@/components/layout/AppShell";

// Every statement here describes what the code does. Change the page when you change the behaviour:
// retention in services/alerting.py and tasks.py, deletion in account_data.py, backups in scripts/.
function Section({ title, children }: { title: string; children: ReactNode }) {
  return (
    <section className="space-y-2 rounded-lg border border-zinc-800 bg-surface p-5">
      <h2 className="text-sm font-semibold text-zinc-100">{title}</h2>
      {children}
    </section>
  );
}

const LIST = "list-disc space-y-1.5 pl-4";

export default function LegalCompliancePage() {
  return (
    <AppShell>
      <div className="mx-auto max-w-3xl px-4 py-10 sm:px-6 space-y-8">
        <header className="border-b border-zinc-800 pb-5">
          <div className="inline-flex items-center gap-1.5 rounded-full border border-zinc-800 bg-surface px-3 py-1 text-[11px] font-mono text-zinc-300 mb-3">
            <ShieldCheck className="h-3.5 w-3.5 text-emerald-400" />
            <span>Privacy &amp; data</span>
          </div>
          <h1 className="text-2xl font-semibold text-zinc-100">Your data and how long we keep it</h1>
        </header>

        <div className="space-y-4 text-xs text-zinc-400 leading-relaxed">
          <Section title="1. Your code">
            <p>
              When you deploy, your repository is copied into a separate workspace on our server to check, build and test
              it. The workspace is deleted when the deployment finishes, fails or is cancelled. If a deployment waits for
              your approval or for missing secrets, the workspace stays until you answer, for at most about 24 hours.
            </p>
            <p>
              The built app stays on our server until you delete it. We also keep the build logs, the result of the checks
              and any changes the AI proposed, until you delete the app.
            </p>
          </Section>

          <Section title="2. Secrets and passwords">
            <p>
              Secret values you enter are encrypted with AES-256-GCM before they are stored. Your running app receives them
              in readable form, because it needs them. Account passwords are stored only as bcrypt hashes.
            </p>
            <p>
              Before logs or code go to an AI service, we mask secrets that we recognise. We can&apos;t recognise every
              secret, so never commit secrets to your repository.
            </p>
          </Section>

          <Section title="3. Who else receives data">
            <ul className={LIST}>
              <li>
                <strong className="text-zinc-200">Google Gemini</strong> receives parts of your code and build logs when the
                AI checks or repairs a deployment. The operator of this server can choose another AI service instead.
              </li>
              <li>
                <strong className="text-zinc-200">Hindsight</strong>, the AI memory service, receives details of your
                deployments, their errors, short log excerpts and which fixes worked, but only if you turn AI memory on in
                your profile. Each person has a separate memory.
              </li>
              <li>
                <strong className="text-zinc-200">GitHub</strong> is asked for your repositories and for your access to them
                when you connect it.
              </li>
              <li>
                <strong className="text-zinc-200">Cloudflare</strong> carries the traffic between visitors and this server,
                when the site is published through it.
              </li>
            </ul>
          </Section>

          <Section title="4. How long we keep it">
            <ul className={LIST}>
              <li>Processor and memory use, health checks and alerts of your apps: 7 days.</li>
              <li>
                Deleting an app removes its containers, its secrets, its logs and the database we created for it, including
                all data in that database. A database you connected yourself is not touched.
              </li>
              <li>Notifications: until you delete your account.</li>
              <li>AI memory: until you delete it in your profile or delete your account. Turning it off keeps it.</li>
              <li>
                Backups of our database: nightly ones for 14 days by default, and the ones made before the last 10 updates of
                this site. Deleted data stays in them until they are replaced.
              </li>
              <li>
                Security log: kept permanently, because entries can&apos;t be changed or removed. It holds your user number
                and what happened, such as a sign-in or a support visit, and in some entries your email address.
              </li>
            </ul>
          </Section>

          <Section title="5. Download or delete your data">
            <p>
              On your{" "}
              <Link href="/profile" className="text-blue-400 hover:underline">
                profile page
              </Link>{" "}
              you can download what we store about you, and delete your account together with your apps and their databases.
              Apps that teammates also use through a shared GitHub organisation stay online, without your name on them.
            </p>
          </Section>

          <Section title="6. Report an app">
            <p>
              If an app hosted here is harmful, illegal or shows private information,{" "}
              <Link href="/report-abuse" className="text-blue-400 hover:underline">
                report it
              </Link>
              . Administrators can suspend apps.
            </p>
          </Section>
        </div>

        <footer className="flex items-center gap-4 border-t border-zinc-800 pt-5 text-xs text-zinc-500">
          <Link href="/docs" className="text-blue-400 hover:underline">Developer Docs</Link>
          <Link href="/status" className="hover:text-zinc-300">Platform Status</Link>
        </footer>
      </div>
    </AppShell>
  );
}
