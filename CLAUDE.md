# CLAUDE.md

This file provides guidance to Claude Code (claude.ai/code) when working with code in this repository.

## Overview

This is **jarvis-dockerize** — a local Docker Compose harness ("Sanctum") that assembles three independently-versioned Sociolla repos into one runnable stack for development:

- `backend/` — Sanctum API (Node.js/Express + TypeScript, RBAC backend), bitbucket `Sociolla/sanctum-api`, branch `uat`. See `backend/CLAUDE.md`.
- `frontend/` — Sanctum Web (Vue 3 + Vite), bitbucket `Sociolla/sanctum-web`, branch `uat`. See `frontend/CLAUDE.md`.
- `workers/` — RabbitMQ consumer scripts (plain Node.js, one subfolder per worker), bitbucket `Sociolla/workers`, branch `master`. See `workers/CLAUDE.md`.

Each subfolder has its **own `.git`**. Run git commands inside the subfolder for that service's history/branches. Root-level git only tracks the harness: `Makefile`, `docker-compose.dev.yml`, `setup.sh`, `README.md`, `CLAUDE.md`, `.claude/` (the root `.env` holding the chosen host ports is ignored), and, inside the subfolders, only `Dockerfile.dev`, `CLAUDE.md`, `.env-local` and the `*-local` reference files. The root `.gitignore` whitelists exactly those; add a `!/path` rule there to track another subfolder file. For commands/architecture inside a service, that service's own `CLAUDE.md` is authoritative.

`README.md` (English) is the user-facing setup guide: Quick Start with `setup.sh`, Makefile commands, dependency changes, and the manual setup steps. Keep it, `setup.sh`, and this file consistent when changing the setup.

## Commands

```bash
./setup.sh                      # full setup: clone the 3 repos, pull + install deps, apply local overrides, pull images, start the stack
./setup.sh --no-start           # same, without starting the containers
./setup.sh --check-conflicts    # only check that sanctum_* container names and host ports are free
./setup.sh --clean-old-volumes  # only remove old node_modules volumes (= make clean-old-volumes)
make sanctum                    # pull latest uat/master into each service, reinstall deps, then docker-compose up --build
make sanctum-dev                # docker-compose up --build only, no branch pull (use while iterating locally)
make sanctum-new                # same as sanctum but with `docker compose` (v2 CLI)
make sanctum-new-dev            # same as sanctum-dev but with `docker compose` (v2 CLI)
```

`make sanctum`/`make sanctum-new` run `update-backend`, `update-frontend`, `update-workers-master`: these `git checkout` + `git pull` each subfolder onto its tracked branch (`uat` for backend/frontend, `master` for workers). For backend/workers they also `nvm use 22.23.4`, delete `node_modules`, then `npm install` plus `sociolla-core` and `metric-collector`; the frontend is only pulled (its deps are installed inside the Docker image). The backend/frontend branch defaults to `uat`; override with `GIT_BRANCH`, e.g. `make sanctum-new GIT_BRANCH=master` or `GIT_BRANCH=master ./setup.sh` (workers always use `master`). This switches you off any feature branch — prefer `make sanctum-dev` when you have local work. Requires `~/.nvm/nvm.sh`.

`setup.sh` vs `make sanctum`: `setup.sh` runs the same `make update-*` targets, but stashes the local Docker edits in `frontend/` and `workers/` around `git pull` and re-applies the overrides afterwards; `make sanctum` does not, so its pull stops if upstream changed those files. `setup.sh` is idempotent (skips clones that exist, re-applies overrides only when they differ), installs Node 22.23.4 and 16.14.2 via nvm if missing, and only stops for input to create `backend/.env` / `workers/.env` (secrets, not in any repo) and to confirm replacing `workers/send-email/index.js`. Container names (`sanctum_*`) are fixed in `docker-compose.dev.yml`; `setup.sh` only warns about name conflicts. Host ports are variables (`SANCTUM_FRONTEND_PORT`, `SANCTUM_BACKEND_PORT`, `SANCTUM_RABBITMQ_UI_PORT`) read from the gitignored root `.env`: when a port is in use, `setup.sh` picks the next free one (up to +100), saves it to `.env`, and writes that backend port into the frontend config. Precedence: env var > `.env` > default. Once chosen, a port stays in `.env` until edited. `--check-conflicts` only reports and never writes `.env`.

Bitbucket SSH moved to `ssh.bitbucket.org` (`bitbucket.org` no longer accepts SSH). `setup.sh` and the README clone from `git@ssh.bitbucket.org:Sociolla/...`, and `setup.sh` rewrites an existing clone's `origin` if it still points at `git@bitbucket.org:`. Private npm deps still reference the old host (e.g. `logger` via `sociolla-core`'s `prepare`-triggered nested install), so the Makefile exports `GIT_CONFIG_COUNT`/`GIT_CONFIG_KEY_n`/`GIT_CONFIG_VALUE_n` `insteadOf` rewrites to `ssh.bitbucket.org` for all its recipes (Git ≥ 2.31); `~/.gitconfig` is untouched.

### Local URLs (docker-compose.dev.yml, default host ports)

| Service | Container port | Host port |
|---|---|---|
| frontend | 8080 | 8084 |
| backend | 7001 | 7002 |
| rabbitmq management UI | 15672 | 15674 (login `guest`/`guest`) |

## How the dev stack is wired

