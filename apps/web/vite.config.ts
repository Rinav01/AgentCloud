import { defineConfig, loadEnv } from "vite";
import react from "@vitejs/plugin-react";

// The FastAPI backend has no CORS middleware, so in development the browser
// calls /api/* on the Vite server and Vite forwards it to the backend.
// Set BACKEND_URL in apps/web/.env.local if it isn't on localhost:8000.
export default defineConfig(({ mode }) => {
  const env = loadEnv(mode, process.cwd(), "");
  const backend = env.BACKEND_URL || "http://localhost:8000";
  return {
    plugins: [react()],
    // Relative asset paths so the build works from any sub-path or static host.
    base: "./",
    server: {
      port: 5173,
      proxy: {
        "/api": {
          target: backend,
          changeOrigin: true,
          rewrite: (p) => p.replace(/^\/api/, ""),
        },
      },
    },
  };
});
