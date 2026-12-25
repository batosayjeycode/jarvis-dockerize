# CLAUDE.md

This file provides guidance to Claude Code (claude.ai/code) when working with code in this repository.

## Overview

This is a Docker-compose monorepo that wires together two separate Bitbucket repos:

- **`backend/`** — `jarvis-api` (Node.js 22 / Express) — analytics API
- **`frontend/`** — `jarvis-web` (Node.js 16 / Vue 2) — admin dashboard
- **`jarvis-web-v3/`** (optional, no repository yet; only its `Dockerfile.dev` is tracked here) — Vue 3 + TypeScript rebuild of the dashboard (Node.js 26)

Each directory has its own `CLAUDE.md` with detailed architecture notes. This root CLAUDE.md covers the cross-cutting Docker/Makefile setup only.

Supporting services (Redis, RabbitMQ) run as Docker containers and are only reachable on the internal Docker network (`internal-net`).

## Development Commands

```bash
# Full start: pull latest code, reinstall node_modules, then build & start containers
make jarvis          # old Docker CLI (docker-compose)
make jarvis-new      # new Docker CLI (docker compose)

# Fast start: skip git pull / npm install, just (re)build containers
make jarvis-dev      # old Docker CLI
make jarvis-new-dev  # new Docker CLI
make jarvis-v3-dev   # also start jarvis-web-v3 (Compose profile "v3")
```

Use `make jarvis-dev` / `make jarvis-new-dev` during day-to-day development when dependencies haven't changed.

Dependency changes need no rebuild: `node_modules` is installed on the host and bind-mounted into every container (no anonymous `node_modules` volumes). Install on the host with the right Node.js version, then restart only the affected running containers:

```bash
make deps-backend                          # npm install, then restart backend + workers
make deps-backend ARGS="install lodash"    # add or upgrade a library (also: ARGS="uninstall lodash")
make deps-frontend [ARGS="..."]            # same for the frontend
make update-sociolla-core                  # update sociolla-core and metric-collector to their latest commit
make restart-backend / restart-frontend    # restart only
make deps-frontend-v3 / restart-frontend-v3  # same for jarvis-web-v3
make clean-old-volumes                     # one-time: remove old anonymous node_modules volumes (run before the first start after updating)
```

## Service Ports

| Service | Host port | Container port |
|---|---|---|
| Frontend (Vue dev server) | 8083 | 8081 |
| Frontend v3 (Vite dev server, profile `v3`) | 8086 | 8086 |
| Backend (Express API) | 8990 | 8989 |
| RabbitMQ management UI | 15673 | 15672 |
| Redis | internal only | 6379 |

RabbitMQ default credentials: `guest` / `guest`.

These are the defaults. Container names (`${JARVIS_CONTAINER_PREFIX:-jarvis}_*`) and host ports (`JARVIS_FRONTEND_PORT`, `JARVIS_BACKEND_PORT`, `JARVIS_RABBITMQ_UI_PORT`, `JARVIS_FRONTEND_V3_PORT`) can be overridden in the git-ignored root `.env`. `./setup.sh --check-conflicts` detects clashes with other containers or processes and writes free values there.

## Docker Compose Services (`docker-compose.dev.yml`)

| Service | Description |
|---|---|
| `backend` | Express API; hot-reload via nodemon |
| `worker-export-data` | RabbitMQ consumer for data exports (`app/workers/export-data-jarvis/`) |
| `task-trigger-schedule-job` | Cron-style scheduled job trigger (`app/tasks/trigger-scheduled-jobs/`) |
| `frontend` | Vue dev server with HMR |
| `frontend-v3` | Vite dev server for `jarvis-web-v3`; profile `v3` only. Its Linux `node_modules` lives in a named volume (native Vite binaries) and is reinstalled on start when `package-lock.json` changed |
| `redis` | `redis:6`; internal network only |
| `rabbitmq` | `rabbitmq:3-management`; internal network only |

When switching git branches inside `backend/`, restart the worker and task containers so they pick up the new code.

## Initial Setup

The `backend/` and `frontend/` directories are populated by cloning separate Bitbucket repos and syncing them in:

```bash
# Backend source
git clone git@ssh.bitbucket.org:Sociolla/jarvis-api.git backend-temp
rsync -av backend-temp/ backend/ && rm -rf backend-temp

# Frontend source
git clone git@ssh.bitbucket.org:Sociolla/jarvis-web.git frontend-temp
rsync -av frontend-temp/ frontend/ && rm -rf frontend-temp
```

Both sub-repos default to the `uat` branch; set `GIT_BRANCH` (e.g. `make jarvis-new GIT_BRANCH=master`, `GIT_BRANCH=master ./setup.sh`, or `export GIT_BRANCH=master`) to use another. Create `.env` in `backend/` (copy from `.env-local`) and verify `frontend/config/default.env.js` before starting containers.

## Node Version Requirements

- Backend: **v22.23.4** (managed via NVM)
- Frontend: **v16.14.2** (managed via NVM)
- jarvis-web-v3: **v26.15.1**, from `jarvis-web-v3/.nvmrc`; `npm run verify:node-pin` checks it against `package.json` and `Dockerfile.dev`

