/**
 * Strictly validate post-auth redirect targets so only safe same-origin
 * relative paths are allowed (blocks `javascript:`, `data:`, `https://evil`,
 * protocol-relative `//evil`, backslashes, and control characters).
 */
export function sanitizeNextPath(raw: string | null | undefined, fallback = "/projects"): string {
  if (!raw || typeof raw !== "string") {
    return fallback;
  }
  const candidate = raw.trim();
  if (!candidate) {
    return fallback;
  }
  // Reject control characters (CR/LF/NUL/tabs) and backslashes (browsers normalize `\` to `/`)
  if (/[\x00-\x1f\x7f\\]/.test(candidate)) {
    return fallback;
  }
  // Must be a single leading slash relative path (not protocol-relative `//`)
  if (!/^\/(?!\/)/.test(candidate)) {
    return fallback;
  }
  try {
    const baseOrigin = "https://agentcloud.invalid";
    const parsed = new URL(candidate, baseOrigin);
    if (parsed.origin !== baseOrigin) {
      return fallback;
    }
    if (!parsed.pathname.startsWith("/") || parsed.pathname.startsWith("//")) {
      return fallback;
    }
    return `${parsed.pathname}${parsed.search}${parsed.hash}`;
  } catch {
    return fallback;
  }
}
