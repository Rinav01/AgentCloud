"use client";

import { useEffect, useRef, useState } from "react";
import type { ReadonlyURLSearchParams } from "next/navigation";
import { projectsApi } from "@/lib/api/projectsApi";
import { servicesApi } from "@/lib/api/servicesApi";
import type { RepositoryOption } from "@/lib/api/types";
import { DEMO_REPOS, type DemoRepoItem } from "@/lib/services/serviceSimStore";
import { githubConnectionErrorMessage } from "@/lib/github/connectionErrors";
import { isMissingResource } from "@/lib/errors/isMissingResource";
import { toFriendlyError } from "@/lib/errors/friendlyError";

/**
 * The deploy wizard's GitHub connection: whoami, the login-code exchange after
 * the GitHub redirect, the repository list (and why it failed to load),
 * demo repositories, and disconnecting.
 *
 * onClearSelection is called when the chosen repositories no longer apply
 * (none left to choose from, or GitHub disconnected).
 */
export function useGithubConnection({
  searchParams,
  onClearSelection,
}: {
  searchParams: ReadonlyURLSearchParams;
  onClearSelection: (opts: { frontend: boolean }) => void;
}) {
  const [isConnectedGithub, setIsConnectedGithub] = useState(false);
  // Demo mode only pretends to be connected, so it needs its own way out.
  const [isDemo, setIsDemo] = useState(false);
  const [githubLogin, setGithubLogin] = useState<string | null>(null);
  const [installationId, setInstallationId] = useState<number | null>(null);
  const [isExchangingCode, setIsExchangingCode] = useState(false);
  const [connectSuccessNotice, setConnectSuccessNotice] = useState<string | null>(null);
  const [error, setError] = useState("");

  const [repositories, setRepositories] = useState<RepositoryOption[]>([]);
  const [loadingRepos, setLoadingRepos] = useState(true);
  // Shown when the repository list couldn't be loaded, so it isn't mistaken for "no repositories".
  const [repoLoadError, setRepoLoadError] = useState<string | null>(null);
  const exchangedCodeRef = useRef<string | null>(null);

  const applyRepoList = (list: Array<RepositoryOption | DemoRepoItem>) => {
    const formatted: RepositoryOption[] = list.map((item, idx) => ({
      id: item.id || idx + 1,
      full_name: item.full_name,
      private: Boolean(item.private),
      default_branch: item.default_branch || "main",
      description: item.description || "Cloud repository workspace",
    }));
    setRepositories(formatted);
  };

  const loadRepositories = async (isLiveConnected: boolean) => {
    setLoadingRepos(true);
    setRepoLoadError(null);
    try {
      if (isLiveConnected) {
        const liveList = await servicesApi.listGithubRepositories();
        if (liveList && liveList.length > 0) {
          applyRepoList(liveList);
          return;
        }
      }

      // Repositories saved earlier don't mean GitHub is connected now: only
      // whoami.installation_id (or a fresh login) sets the "Connected" badge.
      let dbList: RepositoryOption[] = [];
      try {
        dbList = await projectsApi.listRepositories();
      } catch (err) {
        // 404 just means none saved; anything else is a real failure.
        if (!isMissingResource(err)) throw err;
      }
      if (dbList.length > 0) {
        applyRepoList(dbList);
        return;
      }

      setRepositories([]);
      onClearSelection({ frontend: false });
    } catch (err) {
      setRepositories([]);
      setRepoLoadError(toFriendlyError(err).message);
    } finally {
      setLoadingRepos(false);
    }
  };

  const checkExistingSession = async () => {
    try {
      const whoami = await servicesApi.getGithubWhoami();
      if (whoami && whoami.installation_id) {
        setIsConnectedGithub(true);
        setGithubLogin(whoami.github_login || null);
        setInstallationId(whoami.installation_id);
        await loadRepositories(true);
        return;
      }
    } catch {
      // Not authenticated with live GitHub App
    }
    await loadRepositories(false);
  };

  useEffect(() => {
    const loginCode = searchParams.get("login_code");
    const reason = searchParams.get("reason");

    const initTimer = setTimeout(() => {
      const reasonMessage = githubConnectionErrorMessage(reason);
      if (reasonMessage) setError(reasonMessage);

      if (loginCode) {
        if (exchangedCodeRef.current === loginCode) {
          return;
        }
        exchangedCodeRef.current = loginCode;
        setError("");
        setIsExchangingCode(true);
        servicesApi
          .exchangeLoginCode(loginCode)
          .then((res) => {
            if (res?.session_token || res?.installation_id || res?.github_login) {
              setIsConnectedGithub(true);
              setGithubLogin(res.github_login || null);
              setInstallationId(res.installation_id || null);
              setError("");
              setConnectSuccessNotice(
                "GitHub App connected! Pick a repository below to continue."
              );
              if (typeof window !== "undefined") {
                window.history.replaceState({}, "", window.location.pathname);
              }
              loadRepositories(true);
            }
          })
          .catch(async () => {
            try {
              const whoami = await servicesApi.getGithubWhoami();
              if (whoami && whoami.installation_id) {
                setIsConnectedGithub(true);
                setGithubLogin(whoami.github_login || null);
                setInstallationId(whoami.installation_id);
                setError("");
                setConnectSuccessNotice(
                  "GitHub App connected! Your repositories are ready."
                );
                await loadRepositories(true);
                return;
              }
            } catch {
              // Ignore
            }
            setConnectSuccessNotice(null);
            setError(
              "Failed to verify GitHub authorization session. Please try connecting again."
            );
            loadRepositories(false);
          })
          .finally(() => {
            setIsExchangingCode(false);
          });
        return;
      }

      void checkExistingSession();
    }, 0);

    return () => clearTimeout(initTimer);
  }, [searchParams]);

  const handleUseDemoRepos = () => {
    setIsDemo(true);
    setRepoLoadError(null);
    applyRepoList(DEMO_REPOS);
    setIsConnectedGithub(true);
    setGithubLogin("demo-user");
    // The picker already says these are demo repositories.
    setConnectSuccessNotice(null);
  };

  const handleExitDemo = () => {
    setIsDemo(false);
    setIsConnectedGithub(false);
    setGithubLogin(null);
    setConnectSuccessNotice(null);
    setRepositories([]);
    setLoadingRepos(true);
    onClearSelection({ frontend: true });
    void checkExistingSession();
  };

  const handleConnectGithub = () => {
    window.location.href = servicesApi.getGithubInstallUrl(false);
  };

  const handleTransferGithub = () => {
    window.location.href = servicesApi.getGithubInstallUrl(true);
  };

  const handleDisconnect = async () => {
    try {
      await servicesApi.disconnectGithub();
    } catch (err) {
      // Already unlinked on the server is fine. Any other failure means GitHub is
      // still connected, so say so instead of showing "disconnected".
      if (!isMissingResource(err)) {
        setConnectSuccessNotice(null);
        setError(`Couldn't disconnect GitHub. ${toFriendlyError(err).message}`);
        return;
      }
    }
    setIsConnectedGithub(false);
    setGithubLogin(null);
    setInstallationId(null);
    setRepositories([]);
    onClearSelection({ frontend: true });
    setConnectSuccessNotice("GitHub disconnected from this account.");
  };

  return {
    isConnectedGithub,
    isDemo,
    githubLogin,
    installationId,
    isExchangingCode,
    connectSuccessNotice,
    dismissConnectNotice: () => setConnectSuccessNotice(null),
    error,
    repositories,
    loadingRepos,
    repoLoadError,
    retryLoadRepositories: () => void loadRepositories(isConnectedGithub),
    handleUseDemoRepos,
    handleExitDemo,
    handleConnectGithub,
    handleTransferGithub,
    handleDisconnect,
  };
}

export type GithubConnection = ReturnType<typeof useGithubConnection>;
