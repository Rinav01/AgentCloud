import type { NextConfig } from "next";

const backendUrl = process.env.BACKEND_INTERNAL_URL || "http://127.0.0.1:8000";

const nextConfig: NextConfig = {
  /* config options here */
  allowedDevOrigins: ["100.90.114.98", "100.90.114.98:3000"],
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
