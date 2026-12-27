# Automatic deploys from `main`: a simple guide

When a change is merged into `main` and the tests pass, the live site updates itself within about 5 minutes. Nobody has to log in to the server.

## How it works

1. You merge a pull request into `main`.
2. GitHub runs the tests (the **CI** workflow).
3. Every 5 minutes, the server asks GitHub two questions: "Is there a new commit on `main`?" and "Did CI pass on it?"
4. If the answer to both is **yes**, the server deploys it. If CI is still running, it waits. If CI failed, it skips that commit.

The server asks GitHub; GitHub never connects to the server. So no ports need to be opened, and no passwords or keys need to be stored in GitHub.

Prefer to choose the moment yourself? Leave automatic deploys off and run `make deploy` in the production folder. It's the same script.

## What a deploy does

Before changing anything, it checks that nobody's build is running (a restart would interrupt it), finds a recent enough Node.js, and puts back the backend and website service files if they are missing.

The script is `scripts/deploy-production.sh`. It then does the same steps as the manual runbook ([switch-production-to-main.md](switch-production-to-main.md), steps 4 to 9):

1. **Backs up the database** to `~/agentcloud-backups/`. It keeps the last 10 backups.
2. **Updates the code** to the new commit.
3. **Installs Python packages**, but only if a `requirements*.txt` file changed.
4. **Rebuilds the website**, but only if something in `apps/web/` or `shared/` changed.
5. **Updates the database** (`alembic upgrade head`).
6. **Rebuilds the edge containers** (docker-tester, app-router, traefik), but only if something they are built from changed. All images are built before any container is replaced.
7. **Restarts** the backend and the website.
8. **Checks that the site works:** the backend `/healthz` and `/readyz`, and the website's front page. It tries for 2 minutes.

## When something goes wrong

If any step fails, or the site doesn't come back healthy, the script **rolls back on its own**:

- It puts the code back to the version that was running before.
- It rebuilds and restarts that version, and checks it again.
- It remembers the bad commit and won't try it again. The next commit on `main` is deployed as usual.

**One thing it can't undo:** database changes (migrations). Usually they're harmless to the old code. If they're not, restore the backup from step 1. Ask the team first.

If the rollback also fails, the log says **"ROLLBACK ALSO FAILED"**. Then a person needs to fix it by hand, using the manual runbook.

## Setting it up (one time, on the server)

Do this as the production user (`mldom`), in the production checkout, once production runs a version of `main` that includes this script:

```bash
cd /home/mldom/Documents/AgentCloud
scripts/deploy-production.sh --check     # dry run: shows what it would do, changes nothing
scripts/install-deploy-timer.sh          # turn on automatic deploys
```

Make sure the services keep running when nobody is logged in. This is needed once, and it's probably done already:

```bash
sudo loginctl enable-linger mldom
```

## Getting a message about each deploy

The server can post to Slack or Discord, or send an email, when a deploy:

- **finished**;
- **failed**, and the old version was restored;
- **failed, and so did the rollback** (the site may be down);
- **is blocked**, for example by edited files on the server. You get this once per problem, not every 5 minutes.

A failed CI run isn't reported here, because GitHub already emails you about it.

To set it up, open the settings file on the server (`.env.prod` if it exists, otherwise `.env`) and fill in one or both:

| Setting | Value |
|---|---|
| `ALERT_WEBHOOK_URL` | A Slack or Discord webhook address. Anyone who has it can post to your channel, so keep it secret. |
| `ALERT_EMAIL_TO`, `SMTP_HOST`, `SMTP_USERNAME`, `SMTP_PASSWORD`, `SMTP_FROM` | The address to notify, and the mail server to send from |

Then send yourself a test message:

```bash
make deploy-alert-test
```

These settings also turn on alerts about unhealthy apps, after the next backend restart.

## Everyday commands

| I want to… | Command |
|---|---|
| See what would be deployed, without doing it | `scripts/deploy-production.sh --check` |
| Deploy now, instead of waiting up to 5 minutes | `make deploy` |
| Deploy even though a user's build is running (it will be interrupted) | `scripts/deploy-production.sh --no-wait` |
| Watch a deploy happen | `journalctl --user -u agentcloud-deploy -f` |
| Send a test alert | `make deploy-alert-test` |
| Read the history of all deploys | `less ~/.local/state/agentcloud/deploy.log` |
| See when the next check is | `systemctl --user list-timers agentcloud-deploy.timer` |
| Pause automatic deploys | `systemctl --user stop agentcloud-deploy.timer` |
| Turn them back on | `systemctl --user start agentcloud-deploy.timer` |
| Remove automatic deploys completely | `scripts/install-deploy-timer.sh --remove` |
| Retry a commit that failed before | `scripts/deploy-production.sh <commit-sha>` |
| Deploy even though CI didn't pass (emergency only) | `scripts/deploy-production.sh --no-ci` |

## When it refuses to deploy

These checks protect the live site:

| Message | What it means | What to do |
|---|---|---|
| "tracked files have local changes" | Someone edited files directly on the server | Look with `git status`. Commit the changes to a branch, or `git stash` them. |
| "checkout is on 'X', expected 'main'" | The server is on another branch | `git checkout main` |
| "user build(s) running; not deploying yet" | Someone's app is being built | Nothing; it deploys after the build. By hand: try again later |
| "checkout is pinned to X, which is not in main yet" | A version was released by hand and never merged | Merge it into `main` first |
| "Node.js 20.9.0 or newer is required" | No usable Node.js for this user | Install one with `nvm install 22` |
| "is not a fast-forward" | The server has commits that aren't on `main` | Find out why, then deploy by hand |
| "AGENTCLOUD_MODE='dev'" / "not the production checkout" | It was run from a dev setup | Only run it in the production checkout |
| "database backup failed" | `pg_dump` didn't work. **Nothing was changed.** | Check that `agentcloud-postgres-1` is running |
| "could not read the CI result" | GitHub couldn't be reached | Nothing; it tries again in 5 minutes |

## Good to know

- **Short downtime:** each deploy restarts the backend and the website, so the site is down for a few seconds. When the edge containers are rebuilt, deployed apps are down for up to a minute.
- **Only `main` is deployed.** Pushes to other branches and pull requests never deploy.
- **Settings files aren't changed.** A deploy never edits `.env`, `.env.prod` or the backups. If a change needs a new setting, add it to `.env.prod` on the server **before** merging. See [Settings files](../guides/env-files.md).
- **The GitHub Actions "deploy" job** in `.github/workflows/ci.yml` is a different, older setup (Docker-only servers in `/opt/agentcloud`). It's turned off and isn't used for this server.
