import asyncio
import re
from types import SimpleNamespace
from typing import Annotated
from uuid import UUID

from fastapi import APIRouter, Depends, HTTPException, Query, Response, status
from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

try:
    from apps.backend.core.dependencies import get_current_user
    from apps.backend.db.session import get_db
    from apps.backend.models.project import Project
    from apps.backend.models.repository import Repository
    from apps.backend.models.user import User
    from apps.backend.schemas.project import ProjectCreate, ProjectResponse, ProjectUpdate
    from apps.backend.schemas.repository import RepositoryCreate, RepositoryResponse
except ModuleNotFoundError as err:
    if err.name and (err.name.startswith("apps") or err.name in ("core", "db", "models", "schemas")):
        from core.dependencies import get_current_user
        from db.session import get_db
        from models.project import Project
        from models.repository import Repository
        from models.user import User
        from schemas.project import ProjectCreate, ProjectResponse, ProjectUpdate
        from schemas.repository import RepositoryCreate, RepositoryResponse
    else:
        raise

router = APIRouter(prefix="/api/projects", tags=["Projects"])


def _generate_slug(text: str) -> str:
    text = text.lower().strip()
    text = re.sub(r"[^\w\s-]", "", text)
    text = re.sub(r"[\s_-]+", "-", text)
    return text.strip("-") or "project"


@router.post(
    "",
    response_model=ProjectResponse,
    status_code=status.HTTP_201_CREATED,
    summary="Create a new project",
)
async def create_project(
    project_in: ProjectCreate,
    current_user: Annotated[User, Depends(get_current_user)],
    db: Annotated[AsyncSession, Depends(get_db)],
) -> Project:
    """Create a new project owned by the authenticated user."""
    slug = project_in.slug.strip() if project_in.slug else _generate_slug(project_in.name)

    existing_slug = await db.execute(
        select(Project).where(
            Project.user_id == current_user.id,
            Project.slug == slug,
        )
    )
    if existing_slug.scalar_one_or_none() is not None:
        raise HTTPException(
            status_code=status.HTTP_409_CONFLICT,
            detail=f"Project with slug '{slug}' already exists for this user",
        )

    project = Project(
        user_id=current_user.id,
        name=project_in.name,
        slug=slug,
        description=project_in.description,
        status="ACTIVE",
    )
    db.add(project)
    await db.commit()
    await db.refresh(project)
    return project


@router.get(
    "",
    response_model=list[ProjectResponse],
    summary="List all projects for current user",
)
async def list_projects(
    current_user: Annotated[User, Depends(get_current_user)],
    db: Annotated[AsyncSession, Depends(get_db)],
    everyone: Annotated[bool, Query(description="Administrators only: every person's projects")] = False,
) -> list[ProjectResponse]:
    """The projects this person can use. Administrators get the same list, unless they ask for everyone's."""
    if everyone and not current_user.is_superuser:
        raise HTTPException(status_code=status.HTTP_403_FORBIDDEN, detail="Admin access required")
    from access_control import accessible_projects_async
    from db_models import DeploymentRow

    try:
        from services.runtime_reconciler import reconcile_runtime_states_async
    except ImportError:
        from apps.backend.services.runtime_reconciler import reconcile_runtime_states_async

    try:
        await asyncio.wait_for(reconcile_runtime_states_async(), timeout=3.0)
    except Exception:
        pass

    viewer = SimpleNamespace(id=current_user.id, is_superuser=everyone)
    projects = await accessible_projects_async(viewer, db)
    if not projects:
        return []

    proj_ids = [str(p.id) for p in projects]
    dep_res = await db.execute(
        select(DeploymentRow)
        .where(DeploymentRow.project_id.in_(proj_ids))
        .order_by(DeploymentRow.updated_at.desc())
    )
    dep_rows = list(dep_res.scalars().all())
    allowed = await asyncio.to_thread(
        _may_use_projects, current_user.id, projects, dep_rows, everyone
    )
    projects = [p for p in projects if p.id in allowed]
    latest_by_proj: dict[str, DeploymentRow] = {}
    for dep in dep_rows:
        pid = str(dep.project_id)
        if pid not in latest_by_proj:
            latest_by_proj[pid] = dep

    def owner_of(p: Project) -> str | None:
        """Projects of a GitHub installation have no owner, so whoever started the latest deployment counts."""
        dep = latest_by_proj.get(str(p.id))
        owner = p.user_id or (dep.triggered_by_user_id if dep else None)
        return str(owner) if owner else None

    names: dict[str, str] = {}
    if current_user.is_superuser:
        owner_ids = {UUID(o) for p in projects if (o := owner_of(p))}
        users = await db.execute(select(User.id, User.username).where(User.id.in_(owner_ids)))
        names = {str(uid): name for uid, name in users.all()}

    out: list[ProjectResponse] = []
    for p in projects:
        dep = latest_by_proj.get(str(p.id))
        repo_full = (dep.repository or {}).get("full_name") if dep and isinstance(dep.repository, dict) else None
        out.append(
            ProjectResponse(
                id=p.id,
                user_id=p.user_id,
                github_installation_id=getattr(p, "github_installation_id", None),
                github_repo_id=getattr(p, "github_repo_id", None),
                name=p.name,
                slug=dep.slug if dep else p.slug,
                description=p.description,
                status=p.status,
                deployment_id=str(dep.id) if dep else None,
                deployment_state=dep.state if dep else None,
                url=dep.url if dep else None,
                repo_full_name=repo_full,
                owner_name=names.get(owner_of(p) or ""),
                owned_by_me=owner_of(p) == str(current_user.id) if current_user.is_superuser else None,
                created_at=p.created_at,
                updated_at=p.updated_at,
            )
        )
    return out


