"use client";

import React from "react";
import { motion } from "motion/react";
import { StageVisualScene } from "@/lib/deployment/stateCopy";
import { DeploymentState } from "@/lib/api/types";
import { useMotionEngine } from "@/lib/motion-engine";

export interface DeploymentStageCanvasProps {
  scene: StageVisualScene;
  state?: DeploymentState;
  framework?: string | null;
  port?: number | null;
  attempt?: number;
  maxAttempts?: number;
  probeLatencyMs?: number | null;
  missingSecretsCount?: number;
}

export default function DeploymentStageCanvas({
  scene,
  framework,
  port,
  attempt = 1,
  maxAttempts = 3,
  probeLatencyMs,
  missingSecretsCount = 0,
}: DeploymentStageCanvasProps) {
  const { reducedMotion: prefersReduced } = useMotionEngine();
  const displayFramework = (framework || "AST PARSE").slice(0, 14).toUpperCase();
  const displayPort = port ? `:${port}` : ":8000";
  const displayLatency =
    probeLatencyMs != null ? `${Math.round(probeLatencyMs)}ms` : "200 OK";

  return (
    <div
      data-testid={`stage-canvas-${scene}`}
      className="relative flex w-full items-center justify-center overflow-hidden rounded-xl border border-zinc-800/90 bg-[#09090b] p-2.5 sm:p-3"
    >
      <svg
        viewBox="0 0 360 176"
        className="h-auto max-h-[184px] w-full select-none"
        fill="none"
        xmlns="http://www.w3.org/2000/svg"
        role="img"
        aria-label={`Deployment visual stage: ${scene}`}
      >
        <defs>
          <linearGradient id="acStageBlue" x1="0%" y1="0%" x2="100%" y2="0%">
            <stop offset="0%" stopColor="#60a5fa" stopOpacity="0.15" />
            <stop offset="55%" stopColor="#60a5fa" stopOpacity="1" />
            <stop offset="100%" stopColor="#34d399" stopOpacity="0.95" />
          </linearGradient>
          <linearGradient id="acStageIndigo" x1="0%" y1="0%" x2="100%" y2="0%">
            <stop offset="0%" stopColor="#818cf8" stopOpacity="0.15" />
            <stop offset="50%" stopColor="#818cf8" stopOpacity="1" />
            <stop offset="100%" stopColor="#60a5fa" stopOpacity="0.95" />
          </linearGradient>
          <linearGradient id="acStageEmerald" x1="0%" y1="0%" x2="100%" y2="0%">
            <stop offset="0%" stopColor="#10b981" stopOpacity="0.2" />
            <stop offset="55%" stopColor="#34d399" stopOpacity="1" />
            <stop offset="100%" stopColor="#6ee7b7" stopOpacity="0.95" />
          </linearGradient>
          <radialGradient id="acCoreGlow" cx="50%" cy="50%" r="50%">
            <stop offset="0%" stopColor="#818cf8" stopOpacity="0.28" />
            <stop offset="100%" stopColor="#818cf8" stopOpacity="0" />
          </radialGradient>
          <radialGradient id="acLiveGlow" cx="50%" cy="50%" r="50%">
            <stop offset="0%" stopColor="#34d399" stopOpacity="0.28" />
            <stop offset="100%" stopColor="#34d399" stopOpacity="0" />
          </radialGradient>
        </defs>

        {/* Precision Dark-Zinc Coordinate Grid */}
        <g stroke="#1f1f27" strokeWidth="0.7" strokeDasharray="3 5" opacity="0.7">
          <line x1="0" y1="44" x2="360" y2="44" />
          <line x1="0" y1="88" x2="360" y2="88" />
          <line x1="0" y1="132" x2="360" y2="132" />
          <line x1="64" y1="12" x2="64" y2="164" />
          <line x1="180" y1="12" x2="180" y2="164" />
          <line x1="296" y1="12" x2="296" y2="164" />
        </g>

        <motion.g
          key={scene}
          initial={prefersReduced ? false : { opacity: 0, scale: 0.985 }}
          animate={{ opacity: 1, scale: 1 }}
          transition={{ duration: 0.2, ease: [0.23, 1, 0.32, 1] }}
          style={{ transformOrigin: "180px 88px" }}
        >
        {/* SCENE 1: AST SYNTAX DISCOVERY */}
        {scene === "ast-scan" && (
          <g>
            {/* Sweeping Laser Line */}
            {!prefersReduced && (
              <motion.line
                x1="28"
                x2="332"
                stroke="#60a5fa"
                strokeOpacity="0.4"
                strokeWidth="1.5"
                animate={{ y1: [24, 152, 24], y2: [24, 152, 24] }}
                transition={{ duration: 3.6, repeat: Infinity, ease: "easeInOut" }}
              />
            )}

            {/* Base AST Tree */}
            <path
              d="M 52 88 H 115 M 115 88 C 145 88, 150 44, 185 44 H 242 M 115 88 H 242 M 115 88 C 145 88, 150 132, 185 132 H 242"
              stroke="#27272a"
              strokeWidth="1.8"
              strokeLinecap="round"
            />

            {/* Animated Bezier Discovery Streams */}
            <motion.path
              d="M 52 88 H 115 C 145 88, 150 44, 185 44 H 242"
              stroke="url(#acStageBlue)"
              strokeWidth="2.2"
              strokeLinecap="round"
              initial={prefersReduced ? false : { pathLength: 0.2, opacity: 0.5 }}
              animate={
                prefersReduced
                  ? { pathLength: 1, opacity: 1 }
                  : { pathLength: [0, 1], opacity: [0.35, 1, 0.4] }
              }
              transition={{ duration: 2.3, repeat: Infinity, ease: "easeInOut" }}
            />
            <motion.path
              d="M 115 88 H 242"
              stroke="#60a5fa"
              strokeWidth="1.8"
              strokeLinecap="round"
              initial={prefersReduced ? false : { pathLength: 0.2, opacity: 0.4 }}
              animate={
                prefersReduced
                  ? { pathLength: 1, opacity: 0.9 }
                  : { pathLength: [0, 1], opacity: [0.25, 0.95, 0.3] }
              }
              transition={{
                duration: 2.3,
                delay: 0.3,
                repeat: Infinity,
                ease: "easeInOut",
              }}
            />
            <motion.path
              d="M 115 88 C 145 88, 150 132, 185 132 H 242"
              stroke="#34d399"
              strokeWidth="2"
              strokeLinecap="round"
              initial={prefersReduced ? false : { pathLength: 0.2, opacity: 0.4 }}
              animate={
                prefersReduced
                  ? { pathLength: 1, opacity: 0.9 }
                  : { pathLength: [0, 1], opacity: [0.25, 1, 0.35] }
              }
              transition={{
                duration: 2.5,
                delay: 0.55,
                repeat: Infinity,
                ease: "easeInOut",
              }}
            />

            {/* Git Source Node */}
            <g transform="translate(52, 88)">
              <circle r="19" fill="#121318" stroke="#3f3f46" strokeWidth="1.5" />
              <circle r="4.5" stroke="#fafafa" strokeWidth="1.6" />
              <line x1="-10" y1="0" x2="-4.5" y2="0" stroke="#fafafa" strokeWidth="1.6" />
              <line x1="4.5" y1="0" x2="10" y2="0" stroke="#fafafa" strokeWidth="1.6" />
              <text
                x="0"
                y="32"
                textAnchor="middle"
                fill="#a1a1aa"
                fontSize="8.5"
                fontFamily="monospace"
              >
                REPO
              </text>
            </g>

            {/* AST Fork Hub */}
            <motion.circle
              cx="115"
              cy="88"
              r="7"
              fill="#111216"
              stroke="#60a5fa"
              strokeWidth="2"
              animate={prefersReduced ? {} : { scale: [1, 1.18, 1] }}
              transition={{ duration: 2, repeat: Infinity }}
            />

            {/* Discovered Output Badges */}
            {[
              { y: 44, text: displayFramework, stroke: "#60a5fa", textFill: "#fafafa" },
              { y: 88, text: `PORT ${displayPort}`, stroke: "#818cf8", textFill: "#c7d2fe" },
              { y: 132, text: "READY CHECK", stroke: "#34d399", textFill: "#6ee7b7" },
            ].map((pill, idx) => (
              <g key={idx} transform={`translate(288, ${pill.y})`}>
                <rect
                  x="-46"
                  y="-13"
                  width="92"
                  height="26"
                  rx="7"
                  fill="#111216"
                  stroke={pill.stroke}
                  strokeOpacity="0.7"
                  strokeWidth="1.2"
                />
                <text
                  x="0"
                  y="3.5"
                  textAnchor="middle"
                  fill={pill.textFill}
                  fontSize="8.5"
                  fontWeight="bold"
                  fontFamily="monospace"
                >
                  {pill.text}
                </text>
              </g>
            ))}
          </g>
        )}

        {/* SCENE 2: ENCRYPTED SECRETS VAULT */}
        {scene === "secrets-vault" && (
          <g>
            <circle cx="180" cy="88" r="56" fill="url(#acCoreGlow)" />
            {/* Orbiting AES-256 Ring */}
            <motion.circle
              cx="180"
              cy="88"
              r="52"
              stroke="#818cf8"
              strokeWidth="1.4"
              strokeDasharray="10 8"
              animate={prefersReduced ? {} : { rotate: 360 }}
              transition={{ duration: 14, repeat: Infinity, ease: "linear" }}
              style={{ originX: "180px", originY: "88px" }}
            />

            {/* Key Input Slots (Left) */}
            {[56, 88, 120].map((y, idx) => (
              <g key={y}>
                <rect
                  x="30"
                  y={y - 10}
                  width="74"
                  height="20"
                  rx="5"
                  fill="#111216"
                  stroke="#3f3f46"
                />
                <text
                  x="67"
                  y={y + 3}
                  textAnchor="middle"
                  fill="#d4d4d8"
                  fontSize="8"
                  fontFamily="monospace"
                >
                  {idx === 0 ? "APP_SECRET" : idx === 1 ? "DB_URI" : "API_TOKEN"}
                </text>
                <motion.line
                  x1="104"
                  y1={y}
                  x2="146"
                  y2="88"
                  stroke="#818cf8"
                  strokeWidth="1.6"
                  strokeDasharray="4 4"
                  animate={prefersReduced ? {} : { strokeDashoffset: [16, 0] }}
                  transition={{ duration: 1.4, repeat: Infinity, ease: "linear" }}
                />
              </g>
            ))}

            {/* Hexagonal Vault Core */}
            <g transform="translate(180, 88)">
              <path
                d="M 0 -32 L 28 -16 L 28 16 L 0 32 L -28 16 L -28 -16 Z"
                fill="#12131a"
                stroke="#818cf8"
                strokeWidth="2"
              />
              <rect
                x="-9"
                y="-3"
                width="18"
                height="14"
                rx="2.5"
                fill="#1e1b4b"
                stroke="#a5b4fc"
                strokeWidth="1.3"
              />
              <path
                d="M -5 -3 V -9 C -5 -13 5 -13 5 -9 V -3"
                stroke="#a5b4fc"
                strokeWidth="1.5"
                strokeLinecap="round"
              />
              <circle cx="0" cy="4" r="1.8" fill="#34d399" />
            </g>

            {/* Encrypted Output Badge */}
            <motion.line
              x1="212"
              y1="88"
              x2="254"
              y2="88"
              stroke="#34d399"
              strokeWidth="2"
              animate={prefersReduced ? {} : { opacity: [0.35, 1, 0.35] }}
              transition={{ duration: 1.8, repeat: Infinity }}
            />
            <g transform="translate(296, 88)">
              <rect
                x="-42"
                y="-18"
                width="84"
                height="36"
                rx="8"
                fill="#111216"
                stroke="#34d399"
                strokeOpacity="0.7"
              />
              <text
                x="0"
                y="-2"
                textAnchor="middle"
                fill="#34d399"
                fontSize="8.5"
                fontWeight="bold"
                fontFamily="monospace"
              >
                AES-256-GCM
              </text>
              <text
                x="0"
                y="10"
                textAnchor="middle"
                fill="#a1a1aa"
                fontSize="7.5"
                fontFamily="monospace"
              >
                {missingSecretsCount > 0
                  ? `${missingSecretsCount} NEEDED`
                  : "VAULT SEALED"}
              </text>
            </g>
          </g>
        )}

        {/* SCENE 3: ISOLATED CGROUP SANDBOX ENCLAVE */}
        {scene === "sandbox-enclave" && (
          <g>
            {/* Outer Cgroup Enclave Frame */}
            <rect
              x="34"
              y="22"
              width="196"
              height="132"
              rx="14"
              fill="#111216"
              stroke="#27272a"
              strokeWidth="1.4"
            />
            <motion.rect
              x="34"
              y="22"
              width="196"
              height="132"
              rx="14"
              stroke="#60a5fa"
              strokeWidth="1.5"
              strokeDasharray="7 5"
              animate={prefersReduced ? {} : { strokeDashoffset: [0, -48] }}
              transition={{ duration: 3.2, repeat: Infinity, ease: "linear" }}
            />
            <text
              x="48"
              y="40"
              fill="#60a5fa"
              fontSize="8.5"
              fontWeight="bold"
              fontFamily="monospace"
            >
              SANDBOX ENCLAVE · 512MB CAP
            </text>

            {/* Isometric Container Cube */}
            <g transform="translate(80, 96)" stroke="#3f3f46" strokeWidth="1.3">
              <path d="M -28 -12 L 0 -26 L 28 -12 L 0 2 Z" fill="#18181b" />
              <path d="M -28 -12 L 0 2 V 32 L -28 18 Z" fill="#131317" />
              <path d="M 0 2 L 28 -12 V 18 L 0 32 Z" fill="#18181b" />
              <motion.circle
                cx="0"
                cy="2"
                r="4"
                fill="#60a5fa"
                animate={
                  prefersReduced
                    ? {}
                    : { scale: [0.85, 1.25, 0.85], opacity: [0.55, 1, 0.55] }
                }
                transition={{ duration: 1.9, repeat: Infinity }}
              />
            </g>

            {/* Animated Container Layer Bars */}
            {[
              { y: 66, label: "IMAGE", w: 68, color: "#60a5fa" },
              { y: 92, label: "DEPS", w: 58, color: "#818cf8" },
              { y: 118, label: "PROBE", w: 74, color: "#34d399" },
            ].map((bar, idx) => (
              <g key={bar.label}>
                <text
                  x="122"
                  y={bar.y + 7}
                  fill="#a1a1aa"
                  fontSize="7.5"
                  fontFamily="monospace"
                >
                  {bar.label}
                </text>
                <rect
                  x="154"
                  y={bar.y}
                  width="62"
                  height="8"
                  rx="4"
                  fill="#181920"
                />
                <motion.rect
                  x="154"
                  y={bar.y}
                  height="8"
                  rx="4"
                  fill={bar.color}
                  initial={{ width: bar.w * 0.45 }}
                  animate={
                    prefersReduced
                      ? { width: bar.w * 0.78 }
                      : {
                          width: [bar.w * 0.45, bar.w * 0.82, bar.w * 0.55],
                        }
                  }
                  transition={{
                    duration: 2.2,
                    delay: idx * 0.25,
                    repeat: Infinity,
                    ease: "easeInOut",
                  }}
                />
              </g>
            ))}

            {/* Health Probe Transit Beam -> Radar Target */}
            <line x1="230" y1="88" x2="278" y2="88" stroke="#27272a" strokeWidth="2" />
            {!prefersReduced && (
              <motion.circle
                cy="88"
                r="3.2"
                fill="#60a5fa"
                animate={{ cx: [230, 278] }}
                transition={{ duration: 1.6, repeat: Infinity, ease: "easeInOut" }}
              />
            )}
            <g transform="translate(302, 88)">
              {!prefersReduced && (
                <motion.circle
                  r="24"
                  stroke="#34d399"
                  strokeWidth="1.1"
                  animate={{ scale: [0.75, 1.3], opacity: [0.75, 0] }}
                  transition={{ duration: 1.9, repeat: Infinity, ease: "easeOut" }}
                />
              )}
              <circle r="20" fill="#111216" stroke="#34d399" strokeWidth="1.6" />
              <text
                x="0"
                y="-1"
                textAnchor="middle"
                fill="#fafafa"
                fontSize="8"
                fontWeight="bold"
                fontFamily="monospace"
              >
                /healthz
              </text>
              <text
                x="0"
                y="9"
                textAnchor="middle"
                fill="#34d399"
                fontSize="7.5"
                fontFamily="monospace"
              >
                {displayPort}
              </text>
            </g>
          </g>
        )}

        {/* SCENE 4: AUTONOMOUS AI REMEDIATION LOOP */}
        {scene === "ai-remediation" && (
          <g>
            <circle cx="180" cy="88" r="54" fill="url(#acCoreGlow)" />

            {/* Faulty Spec Card (Left) */}
            <g transform="translate(68, 88)">
              <rect
                x="-38"
                y="-34"
                width="76"
                height="68"
                rx="9"
                fill="#121318"
                stroke="#3f3f46"
                strokeWidth="1.3"
              />
              <line x1="-24" y1="-16" x2="18" y2="-16" stroke="#52525b" strokeWidth="2" strokeLinecap="round" />
              <motion.line
                x1="-24"
                y1="-2"
                x2="22"
                y2="-2"
                stroke="#fb7185"
                strokeWidth="2.5"
                strokeLinecap="round"
                animate={prefersReduced ? {} : { opacity: [0.45, 1, 0.45] }}
                transition={{ duration: 1.4, repeat: Infinity }}
              />
              <line x1="-24" y1="12" x2="10" y2="12" stroke="#52525b" strokeWidth="2" strokeLinecap="round" />
              <text x="0" y="27" textAnchor="middle" fill="#fda4af" fontSize="7.5" fontFamily="monospace">
                FAULT TRACE
              </text>
            </g>

            {/* Defect -> AI Synthesis Beam */}
            <line x1="106" y1="88" x2="152" y2="88" stroke="#27272a" strokeWidth="2" />
            {!prefersReduced && (
              <motion.circle
                cy="88"
                r="3"
                fill="#fb7185"
                animate={{ cx: [106, 152] }}
                transition={{ duration: 1.5, repeat: Infinity, ease: "easeInOut" }}
              />
            )}

            {/* Central AI Synthesis Core */}
            <g transform="translate(180, 88)">
              <motion.circle
                r="26"
                fill="#171532"
                stroke="#818cf8"
                strokeWidth="1.8"
                animate={prefersReduced ? {} : { scale: [0.94, 1.08, 0.94] }}
                transition={{ duration: 2.2, repeat: Infinity, ease: "easeInOut" }}
              />
              <motion.path
                d="M 0 -11 L 3 -3 L 11 0 L 3 3 L 0 11 L -3 3 L -11 0 L -3 -3 Z"
                fill="#c7d2fe"
                animate={prefersReduced ? {} : { rotate: 360 }}
                transition={{ duration: 9, repeat: Infinity, ease: "linear" }}
              />
              <text
                x="0"
                y="42"
                textAnchor="middle"
                fill="#a5b4fc"
                fontSize="8.5"
                fontWeight="bold"
                fontFamily="monospace"
              >
                AI PATCH {attempt}/{maxAttempts}
              </text>
            </g>

            {/* AI -> Clean Patch Beam */}
            <line x1="208" y1="88" x2="254" y2="88" stroke="#27272a" strokeWidth="2" />
            {!prefersReduced && (
              <motion.circle
                cy="88"
                r="3"
                fill="#34d399"
                animate={{ cx: [208, 254] }}
                transition={{
                  duration: 1.5,
                  delay: 0.75,
                  repeat: Infinity,
                  ease: "easeInOut",
                }}
              />
            )}

            {/* Patched Target Card (Right) */}
            <g transform="translate(292, 88)">
              <rect
                x="-38"
                y="-34"
                width="76"
                height="68"
                rx="9"
                fill="#111514"
                stroke="#34d399"
                strokeWidth="1.4"
              />
              <line x1="-24" y1="-16" x2="18" y2="-16" stroke="#52525b" strokeWidth="2" strokeLinecap="round" />
              <motion.line
                x1="-24"
                y1="-2"
                x2="24"
                y2="-2"
                stroke="#34d399"
                strokeWidth="2.5"
                strokeLinecap="round"
                animate={prefersReduced ? {} : { opacity: [0.6, 1, 0.6] }}
                transition={{ duration: 1.4, delay: 0.4, repeat: Infinity }}
              />
              <line x1="-24" y1="12" x2="14" y2="12" stroke="#52525b" strokeWidth="2" strokeLinecap="round" />
              <text x="0" y="27" textAnchor="middle" fill="#6ee7b7" fontSize="7.5" fontFamily="monospace">
                + GIT DIFF OK
              </text>
            </g>
          </g>
        )}

        {/* SCENE 5: SHA-256 GATEKEEPER & BLUE/GREEN PROMOTION */}
        {scene === "gatekeeper-seal" && (
          <g>
            {/* Artifact Node */}
            <g transform="translate(62, 88)">
              <circle r="20" fill="#121318" stroke="#60a5fa" strokeWidth="1.5" />
              <text x="0" y="-1" textAnchor="middle" fill="#fafafa" fontSize="8" fontWeight="bold" fontFamily="monospace">
                IMAGE
              </text>
              <text x="0" y="9" textAnchor="middle" fill="#60a5fa" fontSize="7.5" fontFamily="monospace">
                PASSED
              </text>
            </g>

            <motion.line
              x1="82"
              y1="88"
              x2="146"
              y2="88"
              stroke="url(#acStageIndigo)"
              strokeWidth="2.2"
              strokeDasharray="5 4"
              animate={prefersReduced ? {} : { strokeDashoffset: [18, 0] }}
              transition={{ duration: 1.2, repeat: Infinity, ease: "linear" }}
            />

            {/* Cryptographic Shield */}
            <g transform="translate(180, 88)">
              <path
                d="M 0 -34 L 29 -17 L 29 17 L 0 34 L -29 17 L -29 -17 Z"
                fill="#111216"
                stroke="#34d399"
                strokeWidth="1.8"
              />
              {!prefersReduced && (
                <motion.line
                  x1="-21"
                  x2="21"
                  stroke="#34d399"
                  strokeWidth="1.5"
                  animate={{ y1: [-20, 20, -20], y2: [-20, 20, -20] }}
                  transition={{ duration: 2.6, repeat: Infinity, ease: "easeInOut" }}
                />
              )}
              <text x="0" y="-2" textAnchor="middle" fill="#fafafa" fontSize="8.5" fontWeight="bold" fontFamily="monospace">
                SHA-256
              </text>
              <text x="0" y="10" textAnchor="middle" fill="#34d399" fontSize="7.5" fontFamily="monospace">
                GATE SEAL
              </text>
            </g>

            <motion.line
              x1="210"
              y1="88"
              x2="268"
              y2="88"
              stroke="#34d399"
              strokeWidth="2.4"
              animate={prefersReduced ? {} : { opacity: [0.35, 1, 0.35] }}
              transition={{ duration: 1.5, repeat: Infinity }}
            />

            {/* Edge Ingress Server Rack */}
            <g transform="translate(298, 88)">
              <rect
                x="-28"
                y="-24"
                width="56"
                height="48"
                rx="8"
                fill="#121318"
                stroke="#34d399"
                strokeOpacity="0.8"
                strokeWidth="1.4"
              />
              {[-10, 0, 10].map((ry, i) => (
                <g key={ry}>
                  <line x1="-18" y1={ry} x2="8" y2={ry} stroke="#52525b" strokeWidth="1.8" strokeLinecap="round" />
                  <motion.circle
                    cx="16"
                    cy={ry}
                    r="2.2"
                    fill="#34d399"
                    animate={prefersReduced ? {} : { opacity: [0.35, 1, 0.35] }}
                    transition={{ duration: 1.3, delay: i * 0.25, repeat: Infinity }}
                  />
                </g>
              ))}
            </g>
          </g>
        )}

        {/* SCENE 6: LIVE PRODUCTION INGRESS & HEARTBEAT */}
        {scene === "live-ingress" && (
          <g>
            <circle cx="290" cy="88" r="56" fill="url(#acLiveGlow)" />

            {/* Global HTTPS Client Node */}
            <g transform="translate(56, 88)">
              <circle r="22" fill="#111216" stroke="#34d399" strokeOpacity="0.6" strokeWidth="1.4" />
              <circle r="11" stroke="#fafafa" strokeWidth="1.2" />
              <line x1="-11" y1="0" x2="11" y2="0" stroke="#fafafa" strokeWidth="1.1" />
              <ellipse cx="0" cy="0" rx="5.5" ry="11" stroke="#fafafa" strokeWidth="1.1" />
              <text x="0" y="34" textAnchor="middle" fill="#a1a1aa" fontSize="8" fontFamily="monospace">
                HTTPS
              </text>
            </g>

            {/* TLS Edge -> Container Beam */}
            <path d="M 78 88 H 254" stroke="#1f2937" strokeWidth="2.2" />
            <motion.path
              d="M 78 88 H 254"
              stroke="url(#acStageEmerald)"
              strokeWidth="2.6"
              strokeLinecap="round"
              initial={prefersReduced ? false : { pathLength: 0.25 }}
              animate={
                prefersReduced
                  ? { pathLength: 1 }
                  : { pathLength: [0.2, 1, 0.2], opacity: [0.55, 1, 0.55] }
              }
              transition={{ duration: 2.2, repeat: Infinity, ease: "easeInOut" }}
            />

            {/* Heartbeat ECG Waveform Node in Middle */}
            <g transform="translate(168, 88)">
              <rect
                x="-42"
                y="-22"
                width="84"
                height="44"
                rx="9"
                fill="#111216"
                stroke="#34d399"
                strokeOpacity="0.65"
              />
              <motion.path
                d="M -28 2 H -14 L -8 -10 L 0 11 L 7 -6 L 13 2 H 28"
                stroke="#34d399"
                strokeWidth="1.9"
                strokeLinecap="round"
                strokeLinejoin="round"
                initial={prefersReduced ? false : { pathLength: 0.3 }}
                animate={prefersReduced ? { pathLength: 1 } : { pathLength: [0, 1] }}
                transition={{ duration: 1.6, repeat: Infinity, ease: "easeOut" }}
              />
              <text x="0" y="34" textAnchor="middle" fill="#6ee7b7" fontSize="8" fontFamily="monospace">
                {displayLatency}
              </text>
            </g>

            {/* Verified Live App Core */}
            <g transform="translate(292, 88)">
              {!prefersReduced && (
                <motion.circle
                  r="34"
                  stroke="#34d399"
                  strokeWidth="1.2"
                  animate={{ scale: [0.85, 1.25], opacity: [0.7, 0] }}
                  transition={{ duration: 2.2, repeat: Infinity, ease: "easeOut" }}
                />
              )}
              <circle r="27" fill="#091510" stroke="#34d399" strokeWidth="2" />
              <text x="0" y="-2" textAnchor="middle" fill="#fafafa" fontSize="9.5" fontWeight="bold" fontFamily="monospace">
                LIVE
              </text>
              <text x="0" y="10" textAnchor="middle" fill="#34d399" fontSize="8" fontFamily="monospace">
                {displayPort}
              </text>
            </g>
          </g>
        )}

        {/* SCENE 7: FAULT DIAGNOSTIC & RECOVERY */}
        {scene === "fault-diagnostic" && (
          <g>
            {/* Completed Step 1 -> Halted Node -> Recovery Path */}
            <line x1="72" y1="88" x2="152" y2="88" stroke="#34d399" strokeWidth="2" />
            <line
              x1="208"
              y1="88"
              x2="286"
              y2="88"
              stroke="#3f3f46"
              strokeWidth="1.8"
              strokeDasharray="4 4"
            />

            {/* Checkpoint OK Node */}
            <g transform="translate(56, 88)">
              <circle r="17" fill="#111216" stroke="#34d399" strokeWidth="1.5" />
              <path
                d="M -5 0 L -1 4 L 6 -4"
                stroke="#34d399"
                strokeWidth="2"
                strokeLinecap="round"
                strokeLinejoin="round"
              />
              <text x="0" y="30" textAnchor="middle" fill="#a1a1aa" fontSize="7.5" fontFamily="monospace">
                CHECKED
              </text>
            </g>

            {/* Halted Diagnostic Focus Node */}
            <g transform="translate(180, 88)">
              {!prefersReduced && (
                <motion.circle
                  r="33"
                  stroke="#fb7185"
                  strokeWidth="1.2"
                  animate={{ scale: [0.9, 1.2, 0.9], opacity: [0.6, 0.15, 0.6] }}
                  transition={{ duration: 2.4, repeat: Infinity }}
                />
              )}
              <circle r="25" fill="#191115" stroke="#fb7185" strokeWidth="1.8" />
              <line x1="0" y1="-9" x2="0" y2="2" stroke="#fda4af" strokeWidth="2.2" strokeLinecap="round" />
              <circle cx="0" cy="9" r="1.6" fill="#fda4af" />
              <text x="0" y="39" textAnchor="middle" fill="#fda4af" fontSize="8" fontWeight="bold" fontFamily="monospace">
                PAUSED HERE
              </text>
            </g>

            {/* Guided Recovery Action Card */}
            <g transform="translate(298, 88)">
              <rect
                x="-38"
                y="-20"
                width="76"
                height="40"
                rx="8"
                fill="#12131a"
                stroke="#818cf8"
                strokeWidth="1.4"
              />
              <text x="0" y="-2" textAnchor="middle" fill="#c7d2fe" fontSize="8" fontWeight="bold" fontFamily="monospace">
                1-CLICK
              </text>
              <text x="0" y="10" textAnchor="middle" fill="#a1a1aa" fontSize="7.5" fontFamily="monospace">
                RECOVERY
              </text>
            </g>
          </g>
        )}
        </motion.g>
      </svg>
    </div>
  );
}
