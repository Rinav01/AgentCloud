# Running the live site

For people with access to the server. For the everyday commands, start with [Commands](COMMANDS.md).

Run everything as `mldom`, in `/home/mldom/Documents/AgentCloud`.

## How it fits together

```
Browser -> Cloudflare -> tunnel (cloudflared)
   agentcloud.<domain>  -> Traefik :8080    -> website :3000 -> backend :8000
   <app>.<domain>       -> app-router :8081 -> the app's container
```

- The backend and website are systemd user services: `agentcloud-backend` and `agentcloud-frontend`.
- Postgres, Redis, Traefik, app-router, docker-tester and cloudflared are Docker containers.
- The website, backend and Traefik listen on `127.0.0.1` only, so visitors always come through Cloudflare. `scripts/prod.sh status` warns if that changes.
- A release doesn't update the website's service file. After a change to `infrastructure/systemd/agentcloud-frontend.service`, run `scripts/install-frontend-service.sh`.
- Settings are in `.env`. If a `.env.prod` exists, its values win. Restart the backend after a change.

## What a release does

`scripts/prod.sh deploy` runs `scripts/deploy-production.sh`. With automatic deploys on, a timer runs the same script every 5 minutes.

1. Checks that `main` has a newer commit and that CI passed on it.
2. Waits if a user's app is being built.
3. Backs up the database to `~/agentcloud-backups/` (the last 10 are kept).
4. Installs, builds and restarts only what changed, and updates the database.
5. Checks the backend and website for up to 2 minutes.

If a step fails, it returns to the previous code and doesn't retry that commit. **It can't undo database changes.** The history is in `~/.local/state/agentcloud/deploy.log`.

### When it refuses

| Message | What to do |
|---|---|
| "tracked files have local changes" | Someone edited the live folder. Look with `git diff`, and move the change to `Rinav`. |
| "CI … has not finished yet" | Wait, then run it again. |
| "user build(s) running" | Wait. `scripts/prod.sh deploy --no-wait` interrupts the build. |
| "checkout is pinned to X, which is not in main yet" | Merge that commit into `main` first. |
| "is not a fast-forward" | The live folder has commits that `main` lacks. Find out why before you continue. |
| "failed to deploy before" | Fix it in a new commit, or retry with `scripts/prod.sh deploy <sha>`. |
| "Node.js 20.9.0 or newer is required" | `nvm install 22` |

### Alerts

Set `ALERT_WEBHOOK_URL` (Slack or Discord), or `ALERT_EMAIL_TO` with the `SMTP_*` settings, in `.env`. Then run `scripts/prod.sh alert-test`. You get a message when a release finishes, fails or is blocked. Treat the webhook address like a password.

## Go back to an older version

**The safe way:** revert the pull request on GitHub, merge the revert, and release as usual.

**In an emergency,** stop automatic deploys first, or they will put the new version back:

```bash
scripts/prod.sh auto-deploy off
git switch --detach <older commit>
source scripts/lib/node.sh && agentcloud_use_node
(cd apps/web && npm ci)
scripts/restart-edge.sh
systemctl --user restart agentcloud-backend
scripts/install-frontend-service.sh   # builds and restarts the website with that version's settings
```

These are the direct commands because an older version may not have `scripts/prod.sh`. When `main` is fixed, `scripts/prod.sh deploy` puts the folder back on `main`; if the script is missing, use `scripts/deploy-production.sh`. Then turn automatic deploys on again with `scripts/prod.sh auto-deploy on`.

Restore a backup only if data was damaged, and talk to the team first: it replaces everything saved since that backup.

```bash
docker exec -i agentcloud-postgres-1 pg_restore --clean --if-exists -U agentcloud -d agentcloud < ~/agentcloud-backups/<file>.dump
```

## Logs

| What | Command |
|---|---|
| Backend | `scripts/prod.sh logs` |
| Backend errors | `journalctl --user -u agentcloud-backend --since "-1h" --no-pager \| grep -E 'ERROR\|Traceback'` |
| Website | `scripts/prod.sh logs website` |
| Automatic deploys | `scripts/prod.sh logs deploy` |
| Builds and sandboxes | `scripts/prod.sh logs tester` |
| Routing to apps | `scripts/prod.sh logs router` |
| Tunnel | `scripts/prod.sh logs tunnel` |
| One app | `docker logs --tail 100 app-<name>` (`docker ps` shows the names) |

These follow the log; press Ctrl+C to stop reading. Service logs use server time (IST). Docker logs use UTC. Remove tokens and passwords before you share a log line.

## Common problems

| What you see | Likely cause | What to do |
|---|---|---|
| Public address gives 502 | The website is down | `scripts/prod.sh restart website`, then read its log |
| Cloudflare error 1033 | The tunnel is down | `docker restart agentcloud-cloudflared` |
| `/readyz` isn't `ready` | It names the part that is down | Read that container's log |
| The backend keeps restarting | A bad setting, or docker-tester is down | `scripts/prod.sh logs` |
| A setting seems to be ignored | The key is in `.env` twice, and the last one wins | Look for a second line with the same name |
| `password authentication failed` | `POSTGRES_PASSWORD` doesn't match the database | Correct it in `.env`. Don't recreate the database. |
| Secrets show as unreadable | They were saved with a different `SECRETS_ENCRYPTION_KEY` | Restore the old key, or enter the values again |
| "Sign in with GitHub" is missing | `GITHUB_LOGIN_CLIENT_ID` or `GITHUB_LOGIN_CLIENT_SECRET` is empty | Fill in both, then restart the backend |
| `github_app_not_configured` or `oauth_not_configured` | A GitHub App setting is empty or a placeholder | Check the `GITHUB_*` settings, then restart the backend |
| `state_mismatch` | The GitHub link expired or was opened twice | Start again from the button |
| `504 DEADLINE_EXCEEDED` | The AI model took too long | Raise `LLM_TIMEOUT_SECONDS` |
| An app gives 404 or "not running" | Its container stopped | Read the app's log and the app-router log |
| Everything stops when `mldom` logs out | Lingering is off | `sudo loginctl enable-linger mldom` |

Restart the router, docker-tester and Traefik only with `scripts/prod.sh restart-router`, which also checks the result. Don't recreate `postgres`, `redis` or `cloudflared`. Restarting the router clears suspended apps, so check `/admin/routes` afterwards.
