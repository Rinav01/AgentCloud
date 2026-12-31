import uuid
from datetime import datetime
from typing import Any
from pydantic import BaseModel, ConfigDict, Field


class RepositoryCreate(BaseModel):
    github_connection_id: uuid.UUID = Field(..., description="GitHub Connection UUID")
    github_repo_id: int = Field(..., description="GitHub numeric repository ID")
    name: str = Field(..., min_length=1, max_length=150, description="Repository name")
    full_name: str = Field(..., min_length=1, max_length=255, description="Repository full name (org/repo)")
    clone_url: str = Field(..., max_length=512, description="Git clone URL")
    html_url: str | None = Field(None, max_length=512, description="GitHub web URL")
    default_branch: str = Field("main", max_length=100, description="Default git branch")
    is_private: bool = Field(False, description="Whether repository is private")
    repository_type: str | None = Field(None, max_length=50, description="Repository type")
    application_type: str | None = Field(None, max_length=50, description="Application framework / type")
    detected_languages: list[Any] | None = Field(default_factory=list, description="Detected programming languages")


class RepositoryUpdate(BaseModel):
    name: str | None = Field(None, max_length=150, description="Updated repository name")
    default_branch: str | None = Field(None, max_length=100, description="Updated default branch")
    repository_type: str | None = Field(None, max_length=50, description="Updated repository type")
    application_type: str | None = Field(None, max_length=50, description="Updated application type")
    detected_languages: list[Any] | None = Field(None, description="Updated detected languages")
    last_scanned_at: datetime | None = Field(None, description="Timestamp of latest repository scan")


class RepositoryResponse(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    id: uuid.UUID
    project_id: uuid.UUID
    github_connection_id: uuid.UUID
    github_repo_id: int
    name: str
    full_name: str
    clone_url: str
    html_url: str | None = None
    default_branch: str
    is_private: bool
    repository_type: str | None = None
    application_type: str | None = None
    detected_languages: list[Any] | None = None
    last_scanned_at: datetime | None = None
    created_at: datetime
    updated_at: datetime


RepositoryCreateRequest = RepositoryCreate
RepositoryUpdateRequest = RepositoryUpdate

__all__ = [
    "RepositoryCreate",
    "RepositoryCreateRequest",
    "RepositoryUpdate",
    "RepositoryUpdateRequest",
    "RepositoryResponse",
]
