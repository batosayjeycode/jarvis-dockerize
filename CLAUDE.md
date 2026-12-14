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
make uat          # pull latest uat/master into each service, reinstall deps, then docker-compose up --build
make uat-dev      # docker-compose up --build only, no branch pull (use while iterating locally)
make uat-new      # same as uat but with `docker compose` (v2 CLI)
make uat-new-dev  # same as uat-dev but with `docker compose` (v2 CLI)
```

`make uat`/`make uat-new` run `update-backend-uat`, `update-frontend-uat`, `update-workers-master`: these `git checkout` + `git pull` each subfolder onto its tracked branch, and for backend/workers `nvm use 22.15.1`, delete `node_modules` (backend also deletes `package-lock.json`), then `npm install` plus `sociolla-core` and `metric-collector`. This switches you off any feature branch and rewrites lockfiles — prefer `make uat-dev` when you have local work. Requires `~/.nvm/nvm.sh`.

The README's `make master` / `make master-new` targets and its ports (8084/7002/15674) are stale — they don't exist in the `Makefile`/compose file.

The `/jira-prep <JIRA_ID|URL>` project command (`.claude/commands/jira-prep.md`) checks out `uat`, pulls, and creates/switches to `users/andy/<JIRA_ID>-uat` in both `backend/` and `frontend/`.

### Local URLs (docker-compose.dev.yml)

| Service | Container port | Host port |
|---|---|---|
| frontend | 8080 | 8086 |
| backend | 7001 | 7006 |
| rabbitmq management UI | 15672 | 15676 (login `guest`/`guest`) |

## How the dev stack is wired

- **backend** (`backend/Dockerfile.dev`, `node:22.15.1-alpine`): runs `nodemon ./src/server.ts`. The image `COPY`s the **host's** `backend/node_modules` (it does not `npm install`), so deps must be installed on the host with Node 22 first (the `make uat` targets do this). `/app/node_modules` is an anonymous volume, so after changing deps rebuild — and if the old modules persist, recreate volumes (`docker compose -f docker-compose.dev.yml up --build -V`).
- **worker-export-data**: same backend image, but mounts `./backend` at `/usr/src/app` (including host `node_modules`) and runs `src/workers/export-data/index.ts` via nodemon + ts-node.
- **worker-send-email** (`workers/Dockerfile.dev`, Node 22): same host-`node_modules` copy pattern; runs **only** `send-email/index.js` — other worker folders are not started locally.
- **frontend** (`frontend/Dockerfile.dev`, `node:16.14.2-alpine`): runs `npm install` inside the image and `npm run serve`; don't copy host `node_modules`.
- Networks: `redis`/`rabbitmq` are only on `internal-net` (not exposed except the RabbitMQ UI); `backend` bridges `internal-net` and `public-net`; `frontend` is only on `public-net`. Services get `REDIS_HOST=redis`, `RABBITMQ_HOST=rabbitmq`.
- After switching branches in `backend/`, restart the worker containers too — they run backend/worker code from the same mounts.

## Local-override files (from README setup)

Committed upstream files point at UAT/prod; each service keeps a `*-local` sibling whose contents must be applied to the real file for local runs. Don't commit these local adjustments back to the service repos:

- `backend/.env` ← adjust from `backend/.env-local`
- `workers/.env` ← adjust from `workers/.env-local`
- `frontend/config/default.env.js` ← `config/default-local.env.js`; `frontend/config/web.env.js` ← `config/web-local.env.js`; `frontend/package.json` ← `package-local.json`; `frontend/.dockerignore` ← `.dockerignore-local`
- `workers/send-email/index.js` ← `send-email/index-local-prod.js`: on `master` the local Mongo access is read-only, so Mongo insert/update calls must be disabled for send-email to run.

## Cross-cutting notes

- All services share the `sociolla-core` internal package (Logger, Redis, RabbitMq, Postgres clients, error classes) — see `backend/CLAUDE.md`'s "Internal packages" section.
- Node versions: backend and workers dev images use Node 22.15.1; the frontend dev image uses Node 16.14.2 (`NODE_FRONTEND` in the `Makefile` is declared but unused). The production `workers/Dockerfile` still uses Node 16 + phantomjs/chromium, and the production `frontend/Dockerfile` is just nginx serving a prebuilt `dist/`.
- Production Dockerfiles (`backend/Dockerfile`, `backend/DockerfileNginx`, `frontend/Dockerfile`, `workers/Dockerfile`) pull from a private ECR (`AWS_ACCOUNT_ID.dkr.ecr.ap-southeast-1.amazonaws.com/...`) and won't build locally; only `Dockerfile.dev` variants are used by compose.
- `*-deployment.yml` files (per service, and per worker folder under `workers/`) are Kubernetes manifests for dev/staging/prod, not used locally.
