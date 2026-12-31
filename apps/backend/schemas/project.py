import uuid
from datetime import datetime
from pydantic import BaseModel, ConfigDict, Field


class ProjectCreate(BaseModel):
    name: str = Field(..., min_length=1, max_length=120, description="Project name")
    slug: str | None = Field(None, max_length=140, description="URL-friendly project slug")
    description: str | None = Field(None, description="Project description")


class ProjectUpdate(BaseModel):
    name: str | None = Field(None, min_length=1, max_length=120, description="Updated project name")
    slug: str | None = Field(None, max_length=140, description="Updated project slug")
    description: str | None = Field(None, description="Updated project description")
    status: str | None = Field(None, max_length=50, description="Project status (e.g. ACTIVE, ARCHIVED)")


class ProjectResponse(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    id: uuid.UUID
    user_id: uuid.UUID | None = None
    github_installation_id: int | None = None
    github_repo_id: int | None = None
    name: str
    slug: str
    description: str | None = None
    status: str
    deployment_id: str | None = None
    deployment_state: str | None = None
    url: str | None = None
    repo_full_name: str | None = None
    # Only filled in for administrators, who can also see other people's projects.
    owner_name: str | None = None
    owned_by_me: bool | None = None
    created_at: datetime
    updated_at: datetime


ProjectCreateRequest = ProjectCreate
ProjectUpdateRequest = ProjectUpdate

__all__ = [
    "ProjectCreate",
    "ProjectCreateRequest",
    "ProjectUpdate",
    "ProjectUpdateRequest",
    "ProjectResponse",
]
