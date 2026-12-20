# AgentCloud: running and debugging the deployment

Public URL: https://agentcloud.kiitroboticsociety.in
Client apps: https://<slug>.kiitroboticsociety.in

## How traffic flows

```
Browser -> Cloudflare -> cloudflared tunnel
   agentcloud.<domain>  -> Traefik :8080 -> Next.js frontend :3000 -> (rewrites) -> FastAPI backend :8000
   <slug>.<domain>      -> app-router :8081 -> tenant app container
```

- Backend and frontend are **systemd user services** (not `run.sh`).
- Postgres, Redis, Traefik, app-router, docker-tester and cloudflared are **Docker containers**.
- Do not run `./run.sh` while the frontend service is up: it kills whatever is on port 3000.

## 1. Check that everything is up

```bash
systemctl --user status agentcloud-backend agentcloud-frontend
docker ps --format 'table {{.Names}}\t{{.Status}}'
curl -s localhost:8000/healthz                              # backend, expect {"status":"ok"}
curl -s localhost:8000/readyz                               # db, redis, docker-tester
curl -s -o /dev/null -w "%{http_code}\n" localhost:3000/    # frontend, expect 200
curl -s -o /dev/null -w "%{http_code}\n" https://agentcloud.kiitroboticsociety.in/
```

A **502** on the public URL means the frontend (port 3000) is not running.

## 2. Logs

| What | Command |
|---|---|
| Backend | `journalctl --user -u agentcloud-backend -f` |
| Frontend | `journalctl --user -u agentcloud-frontend -f` |
| App router (app routing) | `docker logs -f agentcloud-app-router-1` |
| Traefik (control plane) | `docker logs -f agentcloud-traefik-1` |
| Cloudflare tunnel | `docker logs -f agentcloud-cloudflared` |
| Docker-tester (builds, sandboxes) | `docker logs -f agentcloud-docker-tester-1` |
| Postgres / Redis | `docker logs -f agentcloud-postgres-1` / `agentcloud-redis-1` |
| A client app | `docker logs -f app-<name>-<id>` (see `docker ps`) |

Useful variations:

```bash
journalctl --user -u agentcloud-backend --since "-30min" --no-pager     # last 30 minutes
journalctl --user -u agentcloud-backend -n 200 --no-pager               # last 200 lines
journalctl --user -u agentcloud-backend --no-pager | grep -iE "error|traceback|github"
docker logs --tail 100 agentcloud-docker-tester-1
```

## 3. Restart

**Backend** (needed after any `.env` change or backend code change):

```bash
systemctl --user restart agentcloud-backend
sleep 8 && curl -s localhost:8000/healthz
```

**Frontend, restart only** (no code change):

```bash
systemctl --user restart agentcloud-frontend
```

**Frontend, after changing frontend code** (rebuild first):

```bash
scripts/install-frontend-service.sh        # runs next build, installs the unit, restarts it
```

**Docker containers**

```bash
docker restart agentcloud-cloudflared      # tunnel
docker restart agentcloud-traefik-1        # control-plane proxy
scripts/restart-edge.sh                    # app-router: use this script, not docker restart/recreate
```

Stop everything: `systemctl --user stop agentcloud-frontend agentcloud-backend`.

## 4. Configuration

Everything is in `/home/mldom/Documents/AgentCloud/.env`. After editing it, restart the backend.

Gotchas:
- **Duplicate keys: the last one wins.** A blank `GITHUB_CLIENT_ID=` further down silently overrides a filled one above it. Check with `grep -n "^KEY=" .env`.
- Placeholder values stop features from working, e.g. `GITHUB_APP_INSTALL_URL` containing `your-app-slug`.
- `FRONTEND_URL` is where GitHub redirects back to after connecting. It must be `https://agentcloud.kiitroboticsociety.in/projects/new`.
- Never paste secrets into chat or commit `.env`.

The frontend does not read `.env`. Its few settings are in
`~/.config/systemd/user/agentcloud-frontend.service` (edit, then `systemctl --user daemon-reload` and restart).

## 5. Troubleshooting

| Symptom | Likely cause | Fix |
|---|---|---|
| Public URL gives 502 | Frontend not running | `systemctl --user restart agentcloud-frontend`, then read its logs |
| Public URL gives 1033 / tunnel error | cloudflared down | `docker restart agentcloud-cloudflared`, check its logs |
| `github_app_not_configured` | `GITHUB_APP_INSTALL_URL` is a placeholder | Set `https://github.com/apps/agentcloud-dev-a34656/installations/new`, restart backend |
| `oauth_not_configured` | `GITHUB_CLIENT_ID` or `GITHUB_CLIENT_SECRET` empty or overridden by a duplicate | Fix `.env`, restart backend |
| `state_mismatch` | Cookie lost or state reused | Start again from **Connect GitHub**; do not reload the callback URL |
| Connect lands on localhost | GitHub App's first redirect URI is localhost | In the GitHub App settings keep only `https://agentcloud.kiitroboticsociety.in/github/callback` |
| Backend fails to start | Bad `.env` value or docker-tester down | `journalctl --user -u agentcloud-backend -n 100 --no-pager` |
| `/readyz` says degraded | Shows which of database / redis / docker_tester is down | `docker ps`, then that container's logs |
| After GitHub connect you land on `/login?next=/projects/new` | Session rotation race (single active session). `apps/web/proxy.ts` must not delete cookies on a 401 or act on prefetch requests (fixed) | Rebuild the frontend with `scripts/install-frontend-service.sh`; log in once and reconnect |
| Client app gives 404 or "not running" | App container stopped | `docker ps -a`, `docker logs app-<name>-<id>`, `docker logs agentcloud-app-router-1` |

### Debug a GitHub connect attempt

1. In one terminal: `journalctl --user -u agentcloud-backend -f`
2. In the browser click **Connect GitHub**.
3. Read the final URL: the `reason=` value names the failure.
4. Match it in the table above.

GitHub App settings (https://github.com/settings/apps/agentcloud-dev-a34656):
callback URL `https://agentcloud.kiitroboticsociety.in/github/callback`, and
"Request user authorization (OAuth) during installation" ticked (this is why the Setup URL field is greyed out and unused).

## 6. After a server reboot or logout

User services stop at logout unless lingering is on. Run once:

```bash
sudo loginctl enable-linger $USER
```

Docker containers use `restart: unless-stopped` and come back with Docker.
