# 📘 Sanctum Docker Development Setup

## 🚀 Project Overview

This project runs the Sanctum stack locally with Docker Compose. It brings together **3 repositories**:

- **Backend** → `sanctum-api` (Node.js Express + TypeScript), cloned into `backend/`
- **Frontend** → `sanctum-web` (Vue.js 3 + Vite), cloned into `frontend/`
- **Workers** → `workers` (RabbitMQ consumers), cloned into `workers/`

Containers:

| Container            | Source                                     | Description                                    |
| -------------------- | ------------------------------------------ | ---------------------------------------------- |
| `backend`            | `backend/`                                 | API server (`nodemon ./src/server.ts`)         |
| `worker-export-data` | `backend/`                                 | Export data worker (`src/workers/export-data`) |
| `worker-send-email`  | `workers/`                                 | Send email worker (`send-email/index.js`)      |
| `frontend`           | `frontend/`                                | Vite dev server with hot reload                |
| `redis`              | `redis:6`                                  | Cache & queue (internal only)                  |
| `rabbitmq`           | `rabbitmq:3-management`                    | Message broker (internal, management UI exposed) |

---

## 📂 Folder Structure

```
project-root/
├── backend/                # sanctum-api repo (Bitbucket, branch uat)
├── frontend/               # sanctum-web repo (Bitbucket, branch uat)
├── workers/                # workers repo (Bitbucket, branch master)
├── docker-compose.dev.yml  # development configuration
├── Makefile                # shortcut commands
├── setup.sh                # automated setup
└── README.md
```

`backend/`, `frontend/` and `workers/` each have their own Git repository. This repository only tracks the Docker setup files inside them (`Dockerfile.dev`, `.env-local`, and the `*-local` reference files).

---

## ⚡ Quick Start

```bash
git clone git@github.com:batosayjeycode/jarvis-dockerize.git
cd jarvis-dockerize
git checkout feature/sanctum-dockerize
./setup.sh
```

