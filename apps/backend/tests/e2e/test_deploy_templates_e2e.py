"""End to end: lockfile check -> generated Dockerfile -> image build -> restricted start -> HTTP.

Each sample goes through AgentCloudDeploymentServices.verify_in_sandbox, the method a real deploy
uses, with only the sandbox file access swapped for a local folder. Needs Docker and network access:

    AGENTCLOUD_E2E=1 pytest apps/backend/tests/e2e
"""
import asyncio
import json
import os
import shutil
import subprocess
import sys
import time
from pathlib import Path

import pytest

pytestmark = pytest.mark.skipif(os.environ.get("AGENTCLOUD_E2E") != "1", reason="set AGENTCLOUD_E2E=1 to run")

ROOT = Path(__file__).resolve().parents[4]
sys.path[:0] = [str(ROOT / "services" / "repo-scanner"), str(ROOT / "services" / "docker-tester" / "src")]

SERVER = "const http=require('http');http.createServer((q,r)=>r.end('sample-ok')).listen(process.env.PORT||3000,'0.0.0.0')\n"


def _pkg(scripts, deps=None, dev=None, **extra):
    return json.dumps({"name": "sample", "version": "1.0.0", "private": True, "scripts": scripts,
                       "dependencies": deps or {}, "devDependencies": dev or {}, **extra}, indent=2)


def _express(pm_start="node server.js"):
    return {"package.json": _pkg({"start": pm_start}, {"express": "4.21.2"}),
            "server.js": "const a=require('express')();a.get('/',(q,r)=>r.send('sample-ok'));a.listen(process.env.PORT||3000,'0.0.0.0')\n"}


VITE = {"package.json": _pkg({"build": "vite build"}, dev={"vite": "6.0.7"}),
        "index.html": "<!doctype html><h1>sample-ok</h1>\n"}

CRA = {
    "package.json": _pkg(
        {"start": "react-scripts start", "build": "react-scripts build"},
        {"react": "^18.2.0", "react-dom": "^18.2.0", "react-scripts": "5.0.1"},
        eslintConfig={"extends": ["react-app", "react-app/jest"]},
        browserslist=[">0.2%", "not dead"],
    ),
    "public/index.html": "<!doctype html><title>sample-ok</title><div id=root></div>\n",
    "src/index.js": "import React from 'react';import {createRoot} from 'react-dom/client';\ncreateRoot(document.getElementById('root')).render(<h1>sample-ok</h1>);\n",
}


def _drop_linux_binaries(d):
    """What a lockfile written on another OS can look like."""
    path = d / "package-lock.json"
    lock = json.loads(path.read_text())
    lock["packages"] = {k: v for k, v in lock["packages"].items() if "linux" not in k}
    path.write_text(json.dumps(lock, indent=2))


def _make_stale(d):
    """package.json gains a dependency the lockfile does not have."""
    path = d / "package.json"
    pkg = json.loads(path.read_text())
    # Not already in the lockfile as a dependency of something else.
    pkg["dependencies"]["left-pad"] = "1.3.0"
    path.write_text(json.dumps(pkg, indent=2))


def _prisma(provider="postgresql"):
    return {
        "package.json": _pkg({"start": "node server.js"}, {"@prisma/client": "6.1.0", "prisma": "6.1.0"}),
        "prisma/schema.prisma": 'generator client {\n  provider = "prisma-client-js"\n}\ndatasource db {\n'
                                f'  provider = "{provider}"\n  url = env("DATABASE_URL")\n}}\n'
                                "model Note {\n  id Int @id @default(autoincrement())\n}\n",
        "server.js": "const http=require('http');const {PrismaClient}=require('@prisma/client');const db=new PrismaClient();\n"
                     "http.createServer((q,r)=>db.$queryRawUnsafe('SELECT 1').then(()=>r.end('sample-ok'))"
                     ".catch(e=>{console.error(e);r.statusCode=500;r.end()})).listen(process.env.PORT||3000,'0.0.0.0')\n",
    }


def _repo(backend, frontend):
    """One repository holding a backend/ and a frontend/ app."""
    return {f"{folder}/{rel}": text for folder, files in (("backend", backend), ("frontend", frontend))
            for rel, text in files.items()}


# A Vite front end needs a config file (or a framework) for the scanner to recognise it.
VITE_FOLDER = {**VITE, "vite.config.js": "export default {}\n"}


def _make_backend_stale(d):
    _make_stale(d / "backend")


NPM = ("node:22-slim", "npm install --package-lock-only --no-audit --no-fund")
PNPM = ("node:22-slim", "corepack pnpm install --lockfile-only && rm -rf node_modules")
YARN = ("node:22-slim", "corepack yarn install --ignore-scripts && rm -rf node_modules")
BUN = ("oven/bun:1-slim", "bun install && rm -rf node_modules")

