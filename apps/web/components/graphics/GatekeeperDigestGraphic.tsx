"use client";

import React from "react";
import { motion } from "motion/react";

export default function GatekeeperDigestGraphic() {
  return (
    <div className="relative flex h-36 w-full items-center justify-center overflow-hidden">
      <svg
        viewBox="0 0 240 120"
        className="h-full w-full"
        fill="none"
        xmlns="http://www.w3.org/2000/svg"
      >
        {/* Subtle Background Guide Lines */}
        <line x1="0" y1="30" x2="240" y2="30" stroke="#27272a" strokeWidth="0.5" strokeDasharray="2 4" opacity="0.5" />
        <line x1="0" y1="60" x2="240" y2="60" stroke="#27272a" strokeWidth="0.5" strokeDasharray="2 4" opacity="0.5" />
        <line x1="0" y1="90" x2="240" y2="90" stroke="#27272a" strokeWidth="0.5" strokeDasharray="2 4" opacity="0.5" />

        {/* Incoming Verified Commit / Artifact Hash Node */}
        <g transform="translate(30, 60)">
          <circle r="14" fill="#18181b" stroke="#3f3f46" strokeWidth="1.5" />
          {/* Git Commit Hash glyph */}
          <circle r="4" fill="#71717a" />
          <line x1="-14" y1="0" x2="-4" y2="0" stroke="#52525b" strokeWidth="1.5" />
          <line x1="4" y1="0" x2="14" y2="0" stroke="#52525b" strokeWidth="1.5" />
        </g>

        {/* Connecting Line to Gatekeeper */}
        <line x1="44" y1="60" x2="88" y2="60" stroke="#27272a" strokeWidth="2" strokeDasharray="3 3" />
        <motion.circle
          cy="60"
          r="2.5"
          fill="#34d399"
          animate={{ cx: [44, 88] }}
          transition={{ duration: 2, repeat: Infinity, ease: "easeInOut" }}
        />

        {/* Central Cryptographic Vault Gatekeeper Shield */}
        <g transform="translate(112, 60)">
          {/* Hexagonal Shield Perimeter */}
          <path
            d="M 0 -26 L 22 -13 L 22 13 L 0 26 L -22 13 L -22 -13 Z"
            fill="#121215"
            stroke="#27272a"
            strokeWidth="1.8"
          />

          {/* Animated Scanning Authorization Laser (Vertical pass inside shield) */}
          <motion.line
            x1="-18"
            x2="18"
            stroke="#10b981"
            strokeWidth="1.8"
            animate={{ y1: [-20, 20, -20], y2: [-20, 20, -20] }}
            transition={{ duration: 2.8, repeat: Infinity, ease: "easeInOut" }}
          />

          {/* Cryptographic Gatekeeper Lock (Snaps shut) */}
          <rect
            x="-8"
            y="-3"
            width="16"
            height="13"
            rx="2"
            fill="#064e3b"
            stroke="#34d399"
            strokeWidth="1.2"
          />
          {/* Lock Shackle - Animated Snap Movement */}
          <motion.path
            d="M -5 -3 V -9 C -5 -12.5 5 -12.5 5 -9 V -3"
            stroke="#34d399"
            strokeWidth="1.4"
            strokeLinecap="round"
            animate={{ y: [0, -3, 0] }}
            transition={{ duration: 3, repeat: Infinity, ease: "easeInOut" }}
          />
          <circle cx="0" cy="3.5" r="1.5" fill="#ecfdf5" />
        </g>

        {/* Gate Authorization Rail (Upper and Lower Barrier Pins) */}
        <motion.line
          x1="140"
          y1="40"
          x2="140"
          y2="52"
          stroke="#10b981"
          strokeWidth="2.5"
          strokeLinecap="round"
          animate={{ y1: [40, 34, 40], y2: [52, 46, 52] }}
          transition={{ duration: 3, repeat: Infinity, ease: "easeInOut" }}
        />
        <motion.line
          x1="140"
          y1="80"
          x2="140"
          y2="68"
          stroke="#10b981"
          strokeWidth="2.5"
          strokeLinecap="round"
          animate={{ y1: [80, 86, 80], y2: [68, 74, 68] }}
          transition={{ duration: 3, repeat: Infinity, ease: "easeInOut" }}
        />

        {/* Live Ingress Channel Path */}
        <motion.path
          d="M 136 60 H 182"
          stroke="#10b981"
          strokeWidth="2"
          strokeLinecap="round"
          initial={{ pathLength: 0, opacity: 0 }}
          animate={{ pathLength: [0, 1, 1], opacity: [0, 1, 0] }}
          transition={{ duration: 2, delay: 0.5, repeat: Infinity, ease: "easeInOut" }}
        />

        {/* Multi-tier Production Router Target */}
        <g transform="translate(196, 60)">
          {/* Server Node Rack */}
          <rect x="-14" y="-18" width="28" height="36" rx="3" fill="#18181b" stroke="#3f3f46" strokeWidth="1.5" />
          <line x1="-8" y1="-8" x2="8" y2="-8" stroke="#52525b" strokeWidth="1.5" strokeLinecap="round" />
          <line x1="-8" y1="0" x2="8" y2="0" stroke="#52525b" strokeWidth="1.5" strokeLinecap="round" />
          <line x1="-8" y1="8" x2="8" y2="8" stroke="#52525b" strokeWidth="1.5" strokeLinecap="round" />

          {/* Active Live Production Green LEDs */}
          <motion.circle
            cx="8"
            cy="-8"
            r="1.8"
            fill="#34d399"
            animate={{ opacity: [0.3, 1, 0.3] }}
            transition={{ duration: 1.2, repeat: Infinity }}
          />
          <motion.circle
            cx="8"
            cy="0"
            r="1.8"
            fill="#34d399"
            animate={{ opacity: [1, 0.3, 1] }}
            transition={{ duration: 1.2, repeat: Infinity }}
          />
          <motion.circle
            cx="8"
            cy="8"
            r="1.8"
            fill="#34d399"
            animate={{ opacity: [0.4, 1, 0.4] }}
            transition={{ duration: 1.5, repeat: Infinity }}
          />
        </g>
      </svg>
    </div>
  );
}
