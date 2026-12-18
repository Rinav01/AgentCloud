"use client";

import Link from "next/link";
import { motion } from "motion/react";
import { ArrowRight, Sparkles } from "lucide-react";
import AgentCloudLogo from "@/components/ui/AgentCloudLogo";

export function LaunchBanner() {
  return (
    <>
      <motion.section
        initial={{ opacity: 0, y: 28 }}
        whileInView={{ opacity: 1, y: 0 }}
        viewport={{ once: true, amount: 0.25 }}
        transition={{ duration: 0.5, ease: "easeOut" }}
        className="relative rounded-3xl border border-[#22242e] bg-[#111216] p-10 lg:p-16 text-center space-y-6 shadow-2xl"
      >
        <div className="relative z-10 space-y-4 max-w-xl mx-auto">
          <div className="inline-flex items-center gap-2 rounded-full border border-[#22242e] bg-[#09090b] px-3.5 py-1 text-xs font-mono font-medium text-[#818cf8]">
            <Sparkles className="h-3.5 w-3.5 text-[#34d399]" />
            <span>Zero-Config Deployment</span>
          </div>
          <h2 className="text-3xl sm:text-4xl font-bold tracking-tight text-white font-heading">
            Ready to ship self-healing containers?
          </h2>
          <p className="text-sm sm:text-base text-zinc-400">
            Import any GitHub repository and watch AgentCloud take it from AST scan to live production ingress with automated AI repair.
          </p>
          <div className="flex flex-wrap items-center justify-center gap-4 pt-3">
            <Link
              href="/services"
              className="inline-flex h-11 items-center gap-2 rounded-xl bg-[#4f46e5] px-7 text-xs font-semibold text-white transition-colors hover:bg-[#4338ca]"
            >
              <span>Deploy Repository</span>
              <ArrowRight className="h-4 w-4" />
            </Link>
            <Link
              href="/features/scanner"
              className="inline-flex h-11 items-center gap-2 rounded-xl border border-[#22242e] bg-[#09090b] px-6 text-xs font-medium text-zinc-200 hover:border-[#60a5fa] hover:text-white transition-colors"
            >
              <span>View Pipeline Specs</span>
            </Link>
          </div>
        </div>
      </motion.section>

      <motion.footer
        initial={{ opacity: 0 }}
        whileInView={{ opacity: 1 }}
        viewport={{ once: true }}
        transition={{ duration: 0.5 }}
        className="border-t border-[#22242e] pt-8 pb-10 flex flex-col sm:flex-row items-center justify-between gap-4 text-xs text-zinc-400"
      >
        <div className="group flex items-center gap-2.5 font-semibold text-zinc-200">
          <AgentCloudLogo size={24} animation="ambient" />
          <span className="font-heading">AgentCloud</span>
        </div>

        <div className="flex flex-wrap items-center gap-6">
          <Link href="/features" className="hover:text-[#60a5fa] transition-colors">
            Features
          </Link>
          <Link href="/features/scanner" className="hover:text-[#60a5fa] transition-colors">
            Pipeline Specs
          </Link>
          <Link href="/about" className="hover:text-[#60a5fa] transition-colors">
            About
          </Link>
          <Link href="/projects" className="hover:text-[#34d399] transition-colors">
            Cockpit
          </Link>
        </div>
      </motion.footer>
    </>
  );
}
