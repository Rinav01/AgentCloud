import { useEffect, useState } from "react";
import { LuCircleCheck, LuLogOut, LuServer } from "react-icons/lu";
import { SiGithub } from "react-icons/si";
import type { TokenInfo } from "../api/types";
import { navigate } from "../lib/router";
import { useStore } from "../state/store";
import { Panel } from "../ui/Panel";

/** GitHub App handshake: You → GitHub (install) → AgentCloud (session). */
export function Connect() {
  const { api, sessionId, disconnect } = useStore();
  const [token, setToken] = useState<TokenInfo | null>(null);
  const [tokenErr, setTokenErr] = useState<string | null>(null);

  useEffect(() => {
    setToken(null);
    setTokenErr(null);
    if (!sessionId) return;
    api
      .tokenInfo(sessionId)
      .then(setToken)
      .catch((e) => setTokenErr(e instanceof Error ? e.message : String(e)));
  }, [api, sessionId]);

  const connected = !!sessionId;

  return (
    <div className="page-grid">
      <Panel title={connected ? "GitHub is connected" : "Connect your GitHub"} wide hint="AgentCloud only sees the repositories you pick when installing the app.">
        <div className={`handshake ${connected ? "is-connected" : ""}`} aria-hidden>
          <div className="handshake__node">
            <span className="handshake__disc">
              <SiGithub />
            </span>
            <span>GitHub App</span>
          </div>
          <div className="handshake__wire">
            <span />
          </div>
          <div className="handshake__node">
            <span className="handshake__disc handshake__disc--key">{connected ? <LuCircleCheck /> : "JWT"}</span>
            <span>Installation token</span>
          </div>
          <div className="handshake__wire">
            <span />
          </div>
          <div className="handshake__node">
            <span className="handshake__disc">
              <LuServer />
            </span>
            <span>AgentCloud</span>
          </div>
        </div>

        <div className="connect__actions">
          {connected ? (
            <>
              <button className="btn btn--primary" onClick={() => navigate("repositories")}>
                Choose a repository
              </button>
              <button className="btn btn--ghost" onClick={disconnect}>
                <LuLogOut aria-hidden /> Disconnect
              </button>
              {token && <span className="muted">Token valid until {new Date(token.expires_at).toLocaleTimeString()}</span>}
              {tokenErr && <span className="muted">Token check failed: {tokenErr}</span>}
            </>
          ) : (
            <a className="btn btn--primary" href={api.githubInstallUrl()}>
              <SiGithub aria-hidden /> Connect GitHub
            </a>
          )}
        </div>
      </Panel>
    </div>
  );
}
