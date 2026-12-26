import { afterEach, describe, expect, it, vi } from "vitest";
import { renderToString } from "react-dom/server";
import { useDeploymentStream } from "../../lib/hooks/useDeploymentStream";

function Status() {
  const { connectionStatus } = useDeploymentStream("dep-ssr", "TESTING");
  return <span>{connectionStatus}</span>;
}

// Audit T1: the server rendered "disconnected" and the browser "connecting", so React
// threw a hydration error on Pipeline & Logs. The browser half is in useDeploymentStream.test.ts.
describe("useDeploymentStream on the server", () => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it("renders the same first status the browser does", () => {
    vi.stubGlobal("window", undefined); // as during Next.js server rendering
    expect(typeof window).toBe("undefined");
    expect(renderToString(<Status />)).toBe("<span>connecting</span>");
  });
});
