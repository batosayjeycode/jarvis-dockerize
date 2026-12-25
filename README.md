# 📘 Project Setup for Dockerize Jarvis Web

## 🚀 Project Overview

This project consists of **3 main services**:

- **Backend** → Node.js Express (Node.js 22.23.4)
- **Frontend** → Vue.js 2 (Node.js 16.14.2)
- **Worker** → RabbitMQ consumer inside the backend folder

Additional internal services:

- **Redis** (cache & queue)
- **RabbitMQ** (message broker)

---

## 📂 Folder Structure

```

project-root/
├── backend/ # repo backend (bitbucket branch uat by default)
├── frontend/ # repo frontend (bitbucket branch uat by default)
├── review-dashboard/ # local web app for parallel PR reviews
├── docker-compose.dev.yml # development config
├── Makefile # shortcut command
├── setup.sh # automated setup script
└── README.md

```

---

## ⚡ Quick Setup

After cloning this repository (see step 2 of the [Recommended Workflow](#-recommended-workflow)), run:

```bash
./setup.sh
```

The script automates the steps in the Recommended Workflow below. It checks the prerequisites, installs the required Node.js versions with NVM, clones `jarvis-api` and `jarvis-web`, and checks out the `uat` branch (or the branch in `GIT_BRANCH`, e.g. `GIT_BRANCH=master ./setup.sh`). It then installs the dependencies with `make update-backend` and `make update-frontend`, pulls the Docker images, and starts the containers with `make jarvis-new-dev` (or `make jarvis-dev` for older Docker versions).

It pauses for the one step that must be done manually: creating `backend/.env`. It also sets `const ENV = ENV_LOCAL;` in `frontend/config/default.env.js` and points `MS_JARVIS_API_URL` in its `ENV_LOCAL` block to the backend container (`http://localhost:8990` by default). The UAT values in that file are not changed. If `frontend/vue.config.js` has no `devServer` block yet, the script adds the one from step 7 automatically, using the frontend port in use. An existing `devServer` block is never changed. Before `make update-frontend` pulls the latest code, the script stashes these local edits and restores them afterwards, so they never block the pull. If upstream changes conflict with them, the script applies the Docker settings to the new upstream files and keeps your previous edits in the frontend Git stash. To install everything without starting the containers, run `./setup.sh --no-start`.

Before starting the containers, the script checks whether the container names or host ports in `docker-compose.dev.yml` are already used by another container or process. If they are, it picks free ones and saves them to a local `.env` file in the root folder, which Docker Compose reads automatically. This file is git-ignored, so the change only affects your machine. To run only this check, use `./setup.sh --check-conflicts`. If the backend port changes, the script updates `MS_JARVIS_API_URL` to match. If the frontend port changes and `frontend/vue.config.js` already has a `devServer` block, update its `webSocketURL` manually; the script tells you when this is needed. The script is safe to re-run, because steps that are already done are skipped.

If you set up the project before `node_modules` was bind-mounted from the host, the script also removes the old anonymous `node_modules` volumes of the `backend` and `frontend` containers. It removes those two containers first (they are recreated when the stack starts). Redis and RabbitMQ data are not affected. To remove them without running the full setup, run `make clean-old-volumes` before you start the stack.

---

## 🐳 Docker Compose

### Development Mode

Runs the backend, frontend, and worker with **hot reload** (volumes are mounted from the host).

```bash
make jarvis-new
```

For older Docker versions that use the `docker-compose` command, run `make jarvis` instead.

Access:

- Frontend → [http://localhost:8083](http://localhost:8083)
- Backend → [http://localhost:8990](http://localhost:8990)
- RabbitMQ → [http://localhost:15673](http://localhost:15673)

### Vue 3 app (optional)

If the `jarvis-web-v3/` folder exists, the Vue 3 rebuild can run next to the legacy frontend:

```bash
make jarvis-v3-dev    # the legacy stack plus jarvis-web-v3 → http://localhost:8086
```

The `frontend-v3` service is in the `v3` Compose profile, so `make jarvis-dev` and `make jarvis-new-dev` never start it, and a checkout without `jarvis-web-v3/` works unchanged. It uses Node.js **26.15.1** (from `jarvis-web-v3/.nvmrc`). Unlike the other services, it keeps its own Linux `node_modules` in a Docker volume, because Vite 8 ships platform-specific native binaries. The container reinstalls it on start whenever `package-lock.json` has changed. Change the host port with `JARVIS_FRONTEND_V3_PORT` in the root `.env`.

## 📜 Makefile Commands

| Command                | Description                                                                                                                                                             |
| ---------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `make update-backend`  | Checks out and pulls the `uat` branch (or `GIT_BRANCH`) in `backend/`, switches to Node.js 22.23.4, removes `node_modules` and `package-lock.json`, and runs `npm install` (including `sociolla-core` and `metric-collector`) |
| `make update-frontend` | Checks out and pulls the `uat` branch (or `GIT_BRANCH`) in `frontend/`, switches to Node.js 16.14.2, removes `node_modules`, and runs `npm install`                                      |
| `make jarvis`          | Runs `update-backend` and `update-frontend`, then builds and starts the containers with `docker-compose` (older Docker versions)                                        |
| `make jarvis-new`      | Same as above, using `docker compose` (newer Docker versions)                                                                                                           |
| `make jarvis-dev`      | Builds and starts the containers with `docker-compose`, without updating the code or dependencies (older Docker versions)                                              |
| `make jarvis-new-dev`  | Same as above, using `docker compose` (newer Docker versions)                                                                                                           |
| `make clean-old-volumes` | Removes the old anonymous `node_modules` volumes of `backend` and `frontend` from before `node_modules` was bind-mounted. Run it before the first start after updating. |
| `make review-dashboard` | Starts the local PR review dashboard at http://localhost:4747. See [review-dashboard/README.md](review-dashboard/README.md). |

All commands use the `uat` branch by default. To use another branch, set `GIT_BRANCH`, e.g. `make jarvis-new GIT_BRANCH=master`. For dependency commands (`deps-backend`, `deps-frontend`, `update-sociolla-core`, `restart-backend`, `restart-frontend`), see [Dependency Changes](#-dependency-changes).

> Note: Because `make update-backend` deletes `package-lock.json` before installing, `backend/package-lock.json` usually shows as modified in Git after `make jarvis` or `make jarvis-new`. Do not commit it as part of feature work.

### Renamed Commands

The old branch-specific commands were removed. Use these instead:

| Old command                                  | New command                                   |
| -------------------------------------------- | --------------------------------------------- |
| `make uat` / `make master`                   | `make jarvis` / `make jarvis GIT_BRANCH=master` |
| `make uat-new` / `make master-new`           | `make jarvis-new` / `make jarvis-new GIT_BRANCH=master` |
| `make dev-uat` / `make dev-master` / `make dev-now` | `make jarvis-dev`                      |
| `make dev-uat-new` / `make dev-master-new`   | `make jarvis-new-dev`                         |
| `make update-backend-uat` / `make update-backend-master` | `make update-backend` (with `GIT_BRANCH` for master) |
| `make update-frontend-uat` / `make update-frontend-master` | `make update-frontend` (with `GIT_BRANCH` for master) |

`make dev-uat` and `make dev-master` used to check out and pull the branch before starting. `make jarvis-dev` does not touch Git; switch branches in `backend/` and `frontend/` yourself.

---

## 📦 Dependency Changes

`node_modules` is installed on the host and bind-mounted into every container, so dependency changes need no rebuild and no restart of the whole environment. Install on the host, then restart only the affected containers. The commands below do both: they use the correct Node.js version, and they restart only the containers that are running.

| Task                                         | Command                                     |
| -------------------------------------------- | ------------------------------------------- |
| Install after `package.json` changed (e.g. after a pull) | `make deps-backend` / `make deps-frontend`  |
| Add or upgrade a library                     | `make deps-backend ARGS="install lodash"`   |
| Remove a library                             | `make deps-backend ARGS="uninstall lodash"` |
| Update `sociolla-core` and `metric-collector` to their latest commit | `make update-sociolla-core`                 |
| Restart only (after running `npm` yourself)  | `make restart-backend` / `make restart-frontend` |
| Same, for the Vue 3 app                      | `make deps-frontend-v3 [ARGS="..."]` / `make restart-frontend-v3` |

`ARGS` works the same way with `make deps-frontend`. Backend changes restart `backend`, `worker-export-data`, and `task-trigger-schedule-job`; frontend changes restart `frontend`. These commands use `docker compose` when it is available and fall back to `docker-compose` otherwise, and they can be run from any folder with `make -C <project-root> ...`.

> Note: Because the host's `node_modules` is used inside the Linux containers, a dependency with native (compiled) code built on macOS will not work in the containers. The current dependencies have none.

---

## 🛠 Logs & Debugging

Open the RabbitMQ management UI at [http://localhost:15673](http://localhost:15673)
(default login: `guest` / `guest`).

---

## ✅ Recommended Workflow

1. Install Node.js, NVM (Node Version Manager), Docker, and Git on your local machine. Check the installed versions:

   ```bash
   node -v
   nvm -v
   docker -v
   git -v
   ```

   → Make sure Node.js, NVM (Node Version Manager), Docker, and Git are installed locally.

   NVM (Node Version Manager) lets you switch to the Node.js version you need.
   NVM installation guide: https://wi-ki.sociolla.info/nodejs-version-upgrade-complete-guide/how-to-install-nvm-and-node.html (requires the Sociolla Prod VPN)

2. Run:

   ```bash
   git clone git@github.com:batosayjeycode/jarvis-dockerize.git
   cd jarvis-dockerize
   git checkout feature/dockerize
   ```

   → This clones this repository, moves into the cloned folder, and checks out the `feature/dockerize` branch.

3. Run:

   ```bash
   git clone git@ssh.bitbucket.org:Sociolla/jarvis-api.git backend-temp
   rsync -av backend-temp/ backend/
   rm -rf backend-temp
   ```

   → This clones the `jarvis-api` repository and overwrites the contents of the `backend` folder with it.

4. Run:

   ```bash
   git clone git@ssh.bitbucket.org:Sociolla/jarvis-web.git frontend-temp
   rsync -av frontend-temp/ frontend/
   rm -rf frontend-temp
   ```

   → This clones the `jarvis-web` repository and overwrites the contents of the `frontend` folder with it.

5. Install the Node.js versions used by the backend and the frontend:

   ```bash
   nvm install 22.23.4
   nvm install 16.14.2
   ```

   → The backend uses Node.js **v22.23.4** and the frontend uses Node.js **v16.14.2**. The Makefile switches between them automatically with `nvm use`.

6. Run:

   ```bash
   cd backend
   git checkout uat
   ```

   Then create a `.env` file in the `backend` folder (copy it from the UAT `.env`), and adjust its values to match the `.env-local` file.

   Note: If you switch Git branches in the `backend` folder, remember to restart the worker services (`worker-export-data` and `task-trigger-schedule-job`) in Docker.

7. Run:

   ```bash
   cd ..
   cd frontend
   git checkout uat
   ```

   Check the `config/default.env.js` file in the `frontend` folder, and adjust its values to match `config/default-local.env.js`.

   Add the following `devServer` block to `vue.config.js` to enable hot reload on every file change. Inside the container, the dev server listens on port `8081` (set by `--port 8081` in the `serve` script). The `frontend` service in `docker-compose.dev.yml` exposes it on host port `8083` (`"8083:8081"`), so the browser connects to the hot-reload WebSocket through port `8083`.

   ```
   module.exports = {
     devServer: {
       host: '0.0.0.0', // listen on all interfaces (required in Docker)
       port: 8081,
       hot: true, // enable HMR
       liveReload: true, // reload on changes
       client: {
         webSocketURL: 'ws://localhost:8083/ws',
       },
     },
   };
   ```

8. Run:

   ```bash
   docker pull redis:6
   docker pull rabbitmq:3-management
   docker pull node:16.14.2-alpine
   docker pull node:22.23.4-alpine
   ```

   → This downloads the required Docker images in advance. These images are used in `docker-compose.dev.yml` and the `Dockerfile.dev` files.

9. Run:

   For older Docker versions, which use the `docker-compose` command, run:

   ```bash
   cd ..
   make jarvis
   ```

   For newer Docker versions, which use `docker compose` instead of `docker-compose`, run:

   ```bash
   cd ..
   make jarvis-new
   ```

   → This moves back to the root folder, updates both repositories and their dependencies, and starts the containers.

---

⚡ With this setup:

- Redis and RabbitMQ run on an internal Docker network. Only the RabbitMQ management UI is exposed to the host.
- The backend and frontend are updated from the `uat` branch every time you run `make jarvis` or `make jarvis-new`. To use another branch, pass it on the command line (`make jarvis-new GIT_BRANCH=master`) or export it once in your shell (`export GIT_BRANCH=master`).
- You can skip the update and start the containers directly with `make jarvis-dev` or `make jarvis-new-dev`.

---
