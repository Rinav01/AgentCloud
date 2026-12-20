import { NextRequest, NextResponse } from "next/server";

const SLUG_RE = /^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/;

function handleRedirect(
  request: NextRequest,
  context: { params: Promise<{ slug: string; path?: string[] }> },
) {
  return context.params.then(({ slug, path }) => {
    const cleanSlug = (slug || "").trim().toLowerCase();
    if (!SLUG_RE.test(cleanSlug) || cleanSlug.startsWith("xn--")) {
      return NextResponse.json({ detail: "Invalid application slug" }, { status: 400 });
    }

    const domain = (process.env.NEXT_PUBLIC_APPS_DOMAIN || "").trim().toLowerCase();
    const scheme = (process.env.NEXT_PUBLIC_APPS_SCHEME || "https").trim().toLowerCase();
    if (!domain) {
      return NextResponse.json({ detail: "NEXT_PUBLIC_APPS_DOMAIN is not configured" }, { status: 500 });
    }
    // Dev stacks only (scripts/dev.sh): production never sets NEXT_PUBLIC_APPS_DEV_PORT.
    const devPort = (process.env.NEXT_PUBLIC_APPS_DEV_PORT || "").trim();
    if (devPort && !/^\d{1,5}$/.test(devPort)) {
      return NextResponse.json({ detail: "NEXT_PUBLIC_APPS_DEV_PORT must be a port number" }, { status: 500 });
    }
    const expectedHost = devPort ? `${cleanSlug}.${domain}:${devPort}` : `${cleanSlug}.${domain}`;

    const safeSegments = (path || []).filter((seg) => seg && seg !== ".." && !/[\x00-\x1f\x7f\\]/.test(seg));
    const subpath = safeSegments.length > 0 ? `/${safeSegments.map(encodeURIComponent).join("/")}` : "/";
    const search = request.nextUrl.search || "";

    const target = new URL(`${subpath}${search}`, `${scheme}://${expectedHost}`);
    if (target.host !== expectedHost) {
      return NextResponse.json({ detail: "Invalid redirect target" }, { status: 400 });
    }
    return NextResponse.redirect(target.toString(), { status: 307 });
  });
}

export const GET = handleRedirect;
export const HEAD = handleRedirect;
