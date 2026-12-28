# Commands: local development and the live site

Find your row, then follow that section.

| You work… | You can run | Go to |
|---|---|---|
| on **your own computer**, without access to the server | your own test copy | [Your own computer](#your-own-computer) |
| on **the server**, as `mldom` or `appdev` | a test copy next to the live site | [Test copy on the server](#test-copy-on-the-server) |
| on the server, and you release or fix the live site | the live site, as `mldom` only | [Live site](#live-site) |

**Everyone shares changes the same way:** see [Save and release your work](#save-and-release-your-work).

## Your own computer

Nothing you do here can reach the live site: it runs on another machine.

**You need:** Linux, or Windows with WSL2 (Ubuntu), plus Git, Python 3.11+, Node.js 20.9+ and Docker Engine with Compose v2. On Windows, install Docker Engine *inside* Ubuntu and keep the project in the Ubuntu home folder. Docker Desktop, including on a Mac, doesn't work with `./run.sh` yet, because the backend can't reach containers by their own address there. On a Mac, use a Linux virtual machine.

**First time:**

```bash
git clone https://github.com/Rinav01/AgentCloud.git
cd AgentCloud
git switch Rinav
python3 -m venv .venv
.venv/bin/pip install -r requirements-dev.txt
(cd apps/web && npm ci)
make env
```

`make env` creates the settings files with new random passwords. Ignore `.env.prod`; you don't need it. Then fill in, if you need them:

- **AI fixes:** `GEMINI_API_KEY` in `.env`.
- **Connecting GitHub:** the test GitHub App values in `.env.dev`. See [Dev GitHub App](guides/local-development.md#dev-github-app).

Get shared values through the team's password manager, never through chat.

**Every day:**

| I want to… | Command |
|---|---|
| Get the latest code | `git pull --ff-only origin Rinav` |
| Start | `./run.sh`, then open http://localhost:3100 |
| Stop the website and backend | Ctrl+C |
| Stop the containers too (data is kept) | `make down` |
| See what is running | `make ps` |
| Follow container logs | `make logs` |
| Delete all my test data | `scripts/dev.sh reset` |
| Run the Python tests | `make test` |
| Run the website checks | `cd apps/web && npx tsc --noEmit && npm test -- --run` |

Run the two install commands again when `requirements*.txt` or `package-lock.json` changes.

## Test copy on the server

The commands are the same as in the table above. The difference is that **the live site runs on this machine too**, so the folder matters:

| Folder | Account | What it is |
|---|---|---|
| `/home/mldom/Documents/AgentCloud` | `mldom` | **The live site. Never develop here.** |
| `/home/mldom/agentcloud-work` | `mldom` | Test copy |
| `/home/appdev/AgentCloud` | `appdev` | Test copy |

Check `pwd` before you run anything.

**See the test site from another computer** that has SSH access. Keep this running, then open http://localhost:3100:

```bash
ssh -N -L 3100:127.0.0.1:3100 -L 18081:127.0.0.1:18081 <account>@<server>
```

### Sharing the server

The two test folders use **the same** test containers, database and ports, so only one person can run `./run.sh` at a time. The second person sees `port 3100 is already in use`. Ask before you stop it, run `make down` or run `scripts/dev.sh reset`: all of them affect the other person. In a shared folder, also ask before you switch branches.

**To work at the same time, make your own copy.** Clone into your own folder (for example `~/dev-asha/AgentCloud`), do the first-time setup above, then change these lines in its `.env.dev` before the first start. Every person needs different values:

| Setting in `.env.dev` | Shared copy | Example for Asha |
|---|---|---|
| `COMPOSE_PROJECT_NAME` | `agentcloud-dev` | `agentcloud-dev-asha` |
| `AGENTCLOUD_INSTANCE` (letters and digits only) | `dev` | `devasha` |
| `DEV_FRONTEND_PORT` | `3100` | `3101` |
| `DEV_BACKEND_PORT` | `8100` | `8101` |
| `POSTGRES_PUBLISH_PORT` | `15432` | `15433` |
| `REDIS_PUBLISH_PORT` | `16379` | `16380` |
| `APPS_ROUTER_BIND` | `127.0.0.1:18081` | `127.0.0.1:18082` |
| `APPS_DEV_PORT` | `18081` | `18082` |
| `APPS_NETWORK` | `agentcloud-dev-apps` | `agentcloud-dev-asha-apps` |
| `SANDBOX_STATE_DIR` | `/var/lib/agentcloud-dev` | `/var/lib/agentcloud-dev-asha` |
| `SANDBOX_IMAGE` | `agentcloud-dev-analyzer-sandbox:latest` | `agentcloud-dev-asha-analyzer-sandbox:latest` |
| `BACKEND_URL`, `PUBLIC_BACKEND_URL`, `FRONTEND_URL`, `CORS_ALLOWED_ORIGINS` | `http://localhost:3100` | `http://localhost:3101` |

GitHub sign-in and "Connect GitHub" only work on a port that is listed in the GitHub App's callback URLs.

Several people share each account, so set your name in your own copy: `git config user.name "Asha"` and `git config user.email "<your GitHub email>"`.

## Save and release your work

```bash
git switch Rinav
git pull --ff-only origin Rinav
# …change files, then run the tests…
git add <files>                  # name the files, so settings files stay out
git commit -m "what changed"
git push origin Rinav
```

If the push is refused, someone pushed before you: run `git pull --rebase origin Rinav`, then push again.

To release:

1. On GitHub, open a pull request from `Rinav` into `main` and wait for its checks.
2. Merge it with **Create a merge commit**, not squash.
3. Wait for the checks on `main`. The live site then updates by itself if automatic deploys are on. If not, someone with server access runs [`make deploy`](#live-site).

**No server access?** Your part ends at step 2. Ask someone with access if a release fails.

## Live site

Only on the server, as `mldom`, in the live folder:

```bash
cd /home/mldom/Documents/AgentCloud
```

| I want to… | Command |
|---|---|
| See what a release would do (changes nothing) | `make deploy-check` |
| Release the newest `main` | `make deploy` |
| Check that it is healthy | `curl http://127.0.0.1:8000/readyz` |
| Check the apps and the router (changes nothing) | `scripts/restart-edge.sh --verify` |
| Read the backend log | `journalctl --user -u agentcloud-backend -n 100 --no-pager` |
| Read the website log | `journalctl --user -u agentcloud-frontend -n 100 --no-pager` |
| Restart after changing `.env` | `systemctl --user restart agentcloud-backend` |
| Turn on automatic deploys | `scripts/install-deploy-timer.sh` |
| Turn them off | `scripts/install-deploy-timer.sh --remove` |
| Send a test alert | `make deploy-alert-test` |

A release or backend restart interrupts any app that is being built. `make deploy` waits for builds; a manual restart doesn't.

`make deploy` backs up the database first, and goes back to the old version if the new one doesn't work. For errors, rollback and how it works, see [Running the live site](OPERATIONS.md).

## Never run these on the server

| Command | Why |
|---|---|
| `docker compose up`, `down` or `restart` in **any** folder | Without extra options it acts on the live site. Use `./run.sh` and `make down`. |
| `make prod-up`, `make prod-down` | They are for a different kind of server and once took the live site down. |
| `git pull`, `git switch` or editing files in the live folder | The live site runs from those files. Use `make deploy`. |
| `make test-all` | It starts real containers next to the live ones. GitHub runs these tests for you. |
| `docker system prune`, `docker volume prune` | They can delete live data. |

Never copy a settings file (`.env*`) between the live folder and a test folder, and never paste one into chat.
