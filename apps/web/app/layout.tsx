import type { Metadata } from "next";
import "./globals.css";
import PageTransition from "@/components/ui/pagetrans";
import { ToastProvider } from "@/components/ui/ToastProvider";
import ImpersonateBanner from "@/components/layout/ImpersonateBanner";

export const metadata: Metadata = {
  title: "AgentCloud",
  description:
    "Analyze repositories, explore AI-powered fixes, and manage deployments with AgentCloud.",
};

export default function RootLayout({
  children,
}: Readonly<{
  children: React.ReactNode;
}>) {
  return (
    <html lang="en" className="dark" data-scroll-behavior="smooth">
      <body className="min-h-screen bg-[#090a0d] text-white antialiased">
        <a
          href="#main-content"
          className="sr-only focus:not-sr-only focus:fixed focus:left-4 focus:top-4 focus:z-[100] focus:rounded-lg focus:bg-indigo-600 focus:px-3 focus:py-2 focus:text-xs focus:font-semibold focus:text-white"
        >
          Skip to main content
        </a>
        <ToastProvider>
          <ImpersonateBanner />
          <PageTransition>{children}</PageTransition>
        </ToastProvider>
      </body>
    </html>
  );
}