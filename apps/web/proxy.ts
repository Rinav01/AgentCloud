import { NextResponse } from "next/server";
import type { NextRequest } from "next/server";

const PROTECTED_PREFIXES = ["/projects", "/admin", "/profile", "/metrics"];
const AUTH_PAGES = ["/login", "/signup", "/forgot-password", "/reset-password"];
const SESSION_COOKIE_NAMES = ["__Host-agentcloud_session_token", "agentcloud_session_token"];

interface VerifiedSession {
  valid: boolean;
  role: string | null;
}

function hasSessionCookie(request: NextRequest): boolean {
  return SESSION_COOKIE_NAMES.some((name) => Boolean(request.cookies.get(name)?.value?.trim()));
}

// Background prefetch/RSC requests must never redirect or touch cookies: during session rotation
// (GitHub connect, login) they can carry the just-closed token and would bounce the user.
function isBackgroundRequest(request: NextRequest): boolean {
  const h = request.headers;
  return (
    Boolean(h.get("next-router-prefetch")) ||
    (h.get("purpose") || "").toLowerCase() === "prefetch" ||
    (h.get("sec-purpose") || "").toLowerCase().includes("prefetch")
  );
}

async function verifySessionWithBackend(request: NextRequest): Promise<VerifiedSession> {
  if (!hasSessionCookie(request)) {
    return { valid: false, role: null };
  }

  const backendBase = (process.env.BACKEND_INTERNAL_URL || "http://127.0.0.1:8000").replace(/\/$/, "");
  const cookieHeader = request.headers.get("cookie") || "";

  try {
    const res = await fetch(`${backendBase}/api/auth/me`, {
      method: "GET",
      headers: {
        Cookie: cookieHeader,
        Accept: "application/json",
      },
      cache: "no-store",
      signal: AbortSignal.timeout(4000),
    });

    if (!res.ok) {
      return { valid: false, role: null };
    }

    const user = (await res.json()) as { is_active?: boolean; role?: string };
    if (user.is_active === false) {
      return { valid: false, role: null };
    }

    return {
      valid: true,
      role: typeof user.role === "string" ? user.role.toLowerCase() : "user",
    };
  } catch {
    return { valid: false, role: null };
  }
}

export async function proxy(request: NextRequest) {
  const { pathname } = request.nextUrl;
  if (isBackgroundRequest(request)) {
    return NextResponse.next();
  }
  const session = await verifySessionWithBackend(request);

  const isProtected = PROTECTED_PREFIXES.some(
    (prefix) => pathname === prefix || pathname.startsWith(`${prefix}/`)
  );
  const isAdminRoute = pathname === "/admin" || pathname.startsWith("/admin/");
  const isMetricsRoute = pathname === "/metrics" || pathname.startsWith("/metrics/");
  const isAuthPage = AUTH_PAGES.some(
    (page) => pathname === page || pathname.startsWith(`${page}/`)
  );

  if (isProtected && !session.valid) {
    const loginUrl = new URL("/login", request.url);
    loginUrl.searchParams.set("next", pathname);
    // Never delete cookies here: a 401 can come from a session that was just rotated, and
    // deleting would wipe the fresh cookie. The login endpoint overwrites a stale cookie anyway.
    return NextResponse.redirect(loginUrl);
  }

  if ((isAdminRoute || isMetricsRoute) && session.role !== "admin") {
    return NextResponse.redirect(new URL("/projects", request.url));
  }

  if (isAuthPage && session.valid) {
    return NextResponse.redirect(new URL("/projects", request.url));
  }

  return NextResponse.next();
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
