# AgentCloud developer/operator shortcuts. Run `make help`.
SHELL := /bin/bash
COMPOSE ?= docker compose
# Production reads .env + .env.prod (shared/env_files.py); COMPOSE_ENV_FILES makes compose use both.
ENV_FILES_PY := $(if $(wildcard .venv/bin/python),.venv/bin/python,python3) shared/env_files.py
PROD := AGENTCLOUD_MODE=prod COMPOSE_ENV_FILES="$$(AGENTCLOUD_MODE=prod $(ENV_FILES_PY) compose-files)" $(COMPOSE) -f docker-compose.prod.yml
SANDBOX_IMAGE ?= agentcloud-analyzer-sandbox:latest

.PHONY: help env sandbox-image up down logs ps test test-all lint migrate deploy deploy-check deploy-alert-test prod-up prod-down prod-logs backup-db repomix repomix-tree repomix-compress repomix-md repomix-mcp

help:
	@grep -E '^[a-z-]+:.*?## ' $(MAKEFILE_LIST) | awk -F':.*?## ' '{printf "  %-14s %s\n", $$1, $$2}'

env: ## Create .env, .env.dev and .env.prod from their templates with generated keys (never overwrites)
	@bash scripts/init-env.sh

sandbox-image: ## Build the analyzer sandbox image used by every workspace
	docker build -f Dockerfile.sandbox -t $(SANDBOX_IMAGE) .

up: env sandbox-image ## Build and start the dev stack
	DOCKER_GID=$$(stat -c %g /var/run/docker.sock 2>/dev/null || echo 999) $(COMPOSE) up --build -d
	@echo "Frontend http://localhost:8501  Backend http://localhost:8000  Apps http://<slug>.localhost:8080"

down: ## Stop the dev stack (deployed app containers keep running)
	$(COMPOSE) down

logs: ## Follow dev logs
	$(COMPOSE) logs -f --tail=100

ps:
	$(COMPOSE) ps

test: ## Unit tests for every suite
	bash scripts/run_all_tests.sh --unit

test-all: ## Unit + Docker integration tests
	bash scripts/run_all_tests.sh

lint:
	ruff check apps services

migrate: ## Apply database migrations in the running backend container
	$(COMPOSE) exec backend alembic upgrade head

prod-up: ## Build and start the production stack (refuses if it already runs from another folder)
	@bash scripts/check-prod-target.sh
	$(MAKE) sandbox-image
	DOCKER_GID=$$(stat -c %g /var/run/docker.sock) $(PROD) up -d --build

deploy: ## Deploy the newest main to this production checkout (backup, build, restart, check, auto-rollback)
	@scripts/deploy-production.sh

deploy-check: ## Say what `make deploy` would do; change nothing
	@scripts/deploy-production.sh --check

deploy-alert-test: ## Send a test message to the deploy alert destinations
	@$(if $(wildcard .venv/bin/python),.venv/bin/python,python3) scripts/notify.py --test

prod-down:
	@bash scripts/check-prod-target.sh
	$(PROD) down

prod-logs:
	$(PROD) logs -f --tail=100

backup-db: ## Dump Postgres to ./backups/
	@mkdir -p backups
	$(PROD) exec -T postgres sh -c 'pg_dump -U "$$POSTGRES_USER" -Fc "$$POSTGRES_DB"' > backups/agentcloud-$$(date +%Y%m%d-%H%M%S).dump

repomix: ## Pack the repository into repomix-output.xml
	npx --yes repomix

repomix-tree: ## Generate a Repomix codebase tree (repomix-tree.txt)
	npx --yes repomix --no-files --no-file-summary --style plain -o repomix-tree.txt

repomix-compress: ## Pack the repository with Tree-sitter compression (~70% fewer tokens)
	npx --yes repomix --compress -o repomix-output.compressed.xml

repomix-md: ## Pack the repository as Markdown (repomix-output.md)
	npx --yes repomix --style markdown -o repomix-output.md

repomix-mcp: ## Start Repomix as an MCP server
	npx --yes repomix --mcp
