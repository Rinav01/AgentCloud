import type { NextConfig } from "next";

const backendUrl = process.env.BACKEND_INTERNAL_URL || "http://127.0.0.1:8000";
const isDev = process.env.NODE_ENV !== "production";

function getConfiguredBackendOrigin(): string {
  const raw = process.env.NEXT_PUBLIC_BACKEND_URL?.trim();
  if (!raw) return "";
  try {
    return new URL(raw).origin;
  } catch {
    return "";
  }
}

const configuredBackendOrigin = getConfiguredBackendOrigin();
const appsDomain = (process.env.NEXT_PUBLIC_APPS_DOMAIN || "").trim().toLowerCase();
const connectSources = [
  "'self'",
  ...(isDev
    ? [
        "http://localhost:*",
        "http://*.localhost:*", // dev-stack apps: http://<slug>.localhost:<APPS_DEV_PORT>
        "http://127.0.0.1:*",
        "ws://localhost:*",
        "ws://*.localhost:*",
        "ws://127.0.0.1:*",
        ...(configuredBackendOrigin ? [configuredBackendOrigin] : []),
        "https:",
        "wss:",
      ]
    : [
        ...(configuredBackendOrigin && configuredBackendOrigin.startsWith("https://")
          ? [configuredBackendOrigin, configuredBackendOrigin.replace(/^https:/, "wss:")]
          : []),
        ...(appsDomain ? [`https://*.${appsDomain}`, `wss://*.${appsDomain}`] : []),
      ]),
].join(" ");

const frameSources = [
  "'self'",
  ...(isDev
    ? ["http://localhost:*", "http://*.localhost:*", "http://127.0.0.1:*", "https:"]
    : appsDomain
      ? [`https://*.${appsDomain}`]
      : []),
].join(" ");

const scriptSrc = isDev ? "script-src 'self' 'unsafe-inline' 'unsafe-eval'" : "script-src 'self' 'unsafe-inline'";

const securityHeaders = [
  { key: "X-Frame-Options", value: "DENY" },
  { key: "X-Content-Type-Options", value: "nosniff" },
  { key: "Referrer-Policy", value: "strict-origin-when-cross-origin" },
  { key: "Permissions-Policy", value: "camera=(), microphone=(), geolocation=()" },
  ...(!isDev
    ? [{ key: "Strict-Transport-Security", value: "max-age=63072000; includeSubDomains; preload" }]
    : []),
  {
    key: "Content-Security-Policy",
    value: [
      "default-src 'self'",
      scriptSrc,
      "style-src 'self' 'unsafe-inline'",
      "img-src 'self' data: blob: https:",
      "font-src 'self' data:",
      `connect-src ${connectSources}`,
      `frame-src ${frameSources}`,
      "frame-ancestors 'none'",
      "base-uri 'self'",
      "form-action 'self'",
    ].join("; "),
  },
];

const nextConfig: NextConfig = {
  /* config options here */
  output: "standalone",
  poweredByHeader: false,
  allowedDevOrigins: ["100.90.114.98", "100.90.114.98:3000"],
  async headers() {
    return [
      {
        source: "/(.*)",
        headers: securityHeaders,
      },
    ];
  },
  experimental: {
    agentFeedback: true,
    agentUpgrade: "security",
  },
  cacheComponents: true,
  partialPrefetching: true,
  turbopack: {
    rules: {
      "*.css": {
        loaders: ["@tailwindcss/turbopack"],
        as: "*.css",
      },
    },
  },
  async rewrites() {
    return [
      {
        source: "/api/:path*",
        destination: `${backendUrl}/api/:path*`,
      },
      {
        source: "/deployments/:path*",
        destination: `${backendUrl}/deployments/:path*`,
      },
      {
        source: "/sandboxes/:path*",
        destination: `${backendUrl}/sandboxes/:path*`,
      },
      {
        source: "/remediate/:path*",
        destination: `${backendUrl}/remediate/:path*`,
      },
      {
        source: "/memory/:path*",
        destination: `${backendUrl}/memory/:path*`,
      },
      {
        source: "/github/:path*",
        destination: `${backendUrl}/github/:path*`,
      },
      {
        source: "/auth/:path*",
        destination: `${backendUrl}/auth/:path*`,
      },
      {
        source: "/readyz",
        destination: `${backendUrl}/readyz`,
      },
      {
        source: "/healthz",
        destination: `${backendUrl}/healthz`,
      },
      {
        source: "/observability/:path*",
        destination: `${backendUrl}/observability/:path*`,
      },
    ];
  },
};

export default nextConfig;
