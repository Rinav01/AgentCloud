import os
# pyrefly: ignore [missing-import]
from dotenv import load_dotenv

try:
    from env_validation import ensure_runtime_platform_secrets, validate_runtime_env
except ImportError:
    from apps.backend.env_validation import ensure_runtime_platform_secrets, validate_runtime_env

load_dotenv(override=False)


def _bool(name: str, default: bool = False) -> bool:
    value = os.getenv(name)
    if value is None or value == "":
        return default
    return value.strip().lower() in {"1", "true", "yes", "on"}


def _build_database_url() -> str:
    """Assemble a PostgreSQL URL from individual POSTGRES_* vars.

    This avoids embedding ``postgresql://user:password@host/db`` URI strings
    in compose files or other committed files, which triggers GitHub secret
    scanning's ``postgres_connection_string`` pattern.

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
    ENVIRONMENT = os.getenv("ENVIRONMENT", "development").strip().lower()  # development | production
    LOG_LEVEL = os.getenv("LOG_LEVEL", "INFO")

    # GitHub App
    GITHUB_APP_ID = os.getenv("GITHUB_APP_ID")
    GITHUB_APP_NAME = os.getenv("GITHUB_APP_NAME")
    GITHUB_PRIVATE_KEY = os.getenv("GITHUB_PRIVATE_KEY")  # PEM contents (preferred in containers)
    GITHUB_PRIVATE_KEY_PATH = os.getenv("GITHUB_PRIVATE_KEY_PATH")
    GITHUB_CLIENT_ID = os.getenv("GITHUB_CLIENT_ID")  # enables OAuth-during-install verification
    GITHUB_CLIENT_SECRET = os.getenv("GITHUB_CLIENT_SECRET")
    GITHUB_WEBHOOK_SECRET = os.getenv("GITHUB_WEBHOOK_SECRET", "")
    GITHUB_API_URL = os.getenv("GITHUB_API_URL", "https://api.github.com")
    GITHUB_WEB_URL = os.getenv("GITHUB_WEB_URL", "https://github.com")
    GITHUB_API_VERSION = os.getenv("GITHUB_API_VERSION", "2022-11-28")
    GITHUB_APP_INSTALL_URL = os.getenv("GITHUB_APP_INSTALL_URL") or (
        f"https://github.com/apps/{os.getenv('GITHUB_APP_NAME')}/installations/new" if os.getenv("GITHUB_APP_NAME") else None
    )

    # URLs
    BACKEND_URL = os.getenv("BACKEND_URL", "http://localhost:8000")  # public URL of this API
    FRONTEND_URL = os.getenv("FRONTEND_URL", "http://localhost:3000/projects/new")
    COOKIE_SECURE = _bool("COOKIE_SECURE", BACKEND_URL.startswith("https://"))
    CORS_ALLOWED_ORIGINS = [
        o.strip() for o in os.getenv("CORS_ALLOWED_ORIGINS", "").split(",") if o.strip()
    ]

    # Infrastructure
    # DATABASE_URL is assembled from POSTGRES_* vars at runtime to avoid embedding
    # a postgresql://user:password@host/db URI in any committed file.
    DATABASE_URL = _build_database_url()
    REDIS_URL = os.getenv("REDIS_URL", "redis://localhost:6379/0")
    DOCKER_TESTER_URL = os.getenv("DOCKER_TESTER_URL", "http://docker-tester:9999")
    DOCKER_TESTER_TOKEN = os.getenv("DOCKER_TESTER_TOKEN", "")
    SANDBOX_IMAGE = os.getenv("SANDBOX_IMAGE", "agentcloud-analyzer-sandbox:latest")
    APPS_DOMAIN = os.getenv("APPS_DOMAIN", "localhost")
    APPS_PUBLIC_PORT = os.getenv("APPS_PUBLIC_PORT", "")
    APPS_ROUTER_BIND = os.getenv("APPS_ROUTER_BIND", "127.0.0.1:8081")
    CONTROL_PLANE_HOST = os.getenv("CONTROL_PLANE_HOST", "agentcloud.kiitroboticsociety.in")
    RESERVED_SLUGS = tuple(
        s.strip().lower()
        for s in os.getenv(
            "RESERVED_SLUGS",
            "www,agentcloud,api,admin,mail,smtp,ftp,dashboard,status,docs,app,apps,static,assets,cdn,login,auth,console",
        ).split(",")
        if s.strip()
    )
    APPS_SCHEME = os.getenv(
        "APPS_SCHEME",
        "https"
        if os.getenv("ENVIRONMENT", "").strip().lower() in {"production", "prod"}
        or os.getenv("APPS_DOMAIN", "").endswith(".in")
        or os.getenv("APPS_DOMAIN", "").endswith(".com")
        else "http",
    )

    @classmethod
    def get_app_url(cls, slug: str) -> str:
        domain = cls.APPS_DOMAIN
        port = cls.APPS_PUBLIC_PORT
        scheme = cls.APPS_SCHEME
        port_suffix = f":{port}" if port and port not in ("80", "443") else ""

        if domain == "localhost":
            dev_port = port_suffix or ":8081"
            return f"http://{slug}.apps.localhost{dev_port}"
        return f"{scheme}://{slug}.{domain}{port_suffix}"
    PIPELINE_EXECUTOR = os.getenv("PIPELINE_EXECUTOR", "inline")  # celery | inline
    USE_CELERY = _bool("USE_CELERY", PIPELINE_EXECUTOR == "celery")

    # Sessions & secrets
    SESSION_TTL_HOURS = int(os.getenv("SESSION_TTL_HOURS", "24"))
    _platform_secrets = ensure_runtime_platform_secrets(ENVIRONMENT)
    SESSION_SECRET = _platform_secrets["SESSION_SECRET"]
    SECRETS_ENCRYPTION_KEY = _platform_secrets["SECRETS_ENCRYPTION_KEY"]

    JWT_SECRET_KEY = _platform_secrets["JWT_SECRET_KEY"]
    JWT_ALGORITHM = os.getenv("JWT_ALGORITHM", "HS256")
    ACCESS_TOKEN_EXPIRE_MINUTES = int(os.getenv("ACCESS_TOKEN_EXPIRE_MINUTES", "1440"))

    # Limits (active in production or when RATE_LIMIT_ENABLED=true)
    RATE_LIMIT_ENABLED = _bool("RATE_LIMIT_ENABLED", ENVIRONMENT in {"production", "prod"})
    MAX_ACTIVE_PIPELINES_PER_USER = int(os.getenv("MAX_ACTIVE_PIPELINES_PER_USER", "2"))
    MAX_APPS_PER_USER = int(os.getenv("MAX_APPS_PER_USER", "5"))
    RATE_LIMIT_DEPLOYMENTS_PER_HOUR = int(os.getenv("RATE_LIMIT_DEPLOYMENTS_PER_HOUR", "20"))
    RATE_LIMIT_REMEDIATIONS_PER_HOUR = int(os.getenv("RATE_LIMIT_REMEDIATIONS_PER_HOUR", "10"))
    RATE_LIMIT_AUTH_PER_MINUTE = int(os.getenv("RATE_LIMIT_AUTH_PER_MINUTE", "15"))
    RATE_LIMIT_CONN_TEST_PER_MINUTE = int(os.getenv("RATE_LIMIT_CONN_TEST_PER_MINUTE", "20"))

    # AI Remediation Agent
    GEMINI_API_KEY = os.getenv("GEMINI_API_KEY") or os.getenv("GOOGLE_API_KEY")
    # In production a missing key is an error, never a silent dry-run.
    REQUIRE_GEMINI = _bool("REQUIRE_GEMINI", ENVIRONMENT in {"production", "prod"})
    ENABLE_OPEN_PR = _bool("ENABLE_OPEN_PR", False)

    # Hindsight Persistent Memory (Cloud or self-hosted)
    HINDSIGHT_ENABLED = _bool("HINDSIGHT_ENABLED", True)
    HINDSIGHT_BASE_URL = os.getenv("HINDSIGHT_BASE_URL", "https://api.hindsight.vectorize.io").rstrip("/")
    HINDSIGHT_API_KEY = os.getenv("HINDSIGHT_API_KEY")
    HINDSIGHT_BANK_ID = os.getenv("HINDSIGHT_BANK_ID", "agentcloud-workspace")
    HINDSIGHT_DEMO_BANK_ID = os.getenv("HINDSIGHT_DEMO_BANK_ID", "agentcloud-demo")
    HINDSIGHT_TIMEOUT_SECONDS = float(os.getenv("HINDSIGHT_TIMEOUT_SECONDS", "8.0"))

    # Alerting & Notifications
    ALERT_WEBHOOK_URL = os.getenv("ALERT_WEBHOOK_URL", "")
    ALERT_EMAIL_TO = os.getenv("ALERT_EMAIL_TO", "")
    SMTP_HOST = os.getenv("SMTP_HOST", "")
    SMTP_PORT = int(os.getenv("SMTP_PORT", "587"))
    SMTP_FROM = os.getenv("SMTP_FROM", "alerts@agentcloud.local")
    SMTP_USERNAME = os.getenv("SMTP_USERNAME", "")
    SMTP_PASSWORD = os.getenv("SMTP_PASSWORD", "")
    SMTP_USE_TLS = _bool("SMTP_USE_TLS", True)

    # Observability & Testing
    METRICS_TOKEN = os.getenv("METRICS_TOKEN", "")
    AGENTCLOUD_TEST_MODE = _bool("AGENTCLOUD_TEST_MODE", False)

    @property
    def is_production(self) -> bool:
        return (self.ENVIRONMENT or "").strip().lower() in {"production", "prod"}

    @property
    def rate_limiting_active(self) -> bool:
        return self.is_production or bool(self.RATE_LIMIT_ENABLED)

    @property
    def oauth_enabled(self) -> bool:
        return bool(self.GITHUB_CLIENT_ID and self.GITHUB_CLIENT_SECRET)

    def validate_production_secrets(self) -> None:
        """Validate runtime environment configuration and cryptographic keys at startup."""
        validate_runtime_env(self)


settings = Settings()
