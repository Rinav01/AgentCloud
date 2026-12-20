import type { Metadata } from "next";
import { Inter, Plus_Jakarta_Sans, JetBrains_Mono } from "next/font/google";
import { GeistPixelCircle } from "geist/font/pixel/circle";
import { GeistPixelSquare } from "geist/font/pixel/square";
import "./globals.css";
import PageTransition from "@/components/ui/pagetrans";
import { ToastProvider } from "@/components/ui/ToastProvider";
import ImpersonateBanner from "@/components/layout/ImpersonateBanner";
import { AuthProvider } from "@/context/AuthContext";
import { QueryProvider } from "@/components/providers/QueryProvider";
import { MotionEngineProvider } from "@/lib/motion-engine";

const inter = Inter({
  subsets: ["latin"],
  variable: "--font-inter",
  display: "swap",
});

const plusJakartaSans = Plus_Jakarta_Sans({
  subsets: ["latin"],
  variable: "--font-plus-jakarta",
  display: "swap",
});

const jetbrainsMono = JetBrains_Mono({
  subsets: ["latin"],
  variable: "--font-jetbrains-mono",
  display: "swap",
});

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
    <html
      lang="en"
      className={`dark ${inter.variable} ${plusJakartaSans.variable} ${jetbrainsMono.variable} ${GeistPixelCircle.variable} ${GeistPixelSquare.variable}`}
      data-scroll-behavior="smooth"
    >
      <body className="min-h-screen bg-canvas text-white antialiased">
        <a
          href="#main-content"
          className="sr-only focus:not-sr-only focus:fixed focus:left-4 focus:top-4 focus:z-[100] focus:rounded-lg focus:bg-indigo-600 focus:px-3 focus:py-2 focus:text-xs focus:font-semibold focus:text-white"
        >
          Skip to main content
        </a>
        <MotionEngineProvider>
          <QueryProvider>
            <AuthProvider>
              <ToastProvider>
                <ImpersonateBanner />
                <PageTransition>{children}</PageTransition>
              </ToastProvider>
            </AuthProvider>
          </QueryProvider>
        </MotionEngineProvider>
      </body>
    </html>
  );
}