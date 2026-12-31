"use client";

import { useId } from "react";

export type LogoAnimation = "none" | "hover" | "ambient" | "loading" | "backdrop";
export type LogoVariant = "default" | "backdrop";

interface AgentCloudLogoProps {
  size?: number;
  animation?: LogoAnimation;
  variant?: LogoVariant;
  className?: string;
}

export default function AgentCloudLogo({
  size = 24,
  animation = "ambient",
  variant = "default",
  className = "",
}: AgentCloudLogoProps) {
  const rawId = useId();
  const uid = rawId.replace(/[^a-zA-Z0-9_-]/g, "");

  const isBackdrop = variant === "backdrop" || animation === "backdrop";
  const modeClass = [
    isBackdrop ? "ac-logo-backdrop" : "",
    animation === "hover"
      ? "ac-logo-hover"
      : animation === "ambient"
        ? "ac-logo-ambient"
        : animation === "loading"
          ? "ac-logo-loading"
          : "",
  ]
    .filter(Boolean)
    .join(" ");

  // Solid static colors: 2 that go together (Indigo + Blue) and 1 that is different (Emerald)
  const backColor = isBackdrop ? "#818cf8" : "#6366f1";   // Solid Indigo (Harmonious 1)
  const midColor = isBackdrop ? "#93c5fd" : "#60a5fa";    // Solid Blue (Harmonious 2 - goes with Indigo)
  const frontColor = isBackdrop ? "#6ee7b7" : "#34d399";  // Solid Emerald (Contrasting 3 - different)
  const rimColor = isBackdrop ? "#a7f3d0" : "#6ee7b7";
  const glyphColor = "#09090b";

  return (
    <svg
      xmlns="http://www.w3.org/2000/svg"
      viewBox="0 0 110 110"
      width={size}
      height={size}
      role="img"
      aria-label="AgentCloud"
      className={`shrink-0 overflow-visible ${modeClass} ${className}`.trim()}
    >
      <title>AgentCloud</title>
      <defs>
        <linearGradient id={`${uid}-back`} x1="0" y1="0" x2="0" y2="1">
          <stop offset="0" stopColor={backColor} />
          <stop offset="1" stopColor={backColor} />
        </linearGradient>
        <linearGradient id={`${uid}-mid`} x1="0" y1="0" x2="0" y2="1">
          <stop offset="0" stopColor={midColor} />
          <stop offset="1" stopColor={midColor} />
        </linearGradient>
        <linearGradient id={`${uid}-front`} x1="0" y1="0" x2="0" y2="1">
          <stop offset="0" stopColor={frontColor} />
          <stop offset="1" stopColor={frontColor} />
        </linearGradient>
      </defs>

      <g className="ac-logo-composite">
        <g className="ac-layer-back">
          <path
            d="M55 54 L99 79 L55 104 L11 79 Z"
            fill={`url(#${uid}-back)`}
            fillOpacity={isBackdrop ? 0.85 : 1}
            stroke={`url(#${uid}-back)`}
            strokeOpacity={isBackdrop ? 0.85 : 1}
            strokeWidth="8"
            strokeLinejoin="round"
          />
        </g>

        <g className="ac-layer-mid">
          <path
            d="M55 34 L99 59 L55 84 L11 59 Z"
            fill={`url(#${uid}-mid)`}
            fillOpacity={isBackdrop ? 0.88 : 1}
            stroke={`url(#${uid}-mid)`}
            strokeOpacity={isBackdrop ? 0.88 : 1}
            strokeWidth="8"
            strokeLinejoin="round"
          />
        </g>

        <g className="ac-layer-front">
          <path
            d="M55 10 L99 35 L55 60 L11 35 Z"
            fill={`url(#${uid}-front)`}
            fillOpacity={isBackdrop ? 0.9 : 1}
            stroke={`url(#${uid}-front)`}
            strokeOpacity={isBackdrop ? 0.9 : 1}
            strokeWidth="8"
            strokeLinejoin="round"
          />
          <path
            className="ac-logo-rim"
            d="M55 6 L103 35 L55 64 L7 35 Z"
            fill="none"
            stroke={rimColor}
            strokeOpacity={isBackdrop ? 0.6 : 0.7}
            strokeWidth="1.2"
            strokeLinejoin="round"
          />
          <g
            className="ac-logo-glyph"
            fill="none"
            stroke={glyphColor}
            strokeOpacity={isBackdrop ? 0.7 : 1}
            strokeWidth="3.4"
            strokeLinecap="round"
            strokeLinejoin="round"
          >
            <polyline className="ac-glyph-left" points="43,27 35,35 43,43" />
            <line className="ac-glyph-slash" x1="60" y1="24" x2="50" y2="46" />
            <polyline className="ac-glyph-right" points="67,27 75,35 67,43" />
          </g>
        </g>
      </g>
    </svg>
  );
}
