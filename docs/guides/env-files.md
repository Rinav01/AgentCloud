# Settings files: a simple guide

AgentCloud keeps its settings in three files. This guide explains what each file is for, which one to change, and how to fix common problems.

## The three files

| File | What goes in it | Example settings |
|---|---|---|
| `.env` | Settings that are **the same** for testing and for the live site | AI keys, size limits, GitHub API address |
| `.env.dev` | Settings for **testing on your own machine** | `localhost:3100`, the test database, the test GitHub App |
| `.env.prod` | Settings for the **live site** | the real domain, the real database, the real GitHub App |

Each one has a matching template with `.example` at the end: `.env.example`, `.env.dev.example` and `.env.prod.example`. The templates are saved in git. The real files are not, because they hold passwords and keys.

## How the right file gets picked

You don't have to choose. The commands pick the file for you:

| You run | It reads |
|---|---|
| `./run.sh` or `scripts/dev.sh ...` | `.env` + `.env.dev` |
| `scripts/run-backend.sh` (the live backend), `make prod-...`, `scripts/restart-edge.sh` | `.env` + `.env.prod` |

Behind the scenes, these commands set `AGENTCLOUD_MODE` to `dev` or `prod`.

**When the same setting is in two places, this order wins:**

1. A value you set in your terminal (for example `LOG_LEVEL=DEBUG ./run.sh`)
2. `.env.dev` or `.env.prod`
3. `.env`

**If there is no `.env.dev` or `.env.prod`,** only `.env` is read. An old setup with a single `.env` keeps working.

## First-time setup

```bash
make env
```

This creates all three files from the templates. It also fills in new random passwords and keys. It never overwrites a file that already exists.

Then open `.env.dev` and fill in the lines marked **FILL IN**, mostly the test GitHub App values. Then start the app:

```bash
./run.sh
```

Open http://localhost:3100.

## Where should a new setting go?

Ask: "Is this value different between testing and the live site?"

- **No, it's the same:** put it in `.env`, and add it to `.env.example`.
- **Yes, it's different:** put it in both `.env.dev` and `.env.prod`, and add it to both templates. Never put it in `.env`.

These should always differ between testing and the live site:

- website addresses and ports
- the GitHub App
- database passwords
- tokens and encryption keys

A test checks that the templates follow this rule. Run it from `apps/backend` with `pytest tests/test_env_files.py`.

**Writing comments:** put a comment on its own line, above the setting.

```bash
# Good
# The address people open in the browser
FRONTEND_URL=http://localhost:3100

# Bad: the comment becomes the value
FRONTEND_URL=   # The address people open in the browser
```

## Checking what a setting is

```bash
AGENTCLOUD_MODE=dev  .venv/bin/python shared/env_files.py files              # which files are read
AGENTCLOUD_MODE=dev  .venv/bin/python shared/env_files.py get FRONTEND_URL   # the final value
AGENTCLOUD_MODE=prod .venv/bin/python shared/env_files.py get FRONTEND_URL
```

**Careful with secrets.** `get` prints the real value. Don't use it on passwords or keys when someone can see your screen, or when the output is saved somewhere. To only check that a secret is set, run:

```bash
v=$(AGENTCLOUD_MODE=dev .venv/bin/python shared/env_files.py get GEMINI_API_KEY); [ -n "$v" ] && echo set || echo empty
```

## GitHub: three apps, two jobs

AgentCloud uses GitHub in two ways, with three GitHub Apps:

1. **"Connect GitHub App"**, which reads people's code (repository contents and metadata, read-only). Use a **different app** for testing and for the live site:
   - Live app: settings go in `.env.prod` (`GITHUB_APP_ID`, `GITHUB_APP_NAME`, `GITHUB_APP_INSTALL_URL`, `GITHUB_CLIENT_ID`, `GITHUB_CLIENT_SECRET`, `GITHUB_PRIVATE_KEY_PATH`).
   - Test app: the same variables go in `.env.dev`. Make a new app at GitHub → Settings → Developer settings → GitHub Apps with:
     - Callback URL: `http://localhost:3100/github/callback`
     - Request user authorization (OAuth) during installation: on (GitHub then sends people to the Callback URL, so no Setup URL is needed)
     - Webhook: off
   - A dev stack refuses to start if its app ID, client ID or key file is the same as in `.env.prod`. With the test app's values empty, dev still starts and "Connect GitHub App" reports that it is not configured.
