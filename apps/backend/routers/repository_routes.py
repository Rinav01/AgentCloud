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
    from apps.backend.schemas.repository import RepositoryResponse, RepositoryUpdate
except ModuleNotFoundError as err:
    if err.name and (err.name.startswith("apps") or err.name in ("core", "db", "models", "schemas")):
        from core.dependencies import get_current_user
        from db.session import get_db
        from models.project import Project
        from models.repository import Repository
        from models.user import User
        from schemas.repository import RepositoryResponse, RepositoryUpdate
    else:
        raise

router = APIRouter(prefix="/api/repositories", tags=["Repositories"])


@router.get(
    "",
    summary="List all accessible repositories",
)
async def list_repositories(
    current_user: Annotated[User, Depends(get_current_user)],
    db: Annotated[AsyncSession, Depends(get_db)],
) -> list[dict]:
    """Retrieve all repositories belonging to projects owned by the authenticated user."""
    stmt = select(Repository)
    if not current_user.is_superuser:
        stmt = stmt.join(Project, Repository.project_id == Project.id).where(
            Project.user_id == current_user.id
        )
    result = await db.execute(stmt)
    repos = result.scalars().all()
    return [
        {
            "id": repo.github_repo_id or 1,
            "name": repo.name,
            "full_name": repo.full_name or repo.name,
            "clone_url": repo.clone_url,
            "html_url": repo.html_url or repo.clone_url,
            "private": repo.is_private,
            "default_branch": repo.default_branch or "main",
            "description": f"Repository {repo.full_name or repo.name}",
        }
        for repo in repos
    ]


@router.get(
    "/{repository_id}",
    response_model=RepositoryResponse,
    summary="Get repository details",
)
async def get_repository(
    repository_id: UUID,
    current_user: Annotated[User, Depends(get_current_user)],
    db: Annotated[AsyncSession, Depends(get_db)],
) -> Repository:
    """Retrieve repository metadata ensuring it belongs to an owned project."""
    result = await db.execute(
        select(Repository)
        .join(Project, Repository.project_id == Project.id)
        .where(
            Repository.id == repository_id,
            Project.user_id == current_user.id,
        )
    )
    repository = result.scalar_one_or_none()
    if repository is None:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail="Repository not found",
        )
    return repository


@router.patch(
    "/{repository_id}",
    response_model=RepositoryResponse,
    summary="Update repository metadata",
)
async def update_repository(
    repository_id: UUID,
    repo_update: RepositoryUpdate,
    current_user: Annotated[User, Depends(get_current_user)],
    db: Annotated[AsyncSession, Depends(get_db)],
) -> Repository:
    """Update repository configuration/metadata for an owned repository."""
    result = await db.execute(
        select(Repository)
        .join(Project, Repository.project_id == Project.id)
        .where(
            Repository.id == repository_id,
            Project.user_id == current_user.id,
        )
    )
    repository = result.scalar_one_or_none()
    if repository is None:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail="Repository not found",
        )

    if repo_update.name is not None:
        repository.name = repo_update.name
    if repo_update.default_branch is not None:
        repository.default_branch = repo_update.default_branch
    if repo_update.repository_type is not None:
        repository.repository_type = repo_update.repository_type
    if repo_update.application_type is not None:
        repository.application_type = repo_update.application_type
    if repo_update.detected_languages is not None:
        repository.detected_languages = repo_update.detected_languages
    if repo_update.last_scanned_at is not None:
        repository.last_scanned_at = repo_update.last_scanned_at

    db.add(repository)
    await db.commit()
    await db.refresh(repository)
    return repository


@router.delete(
    "/{repository_id}",
    status_code=status.HTTP_204_NO_CONTENT,
    summary="Delete a repository",
)
async def delete_repository(
    repository_id: UUID,
    current_user: Annotated[User, Depends(get_current_user)],
    db: Annotated[AsyncSession, Depends(get_db)],
) -> Response:
    """Delete a repository from an owned project."""
    result = await db.execute(
        select(Repository)
        .join(Project, Repository.project_id == Project.id)
        .where(
            Repository.id == repository_id,
            Project.user_id == current_user.id,
        )
    )
    repository = result.scalar_one_or_none()
    if repository is None:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail="Repository not found",
        )

    await db.delete(repository)
    await db.commit()
    return Response(status_code=status.HTTP_204_NO_CONTENT)
