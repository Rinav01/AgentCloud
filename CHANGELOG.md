# Changelog — Hindsight Persistent Memory Integration

## Added
- `apps/backend/hindsight_memory.py`: Typed `HindsightMemoryService` wrapper around `hindsight-client` (`create_bank`, `retain` with `retain_async=False`, `recall`, `reflect`, `delete_bank`, `list_memories`), secret redaction (`redact_memory_text`, `redact_memory_data`), head+tail log truncation, timeout protection, graceful degradation, isolated `agentcloud-demo` bank, and learning-curve telemetry.
- `apps/backend/memory_routes.py`: FastAPI routes `/memory/status`, `/memory/toggle`, `/memory/items`, `/memory/metrics`, `/memory/demo/run`, `/memory/demo/reset`.
- `apps/backend/memory_demo.py` & `scripts/demo_hindsight.py`: Reproducible 5-deploy seeded demo exercising real `HindsightMemoryService` + `RemediationOrchestrator`.
- `apps/web/components/remediation/MemoryPanel.tsx`: Visible Memory UI panel with Memory ON/OFF toggle, recalled-memory highlight, learning curve chart, project-grouped memories, and Demo Mode controls.
- `apps/backend/tests/test_hindsight_memory.py` & `apps/backend/tests/test_hindsight_vertical_slice.py`: Unit and vertical-slice tests for secret redaction, truncation, bank isolation, timeouts, Memory OFF behavior, and cross-project recall-then-fix citations.
- `DEMO.md` & `CHANGELOG.md`.

## Modified
- `apps/backend/config.py` & `apps/backend/requirements.txt`: Added `hindsight-client>=0.4.0` and `HINDSIGHT_*` settings.
- `apps/backend/main.py`: Mounted `memory_router`.
- `apps/backend/deployment.py` & `apps/backend/deployment_services.py`: Wired `recall_for_failure` before remediation and `retain_attempt` after remediation/deploy outcomes.
- `services/repo-scanner/agent/prompts.py`, `models.py`, `remediation_agent.py`, `llm_providers.py`: Injected recalled memories into `build_user_prompt`, recorded `agent_summary` and `memory_citations`, and added plain-JSON tool-call fallback + retry on tool-call errors in `GeminiProvider`.
- `apps/web/next.config.ts` & `apps/web/app/projects/[id]/page.tsx`: Proxied `/memory/:path*` and rendered `MemoryPanel`.
- `README.md`: Added "How AgentCloud uses Hindsight memory" section with Mermaid diagram.