`setup.sh` runs every step of the [manual setup](#-manual-setup) below. It only stops to ask you to create `backend/.env` and `workers/.env` (they contain secrets that are not in any repository), and to confirm replacing `workers/send-email/index.js`.

| Option                           | Description                                                        |
| -------------------------------- | ------------------------------------------------------------------ |
| `./setup.sh`                     | Run the full setup and start the containers                        |
| `./setup.sh --no-start`          | Run the setup without starting the containers                      |
| `./setup.sh --check-conflicts`   | Only check that the container names and ports are free (shows the port a full run would use instead) |
| `./setup.sh --clean-old-volumes` | Only remove old `node_modules` volumes (same as `make clean-old-volumes`) |
| `./setup.sh --help`              | Show the help                                                      |

The backend and frontend use the `uat` branch by default; workers always use `master`. To use another branch, set `GIT_BRANCH`, e.g. `GIT_BRANCH=master ./setup.sh`.

The script is safe to re-run. Steps that are already done are skipped, dependencies are reinstalled, and your local Docker edits in `frontend/` and `workers/` are stashed before `git pull` and applied again afterwards.

URLs (default ports):

- Frontend → [http://localhost:8084](http://localhost:8084)
- Backend → [http://localhost:7002](http://localhost:7002)
- RabbitMQ management UI → [http://localhost:15674](http://localhost:15674) (login: `guest` / `guest`)

If one of these ports is already in use, `setup.sh` picks the next free port (e.g. `8085`), saves it in `.env` at the project root and points the frontend config at the backend port it chose. `docker-compose.dev.yml` reads `.env`, so `make sanctum*` uses the same ports, and the script prints the final URLs. To choose a port yourself, edit `.env` or run e.g. `SANCTUM_FRONTEND_PORT=9000 ./setup.sh`. The variables are `SANCTUM_FRONTEND_PORT`, `SANCTUM_BACKEND_PORT` and `SANCTUM_RABBITMQ_UI_PORT`. Container names (`sanctum_*`) are still fixed: if another project uses one, `setup.sh` asks before continuing.

---

## 📜 Makefile Commands

| Command                | Description                                                                                      |
| ---------------------- | ------------------------------------------------------------------------------------------------ |
| `make sanctum`         | Pulls the latest code, reinstalls backend/workers dependencies, then builds and starts the containers with `docker-compose` (older Docker versions) |
| `make sanctum-new`     | Same as `make sanctum`, using `docker compose` (newer Docker versions)                           |
| `make sanctum-dev`     | Builds and starts the containers with `docker-compose`, without pulling or installing (use it while you have local work) |
| `make sanctum-new-dev` | Same as `make sanctum-dev`, using `docker compose`                                               |
| `make update-backend`  | Checks out and pulls `GIT_BRANCH` (default `uat`) in `backend/`, switches to Node.js 22.23.4, removes `node_modules`, and runs `npm install` (plus `sociolla-core` and `metric-collector`) |
| `make update-frontend` | Checks out and pulls `GIT_BRANCH` (default `uat`) in `frontend/` (dependencies are installed in the Docker image) |
| `make update-workers-master` | Checks out and pulls `master` in `workers/`, switches to Node.js 22.23.4, removes `node_modules`, and runs `npm install` (plus `sociolla-core` and `metric-collector`) |

All commands use the `uat` branch for the backend and frontend by default. To use another branch, set `GIT_BRANCH`, e.g. `make sanctum-new GIT_BRANCH=master`.

> Note: `make sanctum` / `make sanctum-new` switch every repository to its tracked branch, so you leave any feature branch you were on. Unlike `setup.sh`, they do not stash your local edits in `frontend/` and `workers/`, so `git pull` stops if upstream changed the same files. Use `./setup.sh` to update, or `make sanctum-dev` / `make sanctum-new-dev` while you have local work.

---

## 📦 Dependency Changes

The backend and workers `node_modules` are installed on the host and bind-mounted into the containers, so dependency changes need no rebuild and no restart of the whole environment. Install on the host, then restart only the affected containers. The commands below do both: they use the correct Node.js version, and they restart only the containers that are running.

The frontend is different: Vite's native binaries (esbuild, rollup) built on macOS do not run in the Alpine container, so the frontend's `node_modules` lives inside the container and `npm` runs there. The frontend container must be running.

| Task                                                        | Command                                                                   |
| ----------------------------------------------------------- | ------------------------------------------------------------------------- |
| Install after `package.json` changed (e.g. after a pull)    | `make deps-backend` / `make deps-workers` / `make deps-frontend`          |
| Add or upgrade a library                                    | `make deps-backend ARGS="install lodash"`                                 |
| Remove a library                                            | `make deps-backend ARGS="uninstall lodash"`                               |
| Update `sociolla-core` and `metric-collector` to their latest commit | `make update-sociolla-core` (backend and workers)                |
| Restart only (after running `npm` yourself)                 | `make restart-backend` / `make restart-workers` / `make restart-frontend` |
| Remove the old backend/worker-send-email `node_modules` volumes (once, after updating to the bind-mount setup) | `make clean-old-volumes` |

`ARGS` works the same way with `deps-workers` and `deps-frontend`. Backend changes restart `backend` and `worker-export-data`, workers changes restart `worker-send-email`, and frontend changes restart `frontend`. These commands use `docker compose` when it is available and fall back to `docker-compose` otherwise, and they can be run from any folder with `make -C <project-root> ...`.

`make clean-old-volumes` removes the `backend` and `worker-send-email` containers that still use an old anonymous `/app/node_modules` volume, then those volumes. The containers are recreated when the stack starts. The frontend `node_modules` volume and the Redis and RabbitMQ data are not affected. `./setup.sh` runs this automatically before starting the containers.

> Note: Backend and workers dependencies with native code must ship a Linux (musl) prebuild, because the `node_modules` installed on macOS are used in the Linux containers. For example, `bcrypt` includes `linux-*-musl` prebuilds.

---

## 🛠 Logs & Debugging

```bash
docker compose -f docker-compose.dev.yml logs -f backend         # follow one service
docker compose -f docker-compose.dev.yml restart worker-send-email
```

(Use `docker-compose` instead of `docker compose` on older Docker versions.)

Check queues and messages in the RabbitMQ management UI at [http://localhost:15674](http://localhost:15674) (default login: `guest` / `guest`).

After switching branches in `backend/`, restart the `worker-export-data` container too, because it runs the backend code.

---

## ✅ Manual Setup

`./setup.sh` runs these steps for you. Follow them by hand only if you cannot use the script.

1. Install Node.js, NVM (Node Version Manager), Docker, Git, rsync and make. Check their versions:

   ```bash
   node -v
   nvm -v
   docker -v
   git -v
   ```

   NVM is used to switch between the Node.js versions this project needs: **v22.23.4** for the backend and workers, and **v16.14.2** for the frontend. NVM must be installed at `~/.nvm` (the Makefile loads `~/.nvm/nvm.sh`). Install both versions:

   ```bash
   nvm install 22.23.4
   nvm install 16.14.2
   ```

   Your SSH key must have access to the Sociolla Bitbucket repositories. Bitbucket's SSH host is `ssh.bitbucket.org` (the old host `bitbucket.org` no longer accepts SSH connections). If you have clones with `git@bitbucket.org:` remotes, you can redirect them by adding this to `~/.ssh/config`:

   ```
   Host bitbucket.org
     HostName ssh.bitbucket.org
   ```

   Some private dependencies (e.g. `logger`, installed through `sociolla-core`) still use `bitbucket.org` URLs. The Makefile rewrites them to `ssh.bitbucket.org` for every `npm install` it runs (and so for `setup.sh`), without changing your `~/.gitconfig`; this needs Git 2.31 or newer. If you run `npm install` yourself outside `make`, add the same rewrite to your Git config once:

   ```bash
   git config --global url."ssh://git@ssh.bitbucket.org/".insteadOf "ssh://git@bitbucket.org/"
   git config --global url."git@ssh.bitbucket.org:".insteadOf "git@bitbucket.org:"
   ```

2. Clone this repository and switch to the `feature/sanctum-dockerize` branch:

   ```bash
   git clone git@github.com:batosayjeycode/jarvis-dockerize.git
   cd jarvis-dockerize
   git checkout feature/sanctum-dockerize
   ```

3. Clone `sanctum-api` and copy it into the `backend` folder:

   ```bash
   git clone git@ssh.bitbucket.org:Sociolla/sanctum-api.git backend-temp
   rsync -av backend-temp/ backend/
   rm -rf backend-temp
   ```

4. Clone `sanctum-web` and copy it into the `frontend` folder:

   ```bash
   git clone git@ssh.bitbucket.org:Sociolla/sanctum-web.git frontend-temp
   rsync -av frontend-temp/ frontend/
   rm -rf frontend-temp
   ```

5. Clone `workers` and copy it into the `workers` folder:

   ```bash
   git clone git@ssh.bitbucket.org:Sociolla/workers.git workers-temp
   rsync -av workers-temp/ workers/
   rm -rf workers-temp
   ```

6. Set up the backend:

   ```bash
   cd backend
   git checkout uat
   cd ..
   ```

   Create `backend/.env` by copying the UAT `.env`, then adjust its values to match `backend/.env-local`.

   You do not need to run `npm install` yourself: `make sanctum` / `make sanctum-new` install the backend dependencies with Node.js 22.23.4.

7. Set up the frontend:

   ```bash
   cd frontend
   git checkout uat
   cd ..
   ```

   Do not run `npm install` in `frontend/` on your machine. The frontend dependencies are installed inside the Docker image, because Vite's native binaries built on macOS do not work in the container.

   Apply the local changes for Docker. Do not commit them to `sanctum-web`:

   - `config/default.env.js`: set `const ENV = ENV_LOCAL;`, and in the `if (ENV === "local")` block set ``MS_SANCTUM_API_URL = `http://localhost:7002`;`` (see `config/default-local.env.js`).
   - `config/web.env.js`: right before the UAT `} else {` of the `if (NODE_ENV === "production")` block, add a local branch (see `config/web-local.env.js`):

     ```js
     } else if (true) {
       MS_SANCTUM_API_URL = `http://localhost:7002`;
     ```

   - `package.json`: apply the values in `package-local.json` (the `serve` script must be `vite --port 8080 --host 0.0.0.0`).
   - `.dockerignore`: remove the `package.json` and `package-lock.json` lines, because `Dockerfile.dev` copies them (see `.dockerignore-local`).

8. Set up the workers:

   ```bash
   cd workers
   git checkout master
   cd ..
   ```

   Create `workers/.env` by copying the UAT `.env`, then adjust its values to match `workers/.env-local`.

   On the `master` (production) branch, the local MongoDB access is read-only, so every MongoDB insert/update in `send-email/index.js` must be commented out for the send-email worker to run. Use `send-email/index-local-prod.js` as the reference (you can copy it over `send-email/index.js`). Do not commit this change to `workers`.

   You do not need to run `npm install` yourself: `make sanctum` / `make sanctum-new` install the workers dependencies with Node.js 22.23.4.

9. Pull the Docker images used by `docker-compose.dev.yml` and the `Dockerfile.dev` files:

   ```bash
   docker pull redis:6
   docker pull rabbitmq:3-management
   docker pull node:16.14.2-alpine
   docker pull node:22.23.4-alpine
   ```

10. If you set up this project before `node_modules` was bind-mounted, remove the old `node_modules` volumes once:

    ```bash
    make clean-old-volumes
    ```

11. Install the dependencies and start the containers from the project root.

    For newer Docker versions (`docker compose`):

    ```bash
    make sanctum-new
    ```

    For older Docker versions (`docker-compose`):

    ```bash
    make sanctum
    ```

    Then open the [URLs](#-quick-start) listed above.

---

⚡ With this setup:

- Redis and RabbitMQ are internal only (more secure); only the RabbitMQ management UI is exposed
- The backend and frontend update from the `uat` branch (or any branch set with `GIT_BRANCH`)
- Code changes reload automatically, and dependency changes need no rebuild
