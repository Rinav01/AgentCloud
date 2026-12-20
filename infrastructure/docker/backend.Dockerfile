# AgentCloud backend API. The same image runs the Celery worker with a different command.
# Build context: repo root.  docker build -f infrastructure/docker/backend.Dockerfile .
FROM python:3.11-slim

ENV PYTHONUNBUFFERED=1 \
    PYTHONDONTWRITEBYTECODE=1 \
    PIP_NO_CACHE_DIR=1 \
    PIP_DISABLE_PIP_VERSION_CHECK=1

WORKDIR /app
COPY apps/backend/requirements.txt apps/backend/requirements.txt
RUN pip install -r apps/backend/requirements.txt

# Keep the monorepo layout so the sys.path bootstrapping (parents[2] / "services" / ...) works.
COPY apps/backend apps/backend
COPY services/repo-scanner services/repo-scanner
COPY guardrails guardrails
COPY shared shared
COPY alembic.ini alembic.ini
COPY alembic alembic
ENV PYTHONPATH="/app:/app/apps/backend:/app/services/repo-scanner"

RUN useradd --uid 10001 --user-group --no-create-home --shell /usr/sbin/nologin agentcloud
USER 10001:10001
WORKDIR /app/apps/backend

EXPOSE 8000
HEALTHCHECK --interval=30s --timeout=5s --start-period=20s --retries=3 \
  CMD python -c "import urllib.request; urllib.request.urlopen('http://127.0.0.1:8000/healthz', timeout=3)"

# Migrations run via the dedicated init-migrate service before backend/worker start.
CMD ["sh", "-c", "exec uvicorn main:app --host 0.0.0.0 --port 8000 --proxy-headers --forwarded-allow-ips '127.0.0.1,10.0.0.0/8,172.16.0.0/12,192.168.0.0/16'"]
