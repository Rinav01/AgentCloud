import re
from typing import Annotated
from uuid import UUID

from fastapi import APIRouter, Depends, HTTPException, Response, status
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
) -> list[Project]:
    """Retrieve all projects belonging to the authenticated user."""
    result = await db.execute(
        select(Project)
        .where(Project.user_id == current_user.id)
        .order_by(Project.created_at.desc())
    )
    return list(result.scalars().all())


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
    """Retrieve a project by ID ensuring ownership."""
    stmt = select(Project).where(Project.id == project_id)
    if not current_user.is_superuser:
        stmt = stmt.where(Project.user_id == current_user.id)
    result = await db.execute(stmt)
    project = result.scalar_one_or_none()
    if project is None:
        try:
            from deployment_routes import deployment_store
            durable = deployment_store.get(str(project_id))
            if durable and (
                current_user.is_superuser
                or durable.owner_key == f"user:{current_user.id}"
            ):
                from datetime import datetime, timezone
                repo_name = durable.repository.get("name") or durable.repository.get("full_name") or "app"
                now = datetime.now(timezone.utc)
                return ProjectResponse(
                    id=UUID(str(durable.id)),
                    user_id=current_user.id,
                    name=repo_name,
                    slug=f"{repo_name.lower().replace('/', '-')}-{str(durable.id)[:6]}",
                    description=durable.repository.get("description") or f"Deployment project for {repo_name}",
                    status="ACTIVE",
                    created_at=getattr(durable, "created_at", None) or now,
                    updated_at=getattr(durable, "updated_at", None) or now,
                )
        except Exception:
            pass
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail="Project not found",
        )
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
    """Update project metadata or status for an owned project."""
    result = await db.execute(
        select(Project).where(
            Project.id == project_id,
            Project.user_id == current_user.id,
        )
    )
    project = result.scalar_one_or_none()
    if project is None:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail="Project not found",
        )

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
    """Delete an owned project and cascade delete associated repositories."""
    result = await db.execute(
        select(Project).where(
            Project.id == project_id,
            Project.user_id == current_user.id,
        )
    )
    project = result.scalar_one_or_none()
    if project is None:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail="Project not found",
        )

    await db.delete(project)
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
