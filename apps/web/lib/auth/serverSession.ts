import { cookies } from "next/headers";

export interface ServerSessionUser {
  id: string;
  email: string;
  username: string;
  is_active: boolean;
  role: string;
}

export async function getServerSessionUser(): Promise<ServerSessionUser | null> {
  const cookieStore = await cookies();
  const token =
    cookieStore.get("__Host-agentcloud_session_token")?.value ||
    cookieStore.get("agentcloud_session_token")?.value;

  if (!token || !token.trim()) {
    return null;
  }

  const cookieHeader = cookieStore
    .getAll()
    .map((c) => `${c.name}=${c.value}`)
    .join("; ");

  const backendBase = (process.env.BACKEND_INTERNAL_URL || "http://127.0.0.1:8000").replace(/\/$/, "");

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
      return null;
    }

    const data = (await res.json()) as ServerSessionUser;
    if (!data || data.is_active === false) {
      return null;
    }
    return data;
  } catch {
    return null;
  }
}
