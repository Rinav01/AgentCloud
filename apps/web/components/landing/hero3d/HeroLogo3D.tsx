"use client";

import React, { useEffect, useRef, useState, useSyncExternalStore } from "react";
import dynamic from "next/dynamic";
import AgentCloudLogo from "@/components/ui/AgentCloudLogo";
import { useMotionEngine } from "@/lib/motion-engine";
import { cn } from "@/lib/utils";
import type { StageVariant } from "./poses";

const LogoScene = dynamic(() => import("./LogoScene"), { ssr: false });

export interface HeroLogo3DProps {
  className?: string;
  variant?: StageVariant;
}

type WebGLStatus = "pending" | "webgl" | "none";

function probeWebGL(): boolean {
  if (typeof document === "undefined") return false;
  try {
    const canvas = document.createElement("canvas");
    const gl =
      canvas.getContext("webgl2", { failIfMajorPerformanceCaveat: true }) ||
      canvas.getContext("webgl", { failIfMajorPerformanceCaveat: true });
    if (!gl) return false;
    const ext = gl.getExtension("WEBGL_lose_context");
    ext?.loseContext();
    return true;
  } catch {
    return false;
  }
}

let cachedGetContext: unknown = null;
let cachedStatus: "webgl" | "none" | null = null;

function getClientWebGLStatus(): WebGLStatus {
  if (typeof document === "undefined") return "none";
  const currentGetContext = HTMLCanvasElement.prototype.getContext;
  if (cachedStatus !== null && cachedGetContext === currentGetContext) {
    return cachedStatus;
  }
  cachedGetContext = currentGetContext;
  cachedStatus = probeWebGL() ? "webgl" : "none";
  return cachedStatus;
}

const subscribeNoop = () => () => {};
const getServerWebGLStatus = (): WebGLStatus => "pending";

export default function HeroLogo3D({
  className,
  variant = "hero",
}: HeroLogo3DProps) {
  const { reducedMotion } = useMotionEngine();
  const containerRef = useRef<HTMLDivElement>(null);
  const webglStatus = useSyncExternalStore(
    subscribeNoop,
    getClientWebGLStatus,
    getServerWebGLStatus
  );
  const [contextLost, setContextLost] = useState(false);
  const [inView, setInView] = useState(true);
  const [sceneReady, setSceneReady] = useState(false);

  useEffect(() => {
    const el = containerRef.current;
    if (!el || typeof IntersectionObserver === "undefined") return;
    const observer = new IntersectionObserver(
      (entries) => {
        const entry = entries[0];
        if (entry) {
          setInView(entry.isIntersecting);
        }
      },
      { rootMargin: "200px 0px" }
    );
    observer.observe(el);
    return () => observer.disconnect();
  }, []);

  const show3d = webglStatus === "webgl" && !reducedMotion && !contextLost;
  const show2dFallback =
    webglStatus === "none" || reducedMotion || contextLost;

  return (
    <div
      ref={containerRef}
      data-mode={show3d ? "3d" : "2d"}
      data-variant={variant}
      className={cn("relative h-full w-full select-none", className)}
    >
      {show2dFallback ? (
        <div className="pointer-events-none absolute inset-0 flex items-center justify-center p-10">
          <AgentCloudLogo
            size={260}
            animation={reducedMotion ? "none" : "ambient"}
            className="h-full w-full max-h-[260px] max-w-[260px]"
          />
        </div>
      ) : (
        <div
          aria-hidden="true"
          className={cn(
            "pointer-events-none absolute inset-0 bg-[radial-gradient(circle_at_50%_55%,rgba(99,102,241,0.08),transparent_65%)] transition-opacity duration-500",
            sceneReady ? "opacity-0" : "opacity-100"
          )}
        />
      )}
      {show3d && (
        <div
          className={cn(
            "absolute inset-0 transition-opacity duration-500",
            sceneReady ? "opacity-100" : "opacity-0"
          )}
        >
          <LogoScene
            active={inView}
            variant={variant}
            onReady={() => setSceneReady(true)}
            onContextLost={() => {
              setContextLost(true);
              setSceneReady(false);
            }}
          />
        </div>
      )}
    </div>
  );
}
