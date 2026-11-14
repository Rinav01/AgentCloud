"use client";

import { useId } from "react";

export type LogoAnimation = "none" | "hover" | "ambient" | "loading";

interface AgentCloudLogoProps {
  size?: number;
  animation?: LogoAnimation;
  className?: string;
}

export default function AgentCloudLogo({
  size = 24,
  animation = "ambient",
  className = "",
}: AgentCloudLogoProps) {
  const rawId = useId();
  const uid = rawId.replace(/[^a-zA-Z0-9_-]/g, "");

  const modeClass =
    animation === "hover"
      ? "ac-logo-hover"
      : animation === "ambient"
        ? "ac-logo-ambient"
        : animation === "loading"
          ? "ac-logo-loading"
          : "";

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
          <stop offset="0" stopColor="#4a4fc4" />
          <stop offset="1" stopColor="#2b2f86" />
        </linearGradient>
        <linearGradient id={`${uid}-mid`} x1="0" y1="0" x2="0" y2="1">
          <stop offset="0" stopColor="#4f8cff" />
          <stop offset="1" stopColor="#3037a8" />
        </linearGradient>
        <linearGradient id={`${uid}-front`} x1="0" y1="0" x2="0" y2="1">
          <stop offset="0" stopColor="#9a8cff" />
          <stop offset="0.45" stopColor="#5a46d6" />
          <stop offset="1" stopColor="#2f2488" />
        </linearGradient>
      </defs>

      <g className="ac-layer-back">
        <path
          d="M55 54 L99 79 L55 104 L11 79 Z"
          fill={`url(#${uid}-back)`}
          stroke={`url(#${uid}-back)`}
          strokeWidth="8"
          strokeLinejoin="round"
          opacity="0.9"
        />
      </g>

      <g className="ac-layer-mid">
        <path
          d="M55 34 L99 59 L55 84 L11 59 Z"
          fill={`url(#${uid}-mid)`}
          stroke={`url(#${uid}-mid)`}
          strokeWidth="8"
          strokeLinejoin="round"
          opacity="0.95"
        />
      </g>

      <g className="ac-layer-front">
        <path
          d="M55 10 L99 35 L55 60 L11 35 Z"
          fill={`url(#${uid}-front)`}
          stroke={`url(#${uid}-front)`}
          strokeWidth="8"
          strokeLinejoin="round"
        />
        <path
          className="ac-logo-rim"
          d="M55 6 L103 35 L55 64 L7 35 Z"
          fill="none"
          stroke="#b6acff"
          strokeOpacity="0.55"
          strokeWidth="1.1"
          strokeLinejoin="round"
        />
        <g
          className="ac-logo-glyph"
          fill="none"
          stroke="#ffffff"
          strokeWidth="3.2"
          strokeLinecap="round"
          strokeLinejoin="round"
        >
          <polyline className="ac-glyph-left" points="43,27 35,35 43,43" />
          <line className="ac-glyph-slash" x1="60" y1="24" x2="50" y2="46" />
          <polyline className="ac-glyph-right" points="67,27 75,35 67,43" />
        </g>
      </g>
    </svg>
  );
}