- **backend** (`backend/Dockerfile.dev`, `node:22.23.4-alpine`): runs `nodemon ./src/server.ts`. `./backend` (including the **host's** `node_modules`) is bind-mounted at `/app`; the image does not install deps, so they must be installed on the host with Node 22 first (`setup.sh` and the `make sanctum` targets do this). Dependency changes need no rebuild — see Dependency changes below.
- **worker-export-data**: same backend image, but mounts `./backend` at `/usr/src/app` (including host `node_modules`) and runs `src/workers/export-data/index.ts` via nodemon + ts-node.
- **worker-send-email** (`workers/Dockerfile.dev`, Node 22): bind-mounts `./workers` (including host `node_modules`) at `/app`; runs **only** `send-email/index.js` — other worker folders are not started locally.
- **frontend** (`frontend/Dockerfile.dev`, `node:16.14.2-alpine`): runs `npm install` inside the image and `npm run serve` (Vite); `/app/node_modules` is an anonymous volume. Don't use host `node_modules` here — Vite's esbuild/rollup binaries are platform-specific, so a macOS install won't run in Alpine.
- Networks: `redis`/`rabbitmq` are only on `internal-net` (not exposed except the RabbitMQ UI); `backend` bridges `internal-net` and `public-net`; `frontend` is only on `public-net`. Services get `REDIS_HOST=redis`, `RABBITMQ_HOST=rabbitmq`.
- After switching branches in `backend/`, restart `worker-export-data` too — it runs the backend code. `worker-send-email` runs `workers/` code and is unaffected.

## Dependency changes

Install on the host and restart only the affected running containers — no rebuild (Makefile "Dependency changes" section):

- `make deps-backend` / `make deps-workers` — `npm install` with Node 22.23.4 on the host; `ARGS="install <pkg>"` / `ARGS="uninstall <pkg>"` to change a dependency. Restarts `backend` + `worker-export-data` / `worker-send-email` if running.
- `make deps-frontend` — runs `npm` inside the running `frontend` container (Node 16, Linux binaries) and restarts it; fails if the container isn't running.
- `make update-sociolla-core` — reinstalls `sociolla-core` and `metric-collector` in backend and workers.
- `make restart-backend` / `restart-workers` / `restart-frontend` — restart only.
- `make clean-old-volumes` (= `./setup.sh --clean-old-volumes`, also run by the full setup) — removes `backend`/`worker-send-email` containers still holding the old anonymous `/app/node_modules` volume, then those volumes. Never touches the frontend's volume, which is still needed.

Backend/workers native deps must ship Linux musl prebuilds (e.g. `bcrypt` does), since macOS-installed `node_modules` run in Alpine.

## Local-override files (README manual setup steps 6–8)

Committed upstream files point at UAT/prod; each service keeps a `*-local` sibling describing what to change in the real file for local runs. Don't commit these local adjustments back to the service repos. What `setup.sh` does for each:

- `backend/.env` ← UAT `.env` adjusted per `backend/.env-local` — **manual**; `setup.sh` waits until the file exists.
- `workers/.env` ← UAT `.env` adjusted per `workers/.env-local` — **manual**, same.
- `frontend/config/default.env.js` ← `config/default-local.env.js` — automatic: `const ENV = ENV_LOCAL;` and ``MS_SANCTUM_API_URL = `http://localhost:7002`;`` inside `if (ENV === "local")`.
- `frontend/config/web.env.js` ← `config/web-local.env.js` — automatic: inserts ``} else if (true) { MS_SANCTUM_API_URL = `http://localhost:7002`;`` before the UAT `} else {` of `if (NODE_ENV === "production")`; production/UAT branches untouched.
- `frontend/package.json` ← `package-local.json` — automatic: deep-merges `package-local.json` (currently only `scripts.serve = "vite --port 8080 --host 0.0.0.0"`), rewriting only on change.
- `frontend/.dockerignore` ← `.dockerignore-local` — automatic: removes the `package.json` / `package-lock.json` lines (`Dockerfile.dev` copies them).
- `workers/send-email/index.js` ← `send-email/index-local-prod.js` — on `master` the local Mongo access is read-only, so Mongo insert/update calls must be disabled. `setup.sh` detects uncommented Mongo writes and offers to copy `index-local-prod.js` over it (backup `index.js.orig`); otherwise edit by hand.

If an upstream file doesn't have the expected layout, `setup.sh` stops with an error (frontend `web.env.js`/`package.json`) or warns (`default.env.js`) rather than guessing.

## Cross-cutting notes

- All services share the `sociolla-core` internal package (Logger, Redis, RabbitMq, Postgres clients, error classes) — see `backend/CLAUDE.md`'s "Internal packages" section.
- Node versions: backend and workers dev images use Node 22.23.4; the frontend dev image uses Node 16.14.2 (`NODE_FRONTEND`; host Node 16 is only used by `setup.sh`, frontend `npm` runs in the container). To bump a version, change it in the `Makefile`, `setup.sh` and the matching `Dockerfile.dev` files together. The production `workers/Dockerfile` still uses Node 16 + phantomjs/chromium, and the production `frontend/Dockerfile` is just nginx serving a prebuilt `dist/`.
- Production Dockerfiles (`backend/Dockerfile`, `backend/DockerfileNginx`, `frontend/Dockerfile`, `workers/Dockerfile`) pull from a private ECR (`AWS_ACCOUNT_ID.dkr.ecr.ap-southeast-1.amazonaws.com/...`) and won't build locally; only `Dockerfile.dev` variants are used by compose.
- `*-deployment.yml` files (per service, and per worker folder under `workers/`) are Kubernetes manifests for dev/staging/prod, not used locally.
