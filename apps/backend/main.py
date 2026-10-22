from fastapi import BackgroundTasks, FastAPI, HTTPException
from fastapi.responses import RedirectResponse
from pydantic import BaseModel
import secrets
import sys
from pathlib import Path

# Add services to sys.path to import workspace, analyzer, and sandbox modules.
repo_scanner_path = Path(__file__).resolve().parents[2] / "services" / "repo-scanner"
if str(repo_scanner_path) not in sys.path:
    sys.path.insert(0, str(repo_scanner_path))

docker_tester_src = Path(__file__).resolve().parents[2] / "services" / "docker-tester" / "src"
if str(docker_tester_src) not in sys.path:
    sys.path.insert(0, str(docker_tester_src))

from workspace.manager import WorkspaceManager
from analyzer.repository_analyzer import RepositoryAnalyzer
from github_clone import clone_private_repo

from config import settings
from sandbox_cloner import SandboxedRepositoryAnalyzer
from github_auth import (
    get_installation_token,
    get_installation_repositories
)
from deployment import DeploymentOrchestrator, DeploymentStore
from deployment_services import AgentCloudDeploymentServices
from sandbox_routes import router as sandbox_router
from remediation_routes import router as remediation_router


app = FastAPI(title="AgentCloud Backend")
app.include_router(sandbox_router)
app.include_router(remediation_router)

github_sessions = {}
deployment_store = DeploymentStore()

@app.get("/")
def root():

    return {
        "service": "AgentCloud Backend",
        "status": "running"
    }


@app.get("/github/setup")
async def github_setup(installation_id: int,setup_action: str | None = None):

    try:

        # Verify that this installation actually
        # belongs to our GitHub App by attempting
        # to generate an installation token.

        await get_installation_token(
            installation_id
        )

        # Generate a temporary AgentCloud session ID.

        session_id = secrets.token_urlsafe(32)

        github_sessions[session_id] = {
            "installation_id": installation_id
        }

        # Redirect user back to Streamlit.

        redirect_url = (
            f"{settings.FRONTEND_URL}"
            f"?github_connected=true"
            f"&session_id={session_id}"
        )

        return RedirectResponse(
            url=redirect_url,
            status_code=302
        )

    except Exception as e:

        print(
            f"GitHub setup error: {e}"
        )

        error_url = (
            f"{settings.FRONTEND_URL}"
            f"?github_connected=false"
        )

        return RedirectResponse(
            url=error_url,
            status_code=302
        )


@app.get("/github/repositories")
async def github_repositories(
    session_id: str
):

    session = github_sessions.get(
        session_id
    )

    if not session:

        raise HTTPException(
            status_code=401,
            detail="Invalid or expired GitHub session"
        )

    installation_id = session[
        "installation_id"
    ]

    try:

        repositories = (
            await get_installation_repositories(
                installation_id
            )
        )

        formatted_repositories = []

        for repo in repositories:

            formatted_repositories.append({
                "id": repo["id"],
                "name": repo["name"],
                "full_name": repo["full_name"],
                "private": repo["private"],
                "html_url": repo["html_url"],
                "clone_url": repo["clone_url"],
                "default_branch": repo.get("default_branch"),
                "size": repo.get("size", 0)
            })

        return {
            "repositories":
                formatted_repositories
        }

    except Exception as e:

        print(f"Repository discovery error: {e}")
        import traceback
        traceback.print_exc()

        raise HTTPException(
            status_code=500,
            detail=f"Unable to retrieve GitHub repositories: {str(e)}"
        )


@app.get("/github/token")
async def github_token(
    session_id: str
):

    session = github_sessions.get(
        session_id
    )

    if not session:

        raise HTTPException(
            status_code=401,
            detail="Invalid GitHub session"
        )

    installation_id = session[
        "installation_id"
    ]

    try:

        token_data = (
            await get_installation_token(
                installation_id
            )
        )

        return {
            "expires_at":
                token_data["expires_at"],
            "token_generated": True
        }

    except Exception as e:

        print(
            f"Token generation error: {e}"
        )

        raise HTTPException(
            status_code=500,
            detail="Unable to generate GitHub token"
        )


class AnalyzeRequest(BaseModel):
    session_id: str
    repository_id: int


class DeploymentRequest(BaseModel):
    session_id: str
    repository_id: int


async def run_deployment(deployment_id: str, access_token: str) -> None:
    """Background entrypoint, kept small so Celery can replace it later."""
    services = AgentCloudDeploymentServices(access_token, settings.DOCKER_TESTER_URL)
    await DeploymentOrchestrator(deployment_store, services).run(deployment_id)


@app.post("/deployments", status_code=202)
async def create_deployment(request: DeploymentRequest, background_tasks: BackgroundTasks):
    session = github_sessions.get(request.session_id)
    if not session:
        raise HTTPException(status_code=401, detail="Invalid GitHub session")

    try:
        repositories = await get_installation_repositories(session["installation_id"])
        repository = next((repo for repo in repositories if repo["id"] == request.repository_id), None)
        if not repository:
            raise HTTPException(status_code=404, detail="Repository not found in this installation")
        token_data = await get_installation_token(session["installation_id"])
        deployment = deployment_store.create(repository)
        background_tasks.add_task(run_deployment, deployment.id, token_data["token"])
        return deployment.to_dict()
    except HTTPException:
        raise
    except Exception as exc:
        print(f"Deployment request error: {exc}")
        raise HTTPException(status_code=500, detail="Unable to start deployment") from exc


@app.get("/deployments/{deployment_id}")
async def get_deployment(deployment_id: str):
    deployment = deployment_store.get(deployment_id)
    if not deployment:
        raise HTTPException(status_code=404, detail="Deployment not found")
    return deployment.to_dict()


@app.post("/github/analyze")
async def analyze_repository(request: AnalyzeRequest):
    session = github_sessions.get(request.session_id)
    if not session:
        raise HTTPException(status_code=401, detail="Invalid GitHub session")

    installation_id = session["installation_id"]

    try:
        # Get repos to find the clone url
        repositories = await get_installation_repositories(installation_id)
        repo_to_analyze = next((r for r in repositories if r["id"] == request.repository_id), None)

        if not repo_to_analyze:
            raise HTTPException(status_code=404, detail="Repository not found in this installation")

        clone_url = repo_to_analyze["clone_url"]

        # Get token to clone
        token_data = await get_installation_token(installation_id)
        access_token = token_data["token"]

        try:
            # Use SandboxedRepositoryAnalyzer instead of host-side cloning
            analyzer = SandboxedRepositoryAnalyzer(clone_url, access_token)
            analysis_result = analyzer.analyze()

            return analysis_result

        except Exception as e:
            print(f"Analysis error: {e}")
            raise HTTPException(status_code=500, detail="Failed to analyze repository")

    except HTTPException:
        raise
    except Exception as e:
        print(f"Analysis error: {e}")
        raise HTTPException(status_code=500, detail="Failed to analyze repository")
