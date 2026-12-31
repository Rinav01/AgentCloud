"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { LogOut, Menu, X } from "lucide-react";
import AgentCloudLogo from "@/components/ui/AgentCloudLogo";
import { CONTAINER } from "@/components/marketing/Section";
import { ButtonLink } from "@/components/ui/Button";
import { useAuth } from "@/context/AuthContext";
import { authApi } from "@/lib/api/authApi";
import { cn } from "@/lib/utils";

const NAV_LINKS = [
  { label: "Product", href: "/features" },
  { label: "Docs", href: "/docs" },
  { label: "Status", href: "/status" },
  { label: "About", href: "/about" },
];

export default function PublicNavbar() {
  const pathname = usePathname();
  const auth = useAuth();
  const [scrolled, setScrolled] = useState(false);
  const [menuOpen, setMenuOpen] = useState(false);
  const [menuPath, setMenuPath] = useState(pathname);

  const displayIdentity = auth.username || auth.email || "Signed in";

  // Close the mobile menu whenever the route changes.
  if (menuPath !== pathname) {
    setMenuPath(pathname);
    setMenuOpen(false);
  }

  useEffect(() => {
    const onScroll = () => setScrolled(window.scrollY > 8);
    onScroll();
    window.addEventListener("scroll", onScroll, { passive: true });
    return () => window.removeEventListener("scroll", onScroll);
  }, []);

  useEffect(() => {
    if (!menuOpen) return;
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && setMenuOpen(false);
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [menuOpen]);

  const isActive = (href: string) => pathname === href || pathname?.startsWith(`${href}/`);

  return (
    <header
      className={cn(
        "sticky top-0 z-40 w-full border-b transition-[background-color,border-color] duration-200",
        scrolled || menuOpen
          ? "border-line-subtle bg-canvas/85 backdrop-blur-md"
          : "border-transparent bg-canvas"
      )}
    >
      <div className={cn(CONTAINER, "flex h-14 items-center justify-between")}>
        <div className="flex items-center gap-8">
          <Link
            href="/"
            className="group flex items-center gap-2.5 rounded-md text-zinc-100"
          >
            <AgentCloudLogo size={26} animation="hover" />
            <span className="font-heading text-[15px] font-semibold">AgentCloud</span>
          </Link>

          <nav aria-label="Primary" className="hidden items-center gap-1 md:flex">
            {NAV_LINKS.map((link) => (
              <Link
                key={link.href}
                href={link.href}
                aria-current={isActive(link.href) ? "page" : undefined}
                className={cn(
                  "rounded-md px-3 py-1.5 text-sm transition-colors duration-150",
                  isActive(link.href) ? "text-zinc-50" : "text-zinc-400 hover:text-zinc-100"
                )}
              >
                {link.label}
              </Link>
            ))}
          </nav>
        </div>

        <div className="flex items-center gap-2">
          {auth.authenticated ? (
            <>
              <Link
                href="/profile"
                data-testid="public-nav-user"
                title={`Signed in as ${displayIdentity}`}
                className="hidden max-w-[160px] truncate rounded-md px-2.5 py-1.5 text-sm text-zinc-400 transition-colors duration-150 hover:text-zinc-100 sm:inline-block"
              >
                {displayIdentity}
              </Link>
              <button
                type="button"
                data-testid="public-nav-signout"
                onClick={() => authApi.logout({ notifyBackend: true })}
                aria-label="Sign out"
                title="Sign out"
                className="inline-flex h-8 w-8 cursor-pointer items-center justify-center rounded-md text-zinc-500 transition-colors duration-150 hover:bg-elevated hover:text-zinc-100"
              >
                <LogOut className="h-4 w-4" />
              </button>
              <ButtonLink
                href="/projects"
                data-testid="public-nav-workspace"
                variant="contrast"
                size="sm"
              >
                Open workspace
              </ButtonLink>
            </>
          ) : (
            <>
              <Link
                href="/login"
                className="hidden rounded-md px-3 py-1.5 text-sm text-zinc-400 transition-colors duration-150 hover:text-zinc-100 sm:inline-block"
              >
                Sign in
              </Link>
              <ButtonLink href="/signup" variant="pixel" size="sm">
                Get started
              </ButtonLink>
            </>
          )}

          <button
            type="button"
            onClick={() => setMenuOpen((v) => !v)}
            aria-expanded={menuOpen}
            aria-controls="public-mobile-menu"
            aria-label={menuOpen ? "Close menu" : "Open menu"}
            className="ml-1 inline-flex h-8 w-8 cursor-pointer items-center justify-center rounded-md text-zinc-400 transition-colors duration-150 hover:bg-elevated hover:text-zinc-100 md:hidden"
          >
            {menuOpen ? <X className="h-4 w-4" /> : <Menu className="h-4 w-4" />}
          </button>
        </div>
      </div>

      {menuOpen && (
        <nav
          id="public-mobile-menu"
          aria-label="Mobile primary"
          className="border-t border-line-subtle px-4 pb-5 pt-2 sm:px-6 md:hidden"
        >
          <ul className="flex flex-col">
            {NAV_LINKS.map((link) => (
              <li key={link.href}>
                <Link
                  href={link.href}
                  aria-current={isActive(link.href) ? "page" : undefined}
                  className={cn(
                    "block border-b border-line-subtle py-3 text-base",
                    isActive(link.href) ? "text-zinc-50" : "text-zinc-400"
                  )}
                >
                  {link.label}
                </Link>
              </li>
            ))}
            {!auth.authenticated && (
              <li>
                <Link href="/login" className="block py-3 text-base text-zinc-400">
                  Sign in
                </Link>
              </li>
            )}
          </ul>
        </nav>
      )}
    </header>
  );
}
