from docker_tester_client import DockerTesterClient


class SandboxedRepositoryAnalyzer:
    """
    One-off readiness analysis: clone inside a docker-tester workspace sandbox, run the
    analyzer there, and always destroy the workspace. The token travels only to the
    docker-tester's one-shot clone; it never appears in a URL or on this host's disk.
    """

    def __init__(self, client: DockerTesterClient, repo_full_name: str, clone_url: str, access_token: str, ref: str | None = None):
        self.client = client
        self.repo_full_name = repo_full_name
        self.clone_url = clone_url
        self.access_token = access_token
        self.ref = ref

    def analyze(self) -> dict:
        workspace = self.client.create_workspace(self.repo_full_name, self.clone_url, self.ref, self.access_token)
        try:
            return self.client.analyze(workspace["sandbox_id"])
        finally:
            self.client.delete_workspace(workspace["sandbox_id"])
