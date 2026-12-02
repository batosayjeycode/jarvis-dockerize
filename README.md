# 📘 Project Setup for Dockerize Jarvis Web

## 🚀 Project Overview

This project consists of **3 main services**:

- **Backend** → Node.js Express
- **Frontend** → Vue.js 2
- **Worker** → RabbitMQ consumer inside the backend folder

Additional internal services:

- **Redis** (cache & queue)
- **RabbitMQ** (message broker)

---

## 📂 Folder Structure

```

project-root/
├── backend/ # repo backend (bitbucket branch uat)
├── frontend/ # repo frontend (bitbucket branch uat)
├── docker-compose.dev.yml # development config
├── Makefile # shortcut command
└── README.md

```

---

## 🐳 Docker Compose

### Development Mode

Runs the backend, frontend, and worker with **hot reload** (volumes are mounted from the host).

```bash
make uat
```

Access:

- Frontend → [http://localhost:8083](http://localhost:8083)
- Backend → [http://localhost:8990](http://localhost:8990)
- RabbitMQ → [http://localhost:15673](http://localhost:15673)

## 📜 Makefile Commands

| Command               | Description                                                                                       |
| --------------------- | ------------------------------------------------------------------------------------------------- |
| `make uat`            | Runs the containers in **development** mode (removes `node_modules` and runs `npm install`)       |
| `make uat-new`        | Same as above, for newer Docker versions (removes `node_modules` and runs `npm install`)          |
| `make master`         | Runs the containers in **production** mode (removes `node_modules` and runs `npm install`)        |
| `make master-new`     | Same as above, for newer Docker versions (removes `node_modules` and runs `npm install`)          |
| `make dev-uat`        | Runs the containers in **development** mode                                                       |
| `make dev-uat-new`    | Same as above, for newer Docker versions                                                          |
| `make dev-master`     | Runs the containers in **production** mode                                                        |
| `make dev-master-new` | Same as above, for newer Docker versions                                                          |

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
   git clone git@bitbucket.org:Sociolla/jarvis-api.git backend-temp
   rsync -av backend-temp/ backend/
   rm -rf backend-temp
   ```

   → This clones the `jarvis-api` repository and overwrites the contents of the `backend` folder with it.

4. Run:

   ```bash
   git clone git@bitbucket.org:Sociolla/jarvis-web.git frontend-temp
   rsync -av frontend-temp/ frontend/
   rm -rf frontend-temp
   ```

   → This clones the `jarvis-web` repository and overwrites the contents of the `frontend` folder with it.

5. Check your Node.js version:

   ```bash
   node -v
   ```

   → Make sure you are using Node.js **v16.14.2**.

6. Run:

   ```bash
   cd backend
   git checkout uat
   ```

   Then create a `.env` file in the `backend` folder (copy it from the UAT `.env`), and adjust its values to match the `.env-local` file.

   Note: If you switch Git branches in the `backend` folder, remember to restart the `workers` service in Docker.

7. Run:

   ```bash
   cd ..
   cd frontend
   git checkout uat
   ```

   Check the `config/default.env.js` file in the `frontend` folder, and adjust its values to match `config/default-local.env.js`.

   Also check `package.json`, and adjust its contents to match `package-local.json`.

   Add the following `devServer` block to `vue.config.js` to enable hot reload on every file change. Port `8085` is the port exposed for the `frontend` service in `docker-compose.dev.yml`. For example, in `"8085:8081"`, the exposed port is `8085`.

   ```
   module.exports = {
     devServer: {
       host: '0.0.0.0', // listen on all interfaces (required in Docker)
       port: 8085,
       hot: true, // enable HMR
       liveReload: true, // reload on changes
       client: {
         webSocketURL: 'ws://localhost:8085/ws',
       },
     },
   };
   ```

8. Run:

   ```bash
   docker pull redis:6
   docker pull rabbitmq:3-management
   docker pull node:16.14.2-alpine
   ```

   → This downloads the required Docker images in advance. These images are used in `docker-compose.dev.yml` and the `Dockerfile`.

9. Run:

   For older Docker versions, which use the `docker-compose` command, run:

   ```bash
   cd ..
   make uat
   ```

   For newer Docker versions, which use `docker compose` instead of `docker-compose`, run:

   ```bash
   cd ..
   make uat-new
   ```

   → This moves back to the root folder and starts the containers.

---

⚡ With this setup:

- Redis and RabbitMQ are internal only (more secure).
- The backend and frontend can be updated automatically from the `uat` branch.
- You can easily choose between the development and production environments.

---