def _may_use_projects(user_id: UUID, projects: list, deployments: list, superuser: bool) -> set[UUID]:
    """Ids of the projects whose repositories this person may read. Waits for GitHub: run it in a thread."""
    if superuser:
        return {p.id for p in projects}
    import repo_access

    person = SimpleNamespace(owner_key=f"user:{user_id}")
    shared: dict[UUID, tuple[int, list, bool]] = {}
    for p in projects:
        if p.github_installation_id is None:
            continue
        rows = [d for d in deployments if str(d.project_id) == str(p.id)]
        refs = [ref for d in rows for ref in repo_access.app_repositories(d.repository)]
        if not refs and p.github_repo_id is not None:
            refs = [int(p.github_repo_id)]
        deployed_it = p.user_id == user_id or any(str(d.triggered_by_user_id) == str(user_id) for d in rows)
        shared[p.id] = (int(p.github_installation_id), refs, deployed_it)
    repo_access.prepare(person, [(inst, refs) for inst, refs, _ in shared.values()])
    return {
        p.id
        for p in projects
        if p.id not in shared
        or repo_access.may_use_app(person, shared[p.id][0], shared[p.id][1], deployed_it=shared[p.id][2])
    }


async def _get_accessible_project(project_id: UUID, user: User, db: AsyncSession) -> Project:
    """The project, or 404 when it doesn't exist or this person may not use it."""
    from access_control import can_access_project_async
    from db_models import DeploymentRow

    project = (await db.execute(select(Project).where(Project.id == project_id))).scalar_one_or_none()
    if project is not None and await can_access_project_async(user, project, db):
        rows = (
            await db.execute(select(DeploymentRow).where(DeploymentRow.project_id == str(project_id)))
        ).scalars().all()
        if await asyncio.to_thread(_may_use_projects, user.id, [project], list(rows), bool(user.is_superuser)):
            return project
    raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Project not found")


@router.get(
    "/{project_id}",
    response_model=ProjectResponse,
    summary="Get project details",
)
async def get_project(
    project_id: UUID,
    current_user: Annotated[User, Depends(get_current_user)],
    db: Annotated[AsyncSession, Depends(get_db)],
) -> Project:
    """Retrieve a project by ID ensuring access (returns 404 otherwise)."""
    project = await _get_accessible_project(project_id, current_user, db)
    return project


@router.patch(
    "/{project_id}",
    response_model=ProjectResponse,
    summary="Update project details",
)
async def update_project(
    project_id: UUID,
    project_update: ProjectUpdate,
    current_user: Annotated[User, Depends(get_current_user)],
    db: Annotated[AsyncSession, Depends(get_db)],
) -> Project:
    """Update project metadata or status for an accessible project."""
    project = await _get_accessible_project(project_id, current_user, db)

    if project_update.slug is not None and project_update.slug != project.slug:
        existing = await db.execute(
            select(Project).where(
                Project.user_id == current_user.id,
                Project.slug == project_update.slug,
                Project.id != project_id,
            )
        )
        if existing.scalar_one_or_none() is not None:
            raise HTTPException(
                status_code=status.HTTP_409_CONFLICT,
                detail=f"Project with slug '{project_update.slug}' already exists",
            )
        project.slug = project_update.slug

    if project_update.name is not None:
        project.name = project_update.name
    if project_update.description is not None:
        project.description = project_update.description
    if project_update.status is not None:
        project.status = project_update.status

    db.add(project)
    await db.commit()
    await db.refresh(project)
    return project


