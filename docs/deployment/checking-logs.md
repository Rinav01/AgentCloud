# How to check AgentCloud logs yourself

Run everything on krs-server-1 as `mldom`, from `/home/mldom/Documents/AgentCloud`.
Times in `journalctl` are server local time (IST). Docker and Postgres logs are UTC.

## 1. Is everything up?

```bash
systemctl --user status agentcloud-backend agentcloud-frontend --no-pager | grep -E 'Active:'
docker ps --format '{{.Names}}\t{{.Status}}' | sort
scripts/restart-edge.sh --verify          # every line must say OK
curl -s -o /dev/null -w 'backend  %{http_code}\n' http://127.0.0.1:8000/healthz
curl -s -o /dev/null -w 'frontend %{http_code}\n' http://127.0.0.1:3000/
```

`activating (auto-restart)` means the service is crash-looping. Read its log (section 2).

## 2. Backend (API, login, pipeline)

```bash
journalctl --user -u agentcloud-backend -f                       # live
journalctl --user -u agentcloud-backend -n 200 --no-pager        # last 200 lines
journalctl --user -u agentcloud-backend --since "-30min" -p warning --no-pager   # recent warnings and errors
journalctl --user -u agentcloud-backend --since "-1h" --no-pager | grep -E "auth/(login|me)"   # login problems
journalctl --user -u agentcloud-backend --no-pager | grep -E "Traceback|OperationalError|ERROR" | tail -20
```

Crash loop: if the service restarts every few seconds and prints nothing useful, run the start script
by hand to see its error: `timeout 20 bash -x scripts/run-backend.sh 2>&1 | tail -20`

## 3. Frontend (website, login redirects)

```bash
journalctl --user -u agentcloud-frontend -n 100 --no-pager
```

A redirect back to `/login` after a successful login is decided in `apps/web/proxy.ts`.
It calls the backend's `/api/auth/me`, so look at the backend log for a 401 on that URL.

## 4. Docker containers

```bash
docker logs --since 30m agentcloud-docker-tester-1     # builds and sandboxes
docker logs --since 30m agentcloud-app-router-1        # routing to deployed apps
docker logs --since 30m agentcloud-traefik-1           # edge proxy
docker logs --since 30m agentcloud-postgres-1 2>&1 | grep -E "FATAL|PANIC|ERROR"
docker logs --since 30m agentcloud-cloudflared         # public tunnel
docker logs -f app-<slug>                              # one deployed app (docker ps shows the name)
```

## 5. A deployment's own log

The dashboard shows live build logs on the deployment page. Those are also stored in the database:

```bash
docker exec agentcloud-postgres-1 psql -U agentcloud -d agentcloud -c \
 "select created_at, state, left(error,300) from deployment_events where error is not null order by created_at desc limit 10;"

docker exec agentcloud-postgres-1 psql -U agentcloud -d agentcloud -c \
 "select id, state, left(coalesce(error,''),200), updated_at from deployments order by updated_at desc limit 5;"
```

In the log text, `[BUILD:...]` lines are the Docker build, `[REMEDIATE]` lines are the AI fix agent,
and `[PIPELINE] State -> ERROR (...)` carries the reason a deployment failed.

## 6. What common errors mean

| Log text | Meaning | Check |
| --- | --- | --- |
| `password authentication failed for user "agentcloud"` | `.env` password does not match the database | Compare `POSTGRES_PASSWORD` in `.env`; test a TCP login |
| `504 DEADLINE_EXCEEDED` | The AI model call timed out | Raise `LLM_TIMEOUT_SECONDS` in `.env`; check `GEMINI_MODEL` |
| `Session has been revoked` / `Missing bearer session token` | Login session was rejected | Backend log lines for `/api/auth/me` |
| `Could not resolve "./x"` in a build | A file name differs only by upper/lower case (fails on Linux) | Fix the import in the user's repo |
| `build-placeholder-value` in a build error | A public `VITE_*` variable was not provided | Add it in the Secrets step |
| `Main process exited, code=exited, status=1` repeating | Backend start script is failing | `bash -x scripts/run-backend.sh` |