The Makefile switches NVM versions automatically when running `make jarvis` / `make jarvis-new`.

<!-- rtk-instructions v2 -->
# RTK (Rust Token Killer) - Token-Optimized Commands

## Golden Rule

**Always prefix commands with `rtk`**. If RTK has a dedicated filter, it uses it. If not, it passes through unchanged. This means RTK is always safe to use.

**Important**: Even in command chains with `&&`, use `rtk`:
```bash
# ❌ Wrong
git add . && git commit -m "msg" && git push

# ✅ Correct
rtk git add . && rtk git commit -m "msg" && rtk git push
```

## RTK Commands by Workflow

### Build & Compile (80-90% savings)
```bash
rtk cargo build         # Cargo build output
rtk cargo check         # Cargo check output
rtk cargo clippy        # Clippy warnings grouped by file (80%)
rtk tsc                 # TypeScript errors grouped by file/code (83%)
rtk lint                # ESLint/Biome violations grouped (84%)
rtk prettier --check    # Files needing format only (70%)
rtk next build          # Next.js build with route metrics (87%)
```

### Test (60-99% savings)
```bash
rtk cargo test          # Cargo test failures only (90%)
rtk go test             # Go test failures only (90%)
rtk jest                # Jest failures only (99.5%)
rtk vitest              # Vitest failures only (99.5%)
rtk playwright test     # Playwright failures only (94%)
rtk pytest              # Python test failures only (90%)
rtk rake test           # Ruby test failures only (90%)
rtk rspec               # RSpec test failures only (60%)
rtk test <cmd>          # Generic test wrapper - failures only
```

### Git (59-80% savings)
```bash
rtk git status          # Compact status
rtk git log             # Compact log (works with all git flags)
rtk git diff            # Compact diff (80%)
rtk git show            # Compact show (80%)
rtk git add             # Ultra-compact confirmations (59%)
rtk git commit          # Ultra-compact confirmations (59%)
rtk git push            # Ultra-compact confirmations
rtk git pull            # Ultra-compact confirmations
rtk git branch          # Compact branch list
rtk git fetch           # Compact fetch
rtk git stash           # Compact stash
rtk git worktree        # Compact worktree
```

Note: Git passthrough works for ALL subcommands, even those not explicitly listed.

### GitHub (26-87% savings)
```bash
rtk gh pr view <num>    # Compact PR view (87%)
rtk gh pr checks        # Compact PR checks (79%)
rtk gh run list         # Compact workflow runs (82%)
rtk gh issue list       # Compact issue list (80%)
rtk gh api              # Compact API responses (26%)
```

### JavaScript/TypeScript Tooling (70-90% savings)
```bash
rtk pnpm list           # Compact dependency tree (70%)
rtk pnpm outdated       # Compact outdated packages (80%)
rtk pnpm install        # Compact install output (90%)
rtk npm run <script>    # Compact npm script output
rtk npx <cmd>           # Compact npx command output
rtk prisma              # Prisma without ASCII art (88%)
rtk uv run <cmd>        # Compact uv project command output
```

### Files & Search (60-75% savings)
```bash
rtk ls <path>           # Tree format, compact (65%)
rtk read <file>         # Code reading with filtering (60%)
rtk grep <pattern>      # Search grouped by file (75%). Format flags (-c, -l, -L, -o, -Z) run raw.
rtk find <pattern>      # Find grouped by directory (70%)
```

### Analysis & Debug (70-90% savings)
```bash
rtk err <cmd>           # Filter errors only from any command
rtk log <file>          # Deduplicated logs with counts
rtk json <file>         # JSON structure without values
rtk deps                # Dependency overview
rtk env                 # Environment variables compact
rtk summary <cmd>       # Smart summary of command output
rtk diff                # Ultra-compact diffs
```

### Infrastructure (85% savings)
```bash
rtk docker ps           # Compact container list
rtk docker images       # Compact image list
rtk docker logs <c>     # Deduplicated logs
rtk kubectl get         # Compact resource list
rtk kubectl logs        # Deduplicated pod logs
```

### Network (65-70% savings)
```bash
rtk curl <url>          # Compact HTTP responses (70%)
rtk wget <url>          # Compact download output (65%)
```

### Meta Commands
```bash
rtk gain                # View token savings statistics
rtk gain --history      # View command history with savings
rtk discover            # Analyze Claude Code sessions for missed RTK usage
rtk proxy <cmd>         # Run command without filtering (for debugging)
rtk init                # Add RTK instructions to CLAUDE.md
rtk init --global       # Add RTK to ~/.claude/CLAUDE.md
```

## Token Savings Overview

| Category | Commands | Typical Savings |
|----------|----------|-----------------|
| Tests | vitest, playwright, cargo test | 90-99% |
| Build | next, tsc, lint, prettier | 70-87% |
| Git | status, log, diff, add, commit | 59-80% |
| GitHub | gh pr, gh run, gh issue | 26-87% |
| Package Managers | pnpm, npm, npx | 70-90% |
| Files | ls, read, grep, find | 60-75% |
| Infrastructure | docker, kubectl | 85% |
| Network | curl, wget | 65-70% |

Overall average: **60-90% token reduction** on common development operations.
<!-- /rtk-instructions -->