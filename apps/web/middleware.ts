import { NextResponse } from "next/server";
import type { NextRequest } from "next/server";

const PROTECTED_PREFIXES = ["/projects", "/admin", "/profile", "/metrics"];
const AUTH_PAGES = ["/login", "/signup", "/forgot-password", "/reset-password"];

interface ParsedSession {
  valid: boolean;
  isJwt: boolean;
  role: string | null;
}

function parseSessionToken(token?: string): ParsedSession {
  if (!token || token.trim().length < 16 || token.startsWith("demo-session-token-")) {
    return { valid: false, isJwt: false, role: null };
  }
  const parts = token.split(".");
  if (parts.length !== 3) {
    // Opaque session token issued by GitHub OAuth session store (token_urlsafe(32) >= 32 chars)
    return { valid: /^[A-Za-z0-9_-]{24,}$/.test(token), isJwt: false, role: null };
  }
  try {
    const base64 = parts[1].replace(/-/g, "+").replace(/_/g, "/");
    const padded = base64.padEnd(base64.length + ((4 - (base64.length % 4)) % 4), "=");
    const payload = JSON.parse(atob(padded)) as {
      exp?: unknown;
      role?: unknown;
      purpose?: unknown;
    };
    if (payload.purpose) {
      return { valid: false, isJwt: true, role: null };
    }
    if (typeof payload.exp === "number" && payload.exp * 1000 <= Date.now()) {
      return { valid: false, isJwt: true, role: null };
    }
    return {
      valid: true,
      isJwt: true,
      role: typeof payload.role === "string" ? payload.role : null,
    };
  } catch {
    return { valid: false, isJwt: true, role: null };
  }
}

export function middleware(request: NextRequest) {
  const { pathname } = request.nextUrl;
  const token = request.cookies.get("agentcloud_session_token")?.value;
  const session = parseSessionToken(token);

  const isProtected = PROTECTED_PREFIXES.some(
    (prefix) => pathname === prefix || pathname.startsWith(`${prefix}/`)
  );
  const isAdminRoute = pathname === "/admin" || pathname.startsWith("/admin/");
  const isAuthPage = AUTH_PAGES.some(
    (page) => pathname === page || pathname.startsWith(`${page}/`)
  );

  // If user is not authenticated or JWT expired, redirect to login and clear stale cookie
  if (isProtected && !session.valid) {
    const loginUrl = new URL("/login", request.url);
    loginUrl.searchParams.set("next", pathname);
    const response = NextResponse.redirect(loginUrl);
    if (token) {
      response.cookies.delete("agentcloud_session_token");
    }
    return response;
  }

  // Enforce admin role claim on /admin and /metrics routes
  const isMetricsRoute = pathname === "/metrics" || pathname.startsWith("/metrics/");
  if ((isAdminRoute || isMetricsRoute) && (!session.isJwt || session.role !== "admin")) {
    return NextResponse.redirect(new URL("/projects", request.url));
  }

  // If user is already authenticated and visits login/signup, redirect to projects
  if (isAuthPage && session.valid) {
    return NextResponse.redirect(new URL("/projects", request.url));
  }

  const response = NextResponse.next();
  if (isAuthPage && token && !session.valid) {
    response.cookies.delete("agentcloud_session_token");
  }
  return response;
}

export const config = {
  matcher: [
    "/projects",
    "/projects/:path*",
    "/admin",
    "/admin/:path*",
    "/metrics",
    "/metrics/:path*",
    "/profile",
    "/profile/:path*",
    "/login",
    "/signup",
    "/forgot-password",
    "/reset-password",
  ],
};
