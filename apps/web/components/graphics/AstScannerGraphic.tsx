"use client";

import React from "react";
import { motion } from "motion/react";

export default function AstScannerGraphic() {
  return (
    <div className="relative flex h-36 w-full items-center justify-center overflow-hidden">
      {/* Moving Laser Sweep Beam */}
      <motion.div
        animate={{ y: [-30, 90, -30] }}
        transition={{ duration: 3.5, repeat: Infinity, ease: "easeInOut" }}
        className="pointer-events-none absolute inset-x-0 h-[2px] bg-blue-400/45"
      />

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

        {/* Static Base Tree Paths */}
        <path
          d="M 30 60 H 75 M 75 60 L 120 35 M 75 60 L 120 85 M 120 35 H 165 M 120 85 H 165"
          stroke="#27272a"
          strokeWidth="1.8"
          strokeLinecap="round"
          strokeLinejoin="round"
        />

        {/* Animated Light Pulses on Branches */}
        <motion.path
          d="M 30 60 H 75"
          stroke="#3b82f6"
          strokeWidth="2"
          strokeLinecap="round"
          initial={{ pathLength: 0, opacity: 0 }}
          animate={{ pathLength: [0, 1, 1], opacity: [0, 1, 0] }}
          transition={{ duration: 2, repeat: Infinity, ease: "easeInOut" }}
        />

        <motion.path
          d="M 75 60 L 120 35 H 165"
          stroke="#3b82f6"
          strokeWidth="2"
          strokeLinecap="round"
          strokeLinejoin="round"
          initial={{ pathLength: 0, opacity: 0 }}
          animate={{ pathLength: [0, 1, 1], opacity: [0, 1, 0] }}
          transition={{ duration: 2.5, delay: 0.4, repeat: Infinity, ease: "easeInOut" }}
        />

        <motion.path
          d="M 75 60 L 120 85 H 165"
          stroke="#10b981"
          strokeWidth="2"
          strokeLinecap="round"
          strokeLinejoin="round"
          initial={{ pathLength: 0, opacity: 0 }}
          animate={{ pathLength: [0, 1, 1], opacity: [0, 1, 0] }}
          transition={{ duration: 2.5, delay: 0.6, repeat: Infinity, ease: "easeInOut" }}
        />

        {/* Root Source Node */}
        <circle cx="30" cy="60" r="6" fill="#18181b" stroke="#71717a" strokeWidth="1.8" />

        {/* Intermediate AST Fork */}
        <motion.circle
          cx="75"
          cy="60"
          r="5"
          fill="#18181b"
          stroke="#3b82f6"
          strokeWidth="1.8"
          animate={{ stroke: ["#3b82f6", "#93c5fd", "#3b82f6"] }}
          transition={{ duration: 2, repeat: Infinity }}
        />

        {/* Branch Nodes */}
        <circle cx="120" cy="35" r="4.5" fill="#18181b" stroke="#52525b" strokeWidth="1.5" />
        <circle cx="120" cy="85" r="4.5" fill="#18181b" stroke="#52525b" strokeWidth="1.5" />

        {/* Animated Target Nodes */}
        <motion.circle
          cx="165"
          cy="35"
          r="5.5"
          fill="#3b82f6"
          animate={{ scale: [1, 1.25, 1], opacity: [0.7, 1, 0.7] }}
          transition={{ duration: 1.8, repeat: Infinity, ease: "easeInOut" }}
        />
        <motion.circle
          cx="165"
          cy="85"
          r="5.5"
          fill="#10b981"
          animate={{ scale: [1, 1.25, 1], opacity: [0.7, 1, 0.7] }}
          transition={{ duration: 1.8, delay: 0.5, repeat: Infinity, ease: "easeInOut" }}
        />

        {/* Animated Check Mark */}
        <motion.path
          d="M 188 56 L 194 62 L 206 50"
          stroke="#10b981"
          strokeWidth="2.2"
          strokeLinecap="round"
          strokeLinejoin="round"
          initial={{ pathLength: 0, opacity: 0 }}
          animate={{ pathLength: [0, 1, 1], opacity: [0, 1, 1] }}
          transition={{ duration: 1.8, delay: 1, repeat: Infinity, repeatDelay: 2 }}
        />
      </svg>
    </div>
  );
}