# name: (files, how to create the lockfile, change made after locking)
# A committed lockfile that installs cleanly, as a long-standing app has.
CRA_GOOD_LOCK = {**CRA, "package.json": json.dumps({**json.loads(CRA["package.json"]), "overrides": {"typescript": "4.9.5"}})}

SAMPLES = {
    "create-react-app": (CRA_GOOD_LOCK, ("node:22-slim", "npm install --no-audit --no-fund && rm -rf node_modules"), None),
    "create-react-app-broken-lockfile": (CRA, NPM, None),
    "create-react-app-no-lockfile": (CRA, None, None),
    "vite": (VITE, NPM, None),
    "vite-lock-without-linux": (VITE, NPM, _drop_linux_binaries),
    "vite-no-lockfile": (VITE, None, None),
    "next": ({"package.json": _pkg({"build": "next build", "start": "next start"},
                                   {"next": "15.1.3", "react": "19.0.0", "react-dom": "19.0.0"}),
              "app/layout.js": "export default function L({children}){return <html><body>{children}</body></html>}\n",
              "app/page.js": "export default function P(){return <h1>sample-ok</h1>}\n"}, NPM, None),
    "express-npm": (_express(), NPM, None),
    "express-stale-lockfile": (_express(), NPM, _make_stale),
    "express-pnpm": (_express(), PNPM, None),
    "express-yarn": (_express(), YARN, None),
    "express-bun": (_express(), BUN, None),
    "express-pnpm-stale-lockfile": (_express(), PNPM, _make_stale),
    "express-yarn-stale-lockfile": (_express(), YARN, _make_stale),
    "prisma-npm": (_prisma(), NPM, None),
    "prisma-pnpm": (_prisma(), PNPM, None),
    "prisma-yarn": (_prisma(), YARN, None),
    # Lockfiles in monorepo samples are made per folder.
    "monorepo-express-vite": (_repo(_express(), VITE_FOLDER), NPM, None),
    "monorepo-stale-backend-lockfile": (_repo(_express(), VITE_FOLDER), NPM, _make_backend_stale),
    "monorepo-fastapi-vite": (_repo({"requirements.txt": "fastapi\nuvicorn\n",
                                     "main.py": "from fastapi import FastAPI\napp=FastAPI()\n@app.get('/')\ndef r(): return 'sample-ok'\n"},
                                    VITE_FOLDER), NPM, None),
    "plain-node": ({"package.json": _pkg({"start": "node server.js"}), "server.js": SERVER}, NPM, None),
    "nitro": ({"package.json": _pkg({"build": "nitro build"}, {"nitropack": "2.10.4"}),
               "routes/index.ts": "export default defineEventHandler(()=>'sample-ok')\n"}, NPM, None),
    "fastapi": ({"requirements.txt": "fastapi\nuvicorn\n",
                 "main.py": "from fastapi import FastAPI\napp=FastAPI()\n@app.get('/')\ndef r(): return 'sample-ok'\n"}, None, None),
    "flask": ({"requirements.txt": "flask\n",
               "app.py": "from flask import Flask\napp=Flask(__name__)\n@app.get('/')\ndef r(): return 'sample-ok'\n"}, None, None),
    "django": ({"requirements.txt": "django\n", "site1/__init__.py": "",
                "site1/settings.py": "SECRET_KEY='sample'\nALLOWED_HOSTS=['*']\nROOT_URLCONF='site1.urls'\n",
                "site1/urls.py": "from django.http import HttpResponse\nfrom django.urls import path\nurlpatterns=[path('',lambda r: HttpResponse('sample-ok'))]\n",
                "site1/wsgi.py": "import os\nfrom django.core.wsgi import get_wsgi_application\nos.environ.setdefault('DJANGO_SETTINGS_MODULE','site1.settings')\napplication=get_wsgi_application()\n"}, None, None),
}


def _sh(*args, timeout=900):
    return subprocess.run(args, capture_output=True, text=True, timeout=timeout,
                          env={**os.environ, "DOCKER_BUILDKIT": "0"})  # the deploy builder is the classic one


class _FolderTools:
    """Stands in for SandboxTools: same calls, reading and writing a local folder."""

    root: Path

    def __init__(self, *args, **kwargs):
        pass

    def list_files(self, path="."):
        return [p.name for p in (self.root / path).iterdir()]

    def read_file(self, path, max_lines=500):
        return "".join((self.root / path).read_text(errors="replace").splitlines(keepends=True)[:max_lines])

    def write_file(self, path, content):
        (self.root / path).write_text(content)
        return True

    def run_command(self, command, timeout=60):
        return {"returncode": 0, "stdout": "", "stderr": ""}


