import { NextRequest, NextResponse } from "next/server";

function handleRedirect(
  request: NextRequest,
  context: { params: Promise<{ slug: string; path?: string[] }> },
) {
  return context.params.then(({ slug, path }) => {
    const domain = process.env.NEXT_PUBLIC_APPS_DOMAIN || "kiitroboticsociety.in";
    const scheme = domain === "localhost" ? "http" : "https";
    const host = domain === "localhost" ? `${slug}.apps.localhost:8081` : `${slug}.${domain}`;
    const subpath = path && path.length > 0 ? `/${path.join("/")}` : "/";
    const search = request.nextUrl.search || "";
    const target = `${scheme}://${host}${subpath}${search}`;
    return NextResponse.redirect(target, { status: 301 });
  });
}

export const GET = handleRedirect;
export const HEAD = handleRedirect;
