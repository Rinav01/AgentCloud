# AgentCloud docker-tester: the ONLY service that mounts /var/run/docker.sock.
# Build context: repo root.
FROM python:3.11-slim

ENV PYTHONUNBUFFERED=1 \
    PYTHONDONTWRITEBYTECODE=1 \
    PIP_NO_CACHE_DIR=1 \
    PIP_DISABLE_PIP_VERSION_CHECK=1

WORKDIR /app
COPY services/docker-tester/requirements.txt services/docker-tester/requirements.txt
RUN pip install -r services/docker-tester/requirements.txt

COPY services/docker-tester/src services/docker-tester/src
COPY guardrails guardrails
COPY shared shared
ENV PYTHONPATH="/app:/app/services/docker-tester/src"

# Runs as uid 10001; compose adds the host's docker group (DOCKER_GID) for socket access.
# Sandboxes run as the same uid so workspace files stay readable and removable.
RUN useradd --uid 10001 --user-group --no-create-home --shell /usr/sbin/nologin agentcloud
USER 10001:10001
WORKDIR /app/services/docker-tester/src

EXPOSE 9999
HEALTHCHECK --interval=30s --timeout=5s --start-period=10s --retries=3 \
  CMD python -c "import urllib.request; urllib.request.urlopen('http://127.0.0.1:9999/healthz', timeout=3)"

CMD ["uvicorn", "api:app", "--host", "0.0.0.0", "--port", "9999"]
