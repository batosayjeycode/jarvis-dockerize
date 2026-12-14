# CLAUDE.md

This file provides guidance to Claude Code (claude.ai/code) when working with code in this repository.

## Overview

This is **jarvis-dockerize** — a local Docker Compose harness ("Sanctum") that assembles three independently-versioned Sociolla repos into one runnable stack for development:

- `backend/` — Sanctum API (Node.js/Express + TypeScript, RBAC backend), bitbucket `Sociolla/sanctum-api`, branch `uat`. See `backend/CLAUDE.md`.
- `frontend/` — Sanctum Web (Vue 3 + Vite), bitbucket `Sociolla/sanctum-web`, branch `uat`. See `frontend/CLAUDE.md`.
- `workers/` — RabbitMQ consumer scripts (plain Node.js, one subfolder per worker), bitbucket `Sociolla/workers`, branch `master`. See `workers/CLAUDE.md`.

Each subfolder has its **own `.git`** (they show as untracked in the root repo). Run git commands inside the subfolder for that service's history/branches; root-level git only tracks the harness (`Makefile`, `docker-compose.dev.yml`, `README.md`). For commands/architecture inside a service, that service's own `CLAUDE.md` is authoritative.

## Commands

```bash
./setup.sh             # first-time setup: clone the 3 repos, install deps, apply local overrides, start the stack (--no-start, --check-conflicts)
make sanctum           # pull latest uat/master into each service, reinstall deps, then docker-compose up --build
make sanctum-dev       # docker-compose up --build only, no branch pull (use while iterating locally)
make sanctum-new       # same as sanctum but with `docker compose` (v2 CLI)
make sanctum-new-dev   # same as sanctum-dev but with `docker compose` (v2 CLI)
```

`make sanctum`/`make sanctum-new` run `update-backend`, `update-frontend`, `update-workers-master`: these `git checkout` + `git pull` each subfolder onto its tracked branch (`uat` for backend/frontend, `master` for workers). For backend/workers they also `nvm use 22.23.4`, delete `node_modules`, then `npm install` plus `sociolla-core` and `metric-collector`; the frontend is only pulled (its deps are installed inside the Docker image). The backend/frontend branch defaults to `uat`; override with `GIT_BRANCH`, e.g. `make sanctum-new GIT_BRANCH=master` or `GIT_BRANCH=master ./setup.sh` (workers always use `master`). This switches you off any feature branch — prefer `make sanctum-dev` when you have local work. Requires `~/.nvm/nvm.sh`.

### Local URLs (docker-compose.dev.yml)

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
- After switching branches in `backend/`, restart the worker containers too — they run backend/worker code from the same mounts.

## Dependency changes

Install on the host and restart only the affected running containers — no rebuild (Makefile "Dependency changes" section):

- `make deps-backend` / `make deps-workers` — `npm install` with Node 22.23.4 on the host; `ARGS="install <pkg>"` / `ARGS="uninstall <pkg>"` to change a dependency. Restarts `backend` + `worker-export-data` / `worker-send-email` if running.
- `make deps-frontend` — runs `npm` inside the running `frontend` container (Node 16, Linux binaries) and restarts it; fails if the container isn't running.
- `make update-sociolla-core` — reinstalls `sociolla-core` and `metric-collector` in backend and workers.
- `make restart-backend` / `restart-workers` / `restart-frontend` — restart only.
- `make clean-old-volumes` (= `./setup.sh --clean-old-volumes`, also run by the full setup) — removes `backend`/`worker-send-email` containers still holding the old anonymous `/app/node_modules` volume, then those volumes. Never touches the frontend's volume, which is still needed.

Backend/workers native deps must ship Linux musl prebuilds (e.g. `bcrypt` does), since macOS-installed `node_modules` run in Alpine.

## Local-override files (from README setup)

Committed upstream files point at UAT/prod; each service keeps a `*-local` sibling whose contents must be applied to the real file for local runs. Don't commit these local adjustments back to the service repos:

- `backend/.env` ← adjust from `backend/.env-local`
- `workers/.env` ← adjust from `workers/.env-local`
- `frontend/config/default.env.js` ← `config/default-local.env.js`; `frontend/config/web.env.js` ← `config/web-local.env.js`; `frontend/package.json` ← `package-local.json`; `frontend/.dockerignore` ← `.dockerignore-local`
- `workers/send-email/index.js` ← `send-email/index-local-prod.js`: on `master` the local Mongo access is read-only, so Mongo insert/update calls must be disabled for send-email to run.

## Cross-cutting notes

- All services share the `sociolla-core` internal package (Logger, Redis, RabbitMq, Postgres clients, error classes) — see `backend/CLAUDE.md`'s "Internal packages" section.
- Node versions: backend and workers dev images use Node 22.23.4; the frontend dev image uses Node 16.14.2 (`NODE_FRONTEND` in the `Makefile` is declared but unused). The production `workers/Dockerfile` still uses Node 16 + phantomjs/chromium, and the production `frontend/Dockerfile` is just nginx serving a prebuilt `dist/`.
- Production Dockerfiles (`backend/Dockerfile`, `backend/DockerfileNginx`, `frontend/Dockerfile`, `workers/Dockerfile`) pull from a private ECR (`AWS_ACCOUNT_ID.dkr.ecr.ap-southeast-1.amazonaws.com/...`) and won't build locally; only `Dockerfile.dev` variants are used by compose.
- `*-deployment.yml` files (per service, and per worker folder under `workers/`) are Kubernetes manifests for dev/staging/prod, not used locally.