2. **"Sign in with GitHub"**, which logs people in and never reads code. One app (no repository permissions; account permission "Email addresses: read-only") serves both, because a GitHub App can have up to 10 callback URLs. Add both of these in the app's settings:
   - `http://localhost:3100/api/auth/github/callback`
   - `https://<your live domain>/api/auth/github/callback`

   Then put the same `GITHUB_LOGIN_CLIENT_ID` and `GITHUB_LOGIN_CLIENT_SECRET` in `.env.dev` and in `.env.prod`. Leave `GITHUB_LOGIN_REDIRECT_URI` empty: the backend uses `<FRONTEND_URL origin>/api/auth/github/callback`, which is one of the two URLs above.

The backend never uses one app's credentials for the other's job. At startup it logs a warning (it does not stop) if either app is only half configured, if the key file is missing or unreadable, or if both jobs share one client ID.

After changing settings, restart: press Ctrl+C, then run `./run.sh` again.

## Moving an old single `.env` to the new files

1. Make a backup: `cp -p .env .env.backup-$(date +%Y%m%d)`.
2. Create the new files: `make env`. This skips `.env` because it exists, and creates `.env.dev` and `.env.prod`.
3. Move every live-site value (domain, addresses, GitHub App, database, tokens, keys) from `.env` into `.env.prod`.
4. Leave only the shared values in `.env`. Use `.env.example` as the list.
5. Check the result: `AGENTCLOUD_MODE=prod .venv/bin/python shared/env_files.py get FRONTEND_URL`.
6. Restart the live backend.

**On the live server,** also check that `ENVIRONMENT=production` is set in `.env.prod`. With that value the backend refuses to start if a required password or key is missing, which is what you want on the live site.

## Common problems

| What you see | What it means | What to do |
|---|---|---|
| `./run.sh` stops and lists "problems" | A dev setting points at the live site (its port, domain or database) | Fix the listed lines in `.env.dev`. Live-site values belong in `.env.prod`. |
| "Connect GitHub App" sends you to `...reason=github_app_not_configured` | The GitHub App values are empty for this mode | Fill in the GitHub App lines in `.env.dev` (or `.env.prod`), then restart |
| Dev backend says "... match .env.prod. Development must use its own GitHub App" | `.env.dev` holds the live app's ID, client ID or key file | Put the test app's values in `.env.dev` (or leave them empty) |
| Log line "GitHub configuration: ..." | A GitHub setting is half filled in, or the key file can't be read | Fix the variable the message names; the message never shows the value |
| "Sign in with GitHub" button is missing | `GITHUB_LOGIN_CLIENT_ID` or `GITHUB_LOGIN_CLIENT_SECRET` is empty | Fill them in, then restart |
| GitHub says "redirect_uri is not associated with this application" | The sign-in app doesn't list this callback URL | Add the callback URL in the app's GitHub settings |
| `run-backend.sh` refuses to start | It was run with dev settings | Run it without `AGENTCLOUD_MODE=dev`, and check `COMPOSE_PROJECT_NAME` in `.env.prod` |
| A value looks like `# some text` | A comment is on the same line as the setting | Move the comment to its own line |
| "Unknown AGENTCLOUD_MODE" | The mode is misspelled | Use `dev` or `prod` only |

## Quick reference

```bash
make env                    # create the files (safe to run again)
./run.sh                    # start testing: uses .env + .env.dev
scripts/dev.sh status       # see the test containers
scripts/dev.sh down         # stop the test containers (data is kept)
make prod-logs              # live-site logs: uses .env + .env.prod
```

For more about the test setup, see [Local development](local-development.md).
