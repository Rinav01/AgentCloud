# AgentCloud developer/operator shortcuts. Run `make help`.
SHELL := /bin/bash
COMPOSE ?= docker compose
# Production reads .env + .env.prod (shared/env_files.py); COMPOSE_ENV_FILES makes compose use both.
ENV_FILES_PY := $(if $(wildcard .venv/bin/python),.venv/bin/python,python3) shared/env_files.py
PROD := AGENTCLOUD_MODE=prod COMPOSE_ENV_FILES="$$(AGENTCLOUD_MODE=prod $(ENV_FILES_PY) compose-files)" $(COMPOSE) -f docker-compose.prod.yml
# The dev tag. Production's tag (agentcloud-analyzer-sandbox:latest) is only built by prod-up and restart-edge.sh.
SANDBOX_IMAGE ?= agentcloud-dev-analyzer-sandbox:latest

.PHONY: help env sandbox-image up down logs ps test test-all lint deploy deploy-check deploy-alert-test prod-up prod-down prod-logs backup-db repomix repomix-tree repomix-compress repomix-md repomix-mcp

help:
	@grep -E '^[a-z-]+:.*?## ' $(MAKEFILE_LIST) | awk -F':.*?## ' '{printf "  %-14s %s\n", $$1, $$2}'

env: ## Create .env, .env.dev and .env.prod from their templates with generated keys (never overwrites)
	@bash scripts/init-env.sh

sandbox-image: ## Build the dev analyzer sandbox image
	docker build -f Dockerfile.sandbox -t $(SANDBOX_IMAGE) .

# These go through scripts/dev.sh, never plain `docker compose`: that acts on production's project.
up: ## Start the isolated dev stack (same as ./run.sh)
	@scripts/dev.sh up

down: ## Stop the dev containers (data is kept)
	@scripts/dev.sh down

logs: ## Follow the dev containers' logs
	@scripts/dev.sh logs

ps: ## Show the dev containers
	@scripts/dev.sh status

test: ## Unit tests for every suite
	bash scripts/run_all_tests.sh --unit

test-all: ## Unit + Docker integration tests (not on the production server)
	bash scripts/run_all_tests.sh

lint:
	ruff check apps services

prod-up: ## Build and start the production stack (refuses if it already runs from another folder)
	@bash scripts/check-prod-target.sh
	$(MAKE) sandbox-image SANDBOX_IMAGE=agentcloud-analyzer-sandbox:latest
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
