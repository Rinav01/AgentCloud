"use client";

import React, { useEffect, useState } from "react";
import { createPortal } from "react-dom";
import dynamic from "next/dynamic";
import { motion } from "motion/react";
import AgentCloudLogo from "@/components/ui/AgentCloudLogo";
import { useMotionEngine } from "@/lib/motion-engine";

// three.js is fetched only when the 3D mark is actually going to render.
const LogoScene = dynamic(() => import("./LogoScene"), { ssr: false });

type Mode = "2d" | "3d";

function canUseWebGL(): boolean {
  try {
    const nav = navigator as Navigator & { connection?: { saveData?: boolean } };
    if (nav.connection?.saveData) return false;
    const canvas = document.createElement("canvas");
    const ctx = canvas.getContext("webgl2") ?? canvas.getContext("webgl");
    if (!ctx) return false;
    (ctx as WebGLRenderingContext).getExtension("WEBGL_lose_context")?.loseContext();
    return true;
  } catch {
    return false;
  }
}

/** Falls back to the 2D mark if the WebGL scene throws while rendering. */
class SceneBoundary extends React.Component<
  { onError: () => void; children: React.ReactNode },
  { failed: boolean }
> {
  state = { failed: false };
  static getDerivedStateFromError() {
    return { failed: true };
  }
  componentDidCatch() {
    this.props.onError();
  }
  render() {
    return this.state.failed ? null : this.props.children;
  }
}

function FlatLogo({ animate }: { animate: boolean }) {
  return (
    <motion.div
      animate={animate ? { scale: [0.95, 1.05, 0.95] } : undefined}
      transition={{ duration: 3.4, repeat: Infinity, ease: "easeInOut" }}
      className="flex h-full w-full items-center justify-center"
    >
      <AgentCloudLogo size={560} variant="backdrop" animation="backdrop" className="h-auto max-w-full" />
    </motion.div>
  );
}

interface HeroLogo3DProps {
  className?: string;
}

/**
 * The page's brand mark. The 2D pulsing logo renders in the hero first (and stays there for
 * reduced motion, no WebGL, Save-Data or errors). When WebGL is available, a 3D version takes
 * over in a fixed full-viewport layer behind the page content and follows the visitor through
 * every section (poses in ./poses.ts), forwards and backwards, for as long as they scroll.
 */
export default function HeroLogo3D({ className }: HeroLogo3DProps) {
  const { reducedMotion } = useMotionEngine();
  const [mode, setMode] = useState<Mode>("2d");
  const [ready, setReady] = useState(false);
  const [active, setActive] = useState(true);

  useEffect(() => {
    // Decide after mount: the server and first client render always show the 2D mark.
    const next: Mode = !reducedMotion && canUseWebGL() ? "3d" : "2d";
    // eslint-disable-next-line react-hooks/set-state-in-effect -- capability check needs the DOM
    setMode(next);
  }, [reducedMotion]);

  // The layer is always on screen, so only pause while the tab is hidden.
  useEffect(() => {
    if (mode !== "3d") return;
    const onVisibility = () => setActive(document.visibilityState !== "hidden");
    document.addEventListener("visibilitychange", onVisibility);
    return () => document.removeEventListener("visibilitychange", onVisibility);
  }, [mode]);

  const fallBack = () => {
    setMode("2d");
    setReady(false);
  };

  const show3d = mode === "3d";

  return (
    <div className={className} data-mode={show3d && ready ? "3d" : "2d"}>
      <div className="relative aspect-square h-full w-full">
        <motion.div
          className="absolute inset-0"
          initial={false}
          animate={{ opacity: show3d && ready ? 0 : 1 }}
          transition={{ duration: 0.5 }}
        >
          <FlatLogo animate={!reducedMotion && !(show3d && ready)} />
        </motion.div>
      </div>
      {show3d &&
        createPortal(
          // Fixed behind the page content (main is z-10); per-section opacity is set by the scene.
          <motion.div
            aria-hidden="true"
            className="pointer-events-none fixed inset-0 z-0"
            initial={{ opacity: 0 }}
            animate={{ opacity: ready ? 1 : 0 }}
            transition={{ duration: 0.6 }}
          >
            <SceneBoundary onError={fallBack}>
              <LogoScene active={active} onReady={() => setReady(true)} onContextLost={fallBack} />
            </SceneBoundary>
          </motion.div>,
          document.body
        )}
    </div>
  );
}
