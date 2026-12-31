"use client";

import { useEffect } from "react";
import { create } from "zustand";
import {
  Activity, BadgeCheck, BookOpen, Bot, Boxes, CheckCheck, CircleCheck, Cloud, Code2, Container, Cpu, Database,
  Download, FileCode2, FileSearch, FileText, FlaskConical, FolderGit2, FolderTree, GitBranch, GitCommit, GitFork,
  GitMerge, Globe, HeartPulse, KeyRound, ListChecks, Lock, Network, Rocket, ScanLine, ScrollText, Search, Server,
  Settings, ShieldCheck, SlidersHorizontal, Terminal, ThumbsUp, User, Wrench, type LucideIcon,
} from "lucide-react";

/** Three icons for each side of the page, chosen to match what the page is about. */
const SCENES = {
  repository: [FolderGit2, GitFork, Code2, GitCommit, Search, FileCode2],
  branch: [GitBranch, FolderTree, GitCommit, GitMerge, FileCode2, FolderGit2],
  review: [ListChecks, Rocket, ShieldCheck, CircleCheck, Cloud, CheckCheck],
  code: [Download, FolderGit2, GitCommit, FileCode2, Boxes, Server],
  scan: [ScanLine, FileSearch, ShieldCheck, Code2, Search, ListChecks],
  secrets: [KeyRound, Lock, Database, ShieldCheck, FileText, KeyRound],
  build: [Container, Cpu, FlaskConical, Terminal, Boxes, CircleCheck],
  repair: [Bot, Wrench, FileCode2, GitMerge, FlaskConical, CircleCheck],
  approve: [ShieldCheck, ThumbsUp, BadgeCheck, ListChecks, GitMerge, Rocket],
  live: [Rocket, Globe, HeartPulse, Cloud, Server, Activity],
  logs: [Terminal, ScrollText, Activity, FileText, Server, Search],
  settings: [Settings, SlidersHorizontal, KeyRound, Lock, Database, Wrench],
  services: [Network, Server, Database, Boxes, Cloud, Globe],
  docs: [BookOpen, FileText, ScrollText, Search, Code2, Terminal],
  status: [HeartPulse, Activity, Server, CircleCheck, Database, Globe],
  profile: [User, FolderGit2, KeyRound, ShieldCheck, GitBranch, Settings],
} satisfies Record<string, LucideIcon[]>;

export type BackdropScene = keyof typeof SCENES;

/** The dashboard and any page not listed here get no art. */
export function sceneForPath(path: string): BackdropScene | null {
  if (path === "/projects/new") return "repository";
  if (/^\/projects\/[^/]+\/deploy/.test(path)) return "logs";
  if (/^\/projects\/[^/]+\/live/.test(path)) return "live";
  if (/^\/projects\/[^/]+\/fixes/.test(path)) return "repair";
  if (/^\/projects\/[^/]+\/settings/.test(path)) return "settings";
  if (/^\/projects\/[^/]+/.test(path)) return "build";
  if (path.startsWith("/services")) return "services";
  if (path.startsWith("/docs") || path.startsWith("/legal")) return "docs";
  if (path.startsWith("/status")) return "status";
  if (path.startsWith("/profile")) return "profile";
  return null;
}

const useSceneStore = create<{ scene: BackdropScene | null }>(() => ({ scene: null }));

/** A page with its own steps names the scene for the one on screen. */
export function useBackdropScene(scene: BackdropScene | null) {
  useEffect(() => {
    useSceneStore.setState({ scene });
    return () => useSceneStore.setState({ scene: null });
  }, [scene]);
}

const SPOTS = [
  { x: 62, y: 160, size: 64 },
  { x: 150, y: 360, size: 52 },
  { x: 40, y: 550, size: 88 },
];
const WIRE = "M94 224 C94 300 176 280 176 360 M176 412 C176 490 84 470 84 550 M84 638 C84 700 180 680 240 720";

function Side({ icons, mirrored }: { icons: LucideIcon[]; mirrored?: boolean }) {
  return (
    <svg
      viewBox="0 0 240 720"
      preserveAspectRatio={mirrored ? "xMaxYMid meet" : "xMinYMid meet"}
      fill="none"
      className={`absolute top-0 hidden h-full w-60 lg:block ${mirrored ? "right-0" : "left-0"}`}
    >
      <path d={WIRE} stroke="currentColor" strokeWidth="1.5" strokeDasharray="4 10" className="ac-scene-wire" />
      {icons.map((Icon, i) => {
        const spot = SPOTS[i];
        const x = mirrored ? 240 - spot.x - spot.size : spot.x;
        return (
          <g key={i} className="ac-scene-float" style={{ animationDelay: `${-(i * 2.3 + (mirrored ? 3.5 : 0))}s` }}>
            <Icon x={x} y={spot.y} width={spot.size} height={spot.size} strokeWidth={1} />
          </g>
        );
      })}
    </svg>
  );
}

/** Faint, slowly moving line art behind a page. Decoration only. */
export default function PageBackdrop({ fallback }: { fallback: BackdropScene | null }) {
  const scene = useSceneStore((s) => s.scene) ?? fallback;
  if (!scene) return null;
  const icons = SCENES[scene];

  return (
    <div aria-hidden="true" data-testid="page-backdrop" data-scene={scene} className="pointer-events-none absolute inset-0 -z-10 overflow-clip">
      <div className="sticky top-12 h-[calc(100vh-3rem)] w-full">
        <div key={scene} className="ac-scene-enter relative h-full w-full text-indigo-400">
          <Side icons={icons.slice(0, 3)} />
          <Side icons={icons.slice(3)} mirrored />
        </div>
      </div>
    </div>
  );
}
