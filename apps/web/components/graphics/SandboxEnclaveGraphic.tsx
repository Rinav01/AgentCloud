"use client";

import React from "react";
import { motion } from "motion/react";

export default function SandboxEnclaveGraphic() {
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

        {/* Isometric Sandbox Container Cube */}
        <g stroke="#3f3f46" strokeWidth="1.5" strokeLinejoin="round">
          {/* Top Face */}
          <path d="M 65 35 L 105 18 L 145 35 L 105 52 Z" fill="#18181b" />
          {/* Left Face */}
          <path d="M 65 35 L 105 52 V 90 L 65 73 Z" fill="#141417" />
          {/* Right Face */}
          <path d="M 105 52 L 145 35 V 73 L 105 90 Z" fill="#18181b" />
        </g>

        {/* Dynamic Boundary Pulse Line around container */}
        <motion.path
          d="M 65 35 L 105 18 L 145 35 V 73 L 105 90 L 65 73 Z"
          stroke="#3b82f6"
          strokeWidth="1.8"
          strokeDasharray="6 6"
          animate={{ strokeDashoffset: [0, -48] }}
          transition={{ duration: 3, repeat: Infinity, ease: "linear" }}
        />

        {/* Data Transit Pipeline */}
        <path
          d="M 145 54 H 185"
          stroke="#27272a"
          strokeWidth="2"
          strokeLinecap="round"
        />

        {/* Animated Data Transit Beam */}
        <motion.path
          d="M 145 54 H 185"
          stroke="#60a5fa"
          strokeWidth="2"
          strokeLinecap="round"
          initial={{ pathLength: 0, opacity: 0 }}
          animate={{ pathLength: [0, 1, 1], opacity: [0, 1, 0] }}
          transition={{ duration: 1.8, repeat: Infinity, ease: "easeInOut" }}
        />

        {/* Traveling Data Packet */}
        <motion.circle
          cy="54"
          r="3.5"
          fill="#60a5fa"
          animate={{ cx: [145, 185] }}
          transition={{ duration: 1.8, repeat: Infinity, ease: "easeInOut" }}
        />

        {/* Verified Container Core Beacon inside Cube */}
        <motion.circle
          cx="105"
          cy="52"
          r="4.5"
          fill="#3b82f6"
          animate={{ scale: [0.8, 1.2, 0.8], opacity: [0.5, 1, 0.5] }}
          transition={{ duration: 2, repeat: Infinity, ease: "easeInOut" }}
        />

        {/* Clean Output Indicator with Expanding Radar Ring */}
        <circle cx="195" cy="54" r="6" fill="#18181b" stroke="#10b981" strokeWidth="1.8" />
        <motion.circle
          cx="195"
          cy="54"
          r="10"
          stroke="#10b981"
          strokeWidth="1"
          animate={{ scale: [0.6, 1.4], opacity: [0.8, 0] }}
          transition={{ duration: 1.8, repeat: Infinity, ease: "easeOut" }}
        />
        <circle cx="195" cy="54" r="2.5" fill="#34d399" />
      </svg>
    </div>
  );
}