@pytest.mark.parametrize("name", list(SAMPLES))
def test_sample_deploys_and_answers(name, tmp_path, monkeypatch):
    import agent.sandbox_tools
    from analyzer.repository_analyzer import RepositoryAnalyzer
    from deployment import DeploymentStore
    from deployment_services import AgentCloudDeploymentServices

    files, locker, mutate = SAMPLES[name]
    for rel, text in files.items():
        (tmp_path / rel).parent.mkdir(parents=True, exist_ok=True)
        (tmp_path / rel).write_text(text)
    if locker:
        image, command = locker
        for folder in sorted({p.parent for p in tmp_path.rglob("package.json")}):
            made = _sh("docker", "run", "--rm", "--user", f"{os.getuid()}:{os.getgid()}", "-e", "HOME=/tmp",
                       "-v", f"{folder}:/w", "-w", "/w", image, "sh", "-c", command)
            assert made.returncode == 0, made.stderr[-2000:]
    if mutate:
        mutate(tmp_path)

    class Client:
        base_url = "http://sandbox.invalid"

        def diff(self, _):
            return {"status": ""}

    logs = []
    _FolderTools.root = tmp_path
    monkeypatch.setattr(agent.sandbox_tools, "SandboxTools", _FolderTools)
    service = AgentCloudDeploymentServices(Client(), require_llm=False)
    monkeypatch.setattr(service, "_log", lambda _id, message, level="INFO": logs.append(message))
    monkeypatch.setattr(service, "_sandbox", lambda _d: "sbx-e2e")

    store = DeploymentStore()
    deployment = store.create({"name": name, "full_name": f"e2e/{name}"})
    analysis = RepositoryAnalyzer(tmp_path).analyze()
    deployment.analysis = analysis.model_dump() if hasattr(analysis, "model_dump") else analysis
    asyncio.run(service.verify_in_sandbox(deployment, {}))

    folders = [tmp_path / "backend", tmp_path / "frontend"] if name.startswith("monorepo") else [tmp_path]
    for folder in folders:
        assert (folder / "Dockerfile").is_file(), "\n".join(logs)
        _build_and_request(name, folder)


def _build_and_request(name, folder):
    dockerfile = folder / "Dockerfile"
    tag = f"agc-e2e-{name}-{folder.name}".lower().replace("_", "-")
    database = f"{tag}-db"
    try:
        built = _sh("docker", "build", "-t", tag, str(folder))
        assert built.returncode == 0, dockerfile.read_text() + (built.stdout + built.stderr)[-4000:]
        output = (built.stdout + built.stderr).splitlines()
        # The message the build printed, not the RUN line that contains its echo command.
        regenerated = any("[BUILD] " in line and "committed lockfile" in line and "echo" not in line for line in output)
        if name in ("create-react-app", "vite", "next", "express-npm", "express-bun"):
            assert not regenerated, "a working committed lockfile was thrown away"
        stale = name.endswith("stale-lockfile") or (name.endswith("stale-backend-lockfile") and folder.name == "backend")
        if name == "create-react-app-broken-lockfile" or stale:
            assert regenerated, "a lockfile that cannot install was not regenerated"
        if name in ("create-react-app", "vite"):
            assert "npm run build ||" not in dockerfile.read_text(), "a healthy lockfile was flagged"

        # The restrictions app containers run under.
        _sh("docker", "rm", "-f", tag, database)
        network = ["--network", "none"]
        if name.startswith("prisma"):
            # A throwaway database sharing a network with the app only, with no way out.
            _sh("docker", "run", "-d", "--name", database, "--network", "none",
                "-e", "POSTGRES_PASSWORD=sample", "postgres:16-alpine")
            for _ in range(60):
                if _sh("docker", "exec", database, "pg_isready", "-h", "127.0.0.1").returncode == 0:
                    break
                time.sleep(1)
            network = ["--network", f"container:{database}",
                       "-e", "DATABASE_URL=postgresql://postgres:sample@127.0.0.1:5432/postgres"]
        _sh("docker", "run", "-d", "--name", tag, *network, "--user", "10001:10001",
            "--cap-drop", "ALL", "--security-opt", "no-new-privileges:true", tag)
        port = next(l.split()[1] for l in dockerfile.read_text().splitlines() if l.startswith("EXPOSE "))
        url = f"http://127.0.0.1:{port}/"
        python = (folder / "requirements.txt").is_file()
        if "FROM nginx" in dockerfile.read_text():
            probe = ["wget", "-qO-", url]
        elif python:
            probe = ["python", "-c", f"import urllib.request as u;print(u.urlopen('{url}').read())"]
        else:
            runtime = "bun" if "FROM oven/bun:1-slim\n" in dockerfile.read_text() else "node"
            probe = [runtime, "-e", f"fetch('{url}').then(async r=>{{console.log(await r.text());process.exit(r.ok?0:1)}}).catch(()=>process.exit(1))"]
        for _ in range(30):
            got = _sh("docker", "exec", tag, *probe, timeout=30)
            if got.returncode == 0:
                break
            time.sleep(1)
        container_log = _sh("docker", "logs", tag)
        assert got.returncode == 0, (container_log.stdout + container_log.stderr)[-3000:]
        assert "sample-ok" in got.stdout, got.stdout[:500]
    finally:
        _sh("docker", "rm", "-f", tag, database)
        _sh("docker", "rmi", "-f", tag)