@router.delete(
    "/{project_id}",
    status_code=status.HTTP_204_NO_CONTENT,
    summary="Delete a project",
)
async def delete_project(
    project_id: UUID,
    current_user: Annotated[User, Depends(get_current_user)],
    db: Annotated[AsyncSession, Depends(get_db)],
) -> Response:
    """Delete an accessible project, tear down its containers/deployments, and remove all records."""
    from sqlalchemy import delete as sa_delete
    from db_models import DeploymentRow
    from dependencies import build_orchestrator
    from deployment_routes import teardown_deployment_by_id
    from models.repository import Repository

    project = await _get_accessible_project(project_id, current_user, db)

    dep_rows = (
        await db.execute(
            select(DeploymentRow.id, DeploymentRow.slug).where(
                DeploymentRow.project_id == str(project_id)
            )
        )
    ).all()

    orchestrator = build_orchestrator()
    for dep_id, dep_slug in dep_rows:
        await teardown_deployment_by_id(str(dep_id), dep_slug, orchestrator, is_durable=True)

    await db.execute(
        sa_delete(DeploymentRow).where(DeploymentRow.project_id == str(project_id))
    )
    await db.execute(
        sa_delete(Repository).where(Repository.project_id == project_id)
    )
    await db.execute(
        sa_delete(Project).where(Project.id == project_id)
    )
    await db.commit()
    return Response(status_code=status.HTTP_204_NO_CONTENT)


# Nested repository routes under /api/projects/{project_id}/repositories

@router.post(
    "/{project_id}/repositories",
    response_model=RepositoryResponse,
    status_code=status.HTTP_201_CREATED,
    summary="Register a repository under a project",
)
async def create_project_repository(
    project_id: UUID,
    repo_in: RepositoryCreate,
    current_user: Annotated[User, Depends(get_current_user)],
    db: Annotated[AsyncSession, Depends(get_db)],
) -> Repository:
    """Register a new repository under an owned project."""
    proj_result = await db.execute(
        select(Project).where(
            Project.id == project_id,
            Project.user_id == current_user.id,
        )
    )
    if proj_result.scalar_one_or_none() is None:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail="Project not found",
        )

    if repo_in.github_connection_id is not None:
        try:
            from apps.backend.models.github_connection import GitHubConnection
        except ImportError:
            from models.github_connection import GitHubConnection
        conn_result = await db.execute(
            select(GitHubConnection).where(
                GitHubConnection.id == repo_in.github_connection_id,
                GitHubConnection.user_id == current_user.id,
            )
        )
        if conn_result.scalar_one_or_none() is None:
            raise HTTPException(
                status_code=status.HTTP_403_FORBIDDEN,
                detail="GitHub connection does not belong to the authenticated user",
            )

    existing_repo = await db.execute(
        select(Repository).where(
            Repository.project_id == project_id,
            Repository.github_repo_id == repo_in.github_repo_id,
        )
    )
    if existing_repo.scalar_one_or_none() is not None:
        raise HTTPException(
            status_code=status.HTTP_409_CONFLICT,
            detail="Repository already registered in this project",
        )

    repository = Repository(
        project_id=project_id,
        github_connection_id=repo_in.github_connection_id,
        github_repo_id=repo_in.github_repo_id,
        name=repo_in.name,
        full_name=repo_in.full_name,
        clone_url=repo_in.clone_url,
        html_url=repo_in.html_url,
        default_branch=repo_in.default_branch,
        is_private=repo_in.is_private,
        repository_type=repo_in.repository_type,
        application_type=repo_in.application_type,
        detected_languages=repo_in.detected_languages or [],
    )
    db.add(repository)
    await db.commit()
    await db.refresh(repository)
    return repository


@router.get(
    "/{project_id}/repositories",
    response_model=list[RepositoryResponse],
    summary="List all repositories for a project",
)
async def list_project_repositories(
    project_id: UUID,
    current_user: Annotated[User, Depends(get_current_user)],
    db: Annotated[AsyncSession, Depends(get_db)],
) -> list[Repository]:
    """List all repositories registered under an owned project."""
    proj_result = await db.execute(
        select(Project).where(
            Project.id == project_id,
            Project.user_id == current_user.id,
        )
    )
    if proj_result.scalar_one_or_none() is None:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail="Project not found",
        )

    result = await db.execute(
        select(Repository)
        .where(Repository.project_id == project_id)
        .order_by(Repository.created_at.desc())
    )
    return list(result.scalars().all())
