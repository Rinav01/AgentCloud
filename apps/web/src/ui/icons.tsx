import type { IconType } from "react-icons";
import {
  LuBot,
  LuBox,
  LuCog,
  LuDatabase,
  LuFileCode,
  LuFilePen,
  LuFileSearch,
  LuFolderTree,
  LuGitCompare,
  LuGlobe,
  LuMonitor,
  LuScanSearch,
  LuServer,
  LuSparkles,
  LuSquareTerminal,
  LuTestTubeDiagonal,
  LuTrash2,
  LuPencil,
  LuSearch,
  LuPackage,
} from "react-icons/lu";
import {
  SiAngular,
  SiBun,
  SiDjango,
  SiDocker,
  SiExpress,
  SiFastapi,
  SiFlask,
  SiGithub,
  SiGo,
  SiGooglegemini,
  SiJavascript,
  SiKoa,
  SiMongodb,
  SiMysql,
  SiNestjs,
  SiNextdotjs,
  SiNginx,
  SiNodedotjs,
  SiNpm,
  SiPnpm,
  SiPostgresql,
  SiPrisma,
  SiPypi,
  SiPython,
  SiReact,
  SiRedis,
  SiSqlalchemy,
  SiSqlite,
  SiSvelte,
  SiTypescript,
  SiVuedotjs,
  SiYarn,
} from "react-icons/si";
import type { NodeId } from "../api/trace";

const key = (s: string | null | undefined) => (s ?? "").toLowerCase().replace(/[^a-z0-9]/g, "");

const FRAMEWORKS: Record<string, IconType> = {
  react: SiReact,
  nextjs: SiNextdotjs,
  next: SiNextdotjs,
  vue: SiVuedotjs,
  vuejs: SiVuedotjs,
  angular: SiAngular,
  svelte: SiSvelte,
  sveltekit: SiSvelte,
  fastapi: SiFastapi,
  flask: SiFlask,
  django: SiDjango,
  express: SiExpress,
  nestjs: SiNestjs,
  koa: SiKoa,
};

const LANGUAGES: Record<string, IconType> = {
  python: SiPython,
  javascript: SiJavascript,
  typescript: SiTypescript,
  node: SiNodedotjs,
  go: SiGo,
};

const PACKAGE_MANAGERS: Record<string, IconType> = { npm: SiNpm, pnpm: SiPnpm, yarn: SiYarn, bun: SiBun, pip: SiPypi };

const DATABASES: Record<string, IconType> = {
  postgresql: SiPostgresql,
  postgres: SiPostgresql,
  mysql: SiMysql,
  mongodb: SiMongodb,
  redis: SiRedis,
  sqlite: SiSqlite,
  sqlalchemy: SiSqlalchemy,
  prisma: SiPrisma,
};

export const frameworkIcon = (name: string | null) => FRAMEWORKS[key(name)] ?? LuFileCode;
export const languageIcon = (name: string | null) => LANGUAGES[key(name)] ?? LuFileCode;
export const packageManagerIcon = (name: string | null) => PACKAGE_MANAGERS[key(name)] ?? LuPackage;
export const databaseIcon = (name: string | null) => DATABASES[key(name)] ?? LuDatabase;
export { SiDocker as DockerIcon, SiNginx as NginxIcon, SiGithub as GithubIcon, SiGooglegemini as GeminiIcon };

/** Remediation agent tools (services/repo-scanner/agent/sandbox_tools.py). */
export const TOOL_META: Record<string, { icon: IconType; kind: "read" | "write" | "exec" | "verify"; label: string }> = {
  list_files: { icon: LuFolderTree, kind: "read", label: "List files" },
  read_file: { icon: LuFileSearch, kind: "read", label: "Read file" },
  search_files: { icon: LuSearch, kind: "read", label: "Search" },
  write_file: { icon: LuFilePen, kind: "write", label: "Write file" },
  modify_file: { icon: LuPencil, kind: "write", label: "Modify file" },
  delete_file: { icon: LuTrash2, kind: "write", label: "Delete file" },
  run_command: { icon: LuSquareTerminal, kind: "exec", label: "Run command" },
  git_diff: { icon: LuGitCompare, kind: "verify", label: "Git diff" },
  run_analyzer: { icon: LuScanSearch, kind: "verify", label: "Re-run analyzer" },
};

export const NODE_META: Record<NodeId, { icon: IconType; label: string; tone: string }> = {
  web: { icon: LuMonitor, label: "You", tone: "ink" },
  api: { icon: LuServer, label: "Backend API", tone: "ink" },
  github: { icon: SiGithub, label: "GitHub", tone: "ink" },
  sandbox: { icon: LuBox, label: "Sandbox", tone: "sandbox" },
  analyzer: { icon: LuScanSearch, label: "Analyzer", tone: "analyzer" },
  agent: { icon: LuBot, label: "AI agent", tone: "agent" },
  llm: { icon: SiGooglegemini, label: "Gemini", tone: "agent" },
  tester: { icon: LuTestTubeDiagonal, label: "Docker tester", tone: "sandbox" },
  runtime: { icon: LuGlobe, label: "Live app", tone: "deploy" },
};

export { LuSparkles as SparkleIcon, LuCog as ConfigIcon };
