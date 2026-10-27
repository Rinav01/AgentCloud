import os
from dotenv import load_dotenv

load_dotenv()


def _bool(name: str, default: bool = False) -> bool:
    value = os.getenv(name)
    if value is None or value == "":
        return default
    return value.strip().lower() in {"1", "true", "yes", "on"}


def _build_database_url() -> str:
    """Assemble a PostgreSQL URL from individual POSTGRES_* vars.

    This avoids embedding connection string URI strings
    in compose files or other committed files, which triggers secret
    scanning.

    Priority:
      1. DATABASE_URL env var (explicit, e.g. from .env on a developer machine)
      2. POSTGRES_HOST present → build from POSTGRES_{HOST,PORT,USER,PASSWORD,DB}
      3. Fallback to SQLite for local dev without any Postgres config
    """
    explicit = os.getenv("DATABASE_URL")
    if explicit:
        return explicit
    host = os.getenv("POSTGRES_HOST")
    if not host:
        return "sqlite:///./agentcloud-dev.db"
    user = os.getenv("POSTGRES_USER", "agentcloud")
    password = os.getenv("POSTGRES_PASSWORD", "")
    port = os.getenv("POSTGRES_PORT", "5432")
    db = os.getenv("POSTGRES_DB", "agentcloud")
    return f"postgresql+psycopg://{user}:{password}@{host}:{port}/{db}"


class Settings:
    ENVIRONMENT = os.getenv("ENVIRONMENT", "development")  # development | production
    LOG_LEVEL = os.getenv("LOG_LEVEL", "INFO")

    # GitHub App
    GITHUB_APP_ID = os.getenv("GITHUB_APP_ID")
    GITHUB_APP_NAME = os.getenv("GITHUB_APP_NAME")
    GITHUB_PRIVATE_KEY = os.getenv("GITHUB_PRIVATE_KEY")  # PEM contents (preferred in containers)
    GITHUB_PRIVATE_KEY_PATH = os.getenv("GITHUB_PRIVATE_KEY_PATH")
    GITHUB_CLIENT_ID = os.getenv("GITHUB_CLIENT_ID")  # enables OAuth-during-install verification
    GITHUB_CLIENT_SECRET = os.getenv("GITHUB_CLIENT_SECRET")
    GITHUB_API_URL = os.getenv("GITHUB_API_URL", "https://api.github.com")
    GITHUB_WEB_URL = os.getenv("GITHUB_WEB_URL", "https://github.com")
    GITHUB_API_VERSION = os.getenv("GITHUB_API_VERSION", "2022-11-28")
    GITHUB_APP_INSTALL_URL = os.getenv("GITHUB_APP_INSTALL_URL") or (
        f"https://github.com/apps/{os.getenv('GITHUB_APP_NAME')}/installations/new" if os.getenv("GITHUB_APP_NAME") else None
    )

    # URLs
    BACKEND_URL = os.getenv("BACKEND_URL", "http://localhost:8000")  # public URL of this API
    FRONTEND_URL = os.getenv("FRONTEND_URL", "http://localhost:8501")
    COOKIE_SECURE = _bool("COOKIE_SECURE", BACKEND_URL.startswith("https://"))

    # Infrastructure
    # DATABASE_URL is assembled from POSTGRES_* vars at runtime to avoid embedding
    # a database connection string URI in any committed file.
    DATABASE_URL = _build_database_url()
    REDIS_URL = os.getenv("REDIS_URL", "redis://localhost:6379/0")
    DOCKER_TESTER_URL = os.getenv("DOCKER_TESTER_URL")
    DOCKER_TESTER_TOKEN = os.getenv("DOCKER_TESTER_TOKEN", "")
    SANDBOX_IMAGE = os.getenv("SANDBOX_IMAGE", "agentcloud-analyzer-sandbox:latest")
    APPS_DOMAIN = os.getenv("APPS_DOMAIN", "localhost")
    PIPELINE_EXECUTOR = os.getenv("PIPELINE_EXECUTOR", "celery")  # celery | inline

    # Sessions & secrets
    SESSION_TTL_HOURS = int(os.getenv("SESSION_TTL_HOURS", "24"))
    SECRETS_ENCRYPTION_KEY = os.getenv("SECRETS_ENCRYPTION_KEY")  # Fernet key

    # Limits
    MAX_ACTIVE_PIPELINES_PER_USER = int(os.getenv("MAX_ACTIVE_PIPELINES_PER_USER", "2"))
    MAX_APPS_PER_USER = int(os.getenv("MAX_APPS_PER_USER", "5"))
    RATE_LIMIT_DEPLOYMENTS_PER_HOUR = int(os.getenv("RATE_LIMIT_DEPLOYMENTS_PER_HOUR", "20"))
    RATE_LIMIT_REMEDIATIONS_PER_HOUR = int(os.getenv("RATE_LIMIT_REMEDIATIONS_PER_HOUR", "10"))

    # AI Remediation Agent
    GEMINI_API_KEY = os.getenv("GEMINI_API_KEY") or os.getenv("GOOGLE_API_KEY")
    # In production a missing key is an error, never a silent dry-run.
    REQUIRE_GEMINI = _bool("REQUIRE_GEMINI", ENVIRONMENT == "production")
    ENABLE_OPEN_PR = _bool("ENABLE_OPEN_PR", False)

    @property
    def is_production(self) -> bool:
        return self.ENVIRONMENT == "production"

    @property
    def oauth_enabled(self) -> bool:
        return bool(self.GITHUB_CLIENT_ID and self.GITHUB_CLIENT_SECRET)


settings = Settings()