## 7. Safe rules

- Do not run `docker compose down`, and do not recreate `postgres`, `redis` or `cloudflared`.
- Never paste `.env` contents into chats or tickets. Share log lines only after removing tokens and passwords.
- To roll back a deploy, follow the Rollback section of `docs/deployment/switch-production-to-main.md`.

## 8. Reading and editing other branches without touching production

`/home/mldom/Documents/AgentCloud` is production and must stay on `main`. The backend, the web build,
the scripts and the Docker containers all run from its files. Use a separate folder for any other branch.

### Watch several branches (read-only, safe in the production folder)

```bash
cd /home/mldom/Documents/AgentCloud
git fetch origin                                    # updates branch info only, changes no files
git branch -r --sort=-committerdate                 # all remote branches, newest first
git log --oneline --graph --decorate -15 origin/main origin/rohan origin/ui/redesign
git log origin/main..origin/rohan --oneline         # commits in rohan that main lacks
git diff --stat origin/main origin/ui/redesign      # files that differ between two branches
git show origin/rohan:path/to/file                  # read one file from a branch
```

Branch names must match exactly, including slashes (`origin/ui/redesign`, not `origin/ui-redesign`).

### Edit a branch in its own folder

```bash
cd /home/mldom/Documents/AgentCloud
git fetch origin
git worktree add ~/agentcloud-work origin/ui/redesign   # one folder per branch, e.g. ~/wt-rohan
cd ~/agentcloud-work
git switch -c my-ui-work                                # start your own branch before editing
# ...edit files, then:
git add <files> && git commit -m "describe the change"
git push -u origin my-ui-work                           # share it; open a pull request into main
```

List your folders with `git worktree list`. Remove one when you are done:

```bash
cd /home/mldom/Documents/AgentCloud
git worktree remove ~/agentcloud-work
```

### Get your edits into `main` and production

Never commit straight to `main`. Commit on your own branch, merge it by pull request, then deploy.

```bash
# 1. Commit and push from the worktree
cd ~/agentcloud-work
git status --short                       # check which files changed
git add <files>                          # name files; avoid "git add ." so .env and build output stay out
git commit -m "describe the change"
git push -u origin my-ui-work            # the branch you made with git switch -c

# 2. Open the pull request (or use the link in the push output)
gh pr create --base main --head my-ui-work --title "describe the change" --body "what and why"
```

Get the pull request reviewed and merge it on GitHub. If automatic deploys are on
(see [auto-deploy.md](auto-deploy.md)), the server deploys it by itself once CI passes. If they are off:

```bash
# 3. Deploy the merged main (production folder only)
cd /home/mldom/Documents/AgentCloud
make deploy-check                        # says what it would do; changes nothing
make deploy                              # backs up, builds, restarts, checks; rolls back if it fails
```

If it refuses because tracked files have local changes, someone edited files in the production folder.
Look with `git diff`, then move those edits to a branch.

### Do not

- Do not run `git checkout`, `git switch`, `git reset --hard`, `git stash` or `git pull` of another branch in the production folder.
- Do not run `docker compose`, `scripts/restart-edge.sh` or `systemctl --user restart ...` from a worktree. They act on the live containers and services. To run another branch, use `scripts/dev.sh up` from that folder (separate `agentcloud-dev` stack on ports 3100, 8100, 15432, 16379, 18081).
- Do not copy `.env` into a worktree or put production passwords in it.
- Do not edit files in the production folder directly. Change code on a branch, merge it into `main` by pull request, then deploy `main` with `make deploy`.
- Do not delete containers named `agentcloud-dev-*`, and do not recreate `postgres`, `redis` or `cloudflared`.

### Before you finish

```bash
cd /home/mldom/Documents/AgentCloud
git branch --show-current     # must print: main
git status --short            # should be clean
docker ps --format '{{.Names}}' | sort
```
