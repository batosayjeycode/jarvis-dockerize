#!/usr/bin/env bash
#
# Automates the installation steps described in README.md.
#
# Usage:
#   ./setup.sh               Run the full setup and start the containers
#   ./setup.sh --no-start    Run the setup without starting the containers
#   ./setup.sh --check-conflicts
#                            Only check container names and ports for conflicts
#   ./setup.sh --clean-old-volumes
#                            Only remove old node_modules volumes (also: make clean-old-volumes)
#   ./setup.sh --help        Show this help
#
# The backend and frontend use the `uat` branch by default. To use another
# branch, set GIT_BRANCH, e.g. `GIT_BRANCH=master ./setup.sh`.
#
# Dependencies are installed with the Makefile targets `update-backend` and
# `update-frontend` (git pull, then a clean `npm install`).
#
# If a container name or host port in docker-compose.dev.yml is already used by
# another container or process, a free one is chosen and saved to the local,
# git-ignored .env file, which Docker Compose reads automatically.
#
# The script is safe to re-run: setup steps that are already done are skipped,
# but dependencies are reinstalled on every run.

set -euo pipefail

ROOT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
cd "$ROOT_DIR"

BACKEND_REPO="git@ssh.bitbucket.org:Sociolla/jarvis-api.git"
FRONTEND_REPO="git@ssh.bitbucket.org:Sociolla/jarvis-web.git"
GIT_BRANCH="${GIT_BRANCH:-uat}"
# Must match NODE_BACKEND / NODE_FRONTEND in the Makefile and the Dockerfiles.
NODE_BACKEND="22.23.4"
NODE_FRONTEND="16.14.2"
DOCKER_IMAGES=(
  "redis:6"
  "rabbitmq:3-management"
  "node:${NODE_FRONTEND}-alpine"
  "node:${NODE_BACKEND}-alpine"
)

START_CONTAINERS=true
CHECK_ONLY=false

# Local overrides for docker-compose.dev.yml (git-ignored, never committed).
ENV_FILE="$ROOT_DIR/.env"
# Docker Compose names the project after this folder.
COMPOSE_PROJECT="$(basename "$ROOT_DIR" | tr '[:upper:]' '[:lower:]')"
CONTAINER_SUFFIXES="backend worker_export_data task_trigger_schedule_job frontend frontend_v3 redis rabbitmq"
DEFAULT_PREFIX="jarvis"
DEFAULT_FRONTEND_PORT=8083
DEFAULT_BACKEND_PORT=8990
DEFAULT_RABBITMQ_UI_PORT=15673
DEFAULT_FRONTEND_V3_PORT=8086

# ---------------------------------------------------------------------------
# Helpers
# ---------------------------------------------------------------------------

if [[ -t 1 ]]; then
  BOLD=$'\033[1m'; GREEN=$'\033[32m'; YELLOW=$'\033[33m'; RED=$'\033[31m'; RESET=$'\033[0m'
else
  BOLD=""; GREEN=""; YELLOW=""; RED=""; RESET=""
fi

step()  { echo; echo "${BOLD}==> $*${RESET}"; }
info()  { echo "    $*"; }
ok()    { echo "    ${GREEN}✔ $*${RESET}"; }
warn()  { echo "    ${YELLOW}! $*${RESET}"; }
die()   { echo "${RED}✘ $*${RESET}" >&2; exit 1; }

# Waits for the user to finish a manual step. Fails in non-interactive shells.
pause() {
  [[ -t 0 ]] || die "Manual step required, but no terminal is attached: $1"
  read -r -p "    $1 Press Enter to continue (Ctrl+C to abort)... " _
}

usage() { sed -n '3,22p' "$0" | sed 's/^# \{0,1\}//'; }

# ---------------------------------------------------------------------------
# Container name and port conflicts
# ---------------------------------------------------------------------------

# env_get KEY DEFAULT: reads KEY from .env, or prints DEFAULT.
env_get() {
  local value=""
  if [[ -f "$ENV_FILE" ]]; then
    value="$(sed -n "s/^$1=//p" "$ENV_FILE" | tail -n 1)"
  fi
  echo "${value:-$2}"
}

# env_set KEY VALUE: writes KEY=VALUE to .env, replacing any existing value.
env_set() {
  local tmp
  tmp="$(mktemp)"
  if [[ -f "$ENV_FILE" ]]; then
    grep -v "^$1=" "$ENV_FILE" > "$tmp" || true
  fi
  echo "$1=$2" >> "$tmp"
  mv "$tmp" "$ENV_FILE"
}

# Containers of other projects, one per line: "name|compose project|host ports".
# Stopped containers are included, so starting them later will not clash.
OTHER_CONTAINERS=""
load_other_containers() {
  local ids
  ids="$(docker ps -aq)"
  [[ -n "$ids" ]] || return 0
  # shellcheck disable=SC2086
  OTHER_CONTAINERS="$(docker inspect --format \
    '{{.Name}}|{{index .Config.Labels "com.docker.compose.project"}}|{{range $p, $b := .HostConfig.PortBindings}}{{range $b}}{{.HostPort}} {{end}}{{end}}' \
    $ids | sed 's#^/##' | awk -F'|' -v p="$COMPOSE_PROJECT" '$2 != p')"
}

name_taken() {
  echo "$OTHER_CONTAINERS" | awk -F'|' -v n="$1" '$1 == n { f = 1 } END { exit !f }'
}

prefix_free() {
  local suffix
  for suffix in $CONTAINER_SUFFIXES; do
    if name_taken "${1}_${suffix}"; then return 1; fi
  done
  return 0
}

port_reserved() {
  echo "$OTHER_CONTAINERS" | awk -F'|' -v p="$1" \
    '{ n = split($3, a, " "); for (i = 1; i <= n; i++) if (a[i] == p) f = 1 } END { exit !f }'
}

port_listening() {
  if command -v lsof >/dev/null 2>&1; then
    lsof -nP -iTCP:"$1" -sTCP:LISTEN >/dev/null 2>&1
  else
    nc -z 127.0.0.1 "$1" >/dev/null 2>&1
  fi
}

# Ports already chosen in this run, so two services never get the same port.
CHOSEN_PORTS=" "

# resolve_port KEY DEFAULT LABEL: keeps the configured port if it is free,
# otherwise picks the next free one and saves it to .env.
resolve_port() {
  local key="$1" label="$3" port original
  port="$(env_get "$key" "$2")"
  original="$port"
  while port_reserved "$port" || port_listening "$port" || [[ "$CHOSEN_PORTS" == *" $port "* ]]; do
    port=$((port + 1))
  done
  CHOSEN_PORTS="$CHOSEN_PORTS$port "
  if [[ "$port" != "$original" ]]; then
    env_set "$key" "$port"
    warn "$label port $original is already in use. Using $port instead (saved to .env)."
  else
    ok "$label port $port is free"
  fi
  printf -v "$key" '%s' "$port"
}

# Loads the effective names and ports, resolving conflicts when the stack is
# not running. Sets JARVIS_CONTAINER_PREFIX and the JARVIS_*_PORT variables.
resolve_conflicts() {
  JARVIS_CONTAINER_PREFIX="$(env_get JARVIS_CONTAINER_PREFIX "$DEFAULT_PREFIX")"
  JARVIS_FRONTEND_PORT="$(env_get JARVIS_FRONTEND_PORT "$DEFAULT_FRONTEND_PORT")"
  JARVIS_BACKEND_PORT="$(env_get JARVIS_BACKEND_PORT "$DEFAULT_BACKEND_PORT")"
  JARVIS_RABBITMQ_UI_PORT="$(env_get JARVIS_RABBITMQ_UI_PORT "$DEFAULT_RABBITMQ_UI_PORT")"
  JARVIS_FRONTEND_V3_PORT="$(env_get JARVIS_FRONTEND_V3_PORT "$DEFAULT_FRONTEND_V3_PORT")"

  if [[ -n "$(docker ps -q --filter "label=com.docker.compose.project=$COMPOSE_PROJECT")" ]]; then
    ok "This stack is already running, so its names and ports are in use by itself. Skipping the check."
    return
  fi

  load_other_containers

  local prefix="$JARVIS_CONTAINER_PREFIX" candidate n=2
  if prefix_free "$prefix"; then
    ok "Container names (${prefix}_*) are free"
  else
    candidate="${DEFAULT_PREFIX}_uat"
    while ! prefix_free "$candidate"; do
      candidate="${DEFAULT_PREFIX}_uat_$n"
      n=$((n + 1))
    done
    env_set JARVIS_CONTAINER_PREFIX "$candidate"
    warn "Container names ${prefix}_* are already used by another project. Using ${candidate}_* instead (saved to .env)."
    JARVIS_CONTAINER_PREFIX="$candidate"
  fi

  resolve_port JARVIS_FRONTEND_PORT "$DEFAULT_FRONTEND_PORT" "Frontend"
  resolve_port JARVIS_BACKEND_PORT "$DEFAULT_BACKEND_PORT" "Backend"
  resolve_port JARVIS_RABBITMQ_UI_PORT "$DEFAULT_RABBITMQ_UI_PORT" "RabbitMQ UI"
  resolve_port JARVIS_FRONTEND_V3_PORT "$DEFAULT_FRONTEND_V3_PORT" "Frontend v3"

  # The full setup configures the frontend in its own step and checks it there.
  if [[ "$CHECK_ONLY" == true ]]; then
    check_frontend_ports
  fi
}

# The browser reaches the backend and the hot-reload WebSocket through the host
# ports, so the frontend config must match them. Only warns, never changes files.
check_frontend_ports() {
  local env_file="frontend/config/default.env.js"
  if [[ -f "$env_file" ]] && ! grep -q "MS_JARVIS_API_URL = 'http://localhost:$JARVIS_BACKEND_PORT';" "$env_file"; then
    warn "Set MS_JARVIS_API_URL in the ENV_LOCAL block of $env_file to http://localhost:$JARVIS_BACKEND_PORT"
  fi
  if [[ -f frontend/vue.config.js ]] && ! grep -q "localhost:$JARVIS_FRONTEND_PORT" frontend/vue.config.js; then
    warn "Set webSocketURL in frontend/vue.config.js to ws://localhost:$JARVIS_FRONTEND_PORT/ws"
  fi
}

# ---------------------------------------------------------------------------
# Old node_modules volumes
# ---------------------------------------------------------------------------

# Older versions of docker-compose.dev.yml gave backend and frontend an
# anonymous volume at /app/node_modules. node_modules is now bind-mounted from
# the host, so those volumes are unused. Anonymous volumes carry no project
# label, so they can only be identified safely through the containers that
# still use them: remove those containers (they are recreated on the next
# start) and then the volumes.
remove_old_node_modules_volumes() {
  local containers="" volumes="" id vol service
  for service in backend frontend; do
    for id in $(docker ps -aq \
        --filter "label=com.docker.compose.project=$COMPOSE_PROJECT" \
        --filter "label=com.docker.compose.service=$service"); do
      vol="$(docker inspect -f '{{range .Mounts}}{{if and (eq .Type "volume") (eq .Destination "/app/node_modules")}}{{.Name}}{{end}}{{end}}' "$id")"
      if [[ -n "$vol" ]]; then
        containers="$containers $id"
        volumes="$volumes $vol"
      fi
    done
  done

  if [[ -z "$volumes" ]]; then
    ok "No old node_modules volumes found"
    return
  fi

  info "Removing the old backend/frontend containers that still use them (they are recreated on the next start)..."
  # shellcheck disable=SC2086
  docker rm -f $containers >/dev/null
  for vol in $volumes; do
    if docker volume rm "$vol" >/dev/null 2>&1; then
      ok "Removed old volume ${vol:0:12}"
    else
      warn "Could not remove volume ${vol:0:12}. Remove it later with: docker volume rm $vol"
    fi
  done
}

# ---------------------------------------------------------------------------
# Arguments
# ---------------------------------------------------------------------------

CLEAN_ONLY=false

for arg in "$@"; do
  case "$arg" in
    --no-start)          START_CONTAINERS=false ;;
    --check-conflicts)   CHECK_ONLY=true ;;
    --clean-old-volumes) CLEAN_ONLY=true ;;
    -h|--help)           usage; exit 0 ;;
    *)                   usage; die "Unknown option: $arg" ;;
  esac
done

if [[ "$CHECK_ONLY" == true ]]; then
  step "Checking container names and ports for conflicts"
  docker info >/dev/null 2>&1 || die "Docker is not running. Start Docker and try again."
  resolve_conflicts
  exit 0
fi

if [[ "$CLEAN_ONLY" == true ]]; then
  step "Removing old node_modules volumes"
  docker info >/dev/null 2>&1 || die "Docker is not running. Start Docker and try again."
  remove_old_node_modules_volumes
  exit 0
fi

# ---------------------------------------------------------------------------
# Step 1: Prerequisites
# ---------------------------------------------------------------------------

step "Checking prerequisites"

for cmd in git docker rsync make; do
  command -v "$cmd" >/dev/null 2>&1 || die "'$cmd' is not installed."
  ok "$cmd found"
done

docker info >/dev/null 2>&1 || die "Docker is installed but not running. Start Docker and try again."
ok "Docker daemon is running"

export NVM_DIR="${NVM_DIR:-$HOME/.nvm}"
[[ -s "$NVM_DIR/nvm.sh" ]] || die "NVM not found at $NVM_DIR. Install it first:
  https://wi-ki.sociolla.info/nodejs-version-upgrade-complete-guide/how-to-install-nvm-and-node.html (requires the Sociolla Prod VPN)"
# nvm.sh is not compatible with `set -u`.
set +u
# shellcheck source=/dev/null
source "$NVM_DIR/nvm.sh"
ok "NVM $(nvm --version) found"

for version in "$NODE_BACKEND" "$NODE_FRONTEND"; do
  if nvm ls "$version" >/dev/null 2>&1; then
    ok "Node.js v$version is installed"
  else
    info "Installing Node.js v$version..."
    nvm install "$version" >/dev/null
    ok "Node.js v$version installed"
  fi
done
set -u

# Dependencies are installed in a separate step below, so the containers are
# started with the "-dev" target, which skips the update.
if docker compose version >/dev/null 2>&1; then
  MAKE_TARGET="jarvis-new-dev"
  ok "Using 'docker compose' (newer Docker version)"
elif command -v docker-compose >/dev/null 2>&1; then
  MAKE_TARGET="jarvis-dev"
  ok "Using 'docker-compose' (older Docker version)"
else
  die "Neither 'docker compose' nor 'docker-compose' is available."
fi

# ---------------------------------------------------------------------------
# Container name and port conflicts
# ---------------------------------------------------------------------------

# Runs early, so the frontend step below knows the final frontend port.
step "Checking container names and ports for conflicts"
resolve_conflicts

# ---------------------------------------------------------------------------
# Steps 3-4: Clone jarvis-api and jarvis-web into backend/ and frontend/
# ---------------------------------------------------------------------------

clone_into() {
  local repo="$1" target="$2" tmp
  if [[ -d "$target/.git" ]]; then
    ok "$target/ is already a Git repository, skipping clone"
    return
  fi
  tmp="$(mktemp -d)"
  info "Cloning $repo..."
  git clone --quiet "$repo" "$tmp/repo"
  rsync -a "$tmp/repo/" "$target/"
  rm -rf "$tmp"
  ok "Cloned $repo into $target/"
}

step "Cloning application repositories"
clone_into "$BACKEND_REPO" backend
clone_into "$FRONTEND_REPO" frontend

# ---------------------------------------------------------------------------
# Step 6: Backend
# ---------------------------------------------------------------------------

step "Setting up the backend"

git -C backend checkout --quiet "$GIT_BRANCH"
ok "backend/ is on branch '$GIT_BRANCH'"

while [[ ! -f backend/.env ]]; do
  warn "backend/.env is missing."
  info "Create it by copying the UAT .env, then adjust its values to match backend/.env-local."
  pause "Create backend/.env now."
done
ok "backend/.env exists"

# ---------------------------------------------------------------------------
# Step 7: Frontend
# ---------------------------------------------------------------------------

step "Setting up the frontend"

git -C frontend checkout --quiet "$GIT_BRANCH"
ok "frontend/ is on branch '$GIT_BRANCH'"

# Adds the devServer block from README step 7 to frontend/vue.config.js, right
# after "module.exports = {". An existing devServer block is never changed.
add_dev_server() {
  local file="frontend/vue.config.js" tmp
  if [[ ! -f "$file" ]]; then
    warn "$file not found. Add the devServer block manually (see README step 7)."
    return
  fi
  if grep -q "devServer" "$file"; then
    ok "$file already contains a devServer block"
    return
  fi
  if ! grep -q "^module\.exports = {" "$file"; then
    warn "Could not find 'module.exports = {' in $file. Add the devServer block manually (see README step 7)."
    return
  fi
  tmp="$(mktemp)"
  awk -v port="$JARVIS_FRONTEND_PORT" '
    { print }
    !done && /^module\.exports = \{/ {
      print "  devServer: {"
      print "    host: '\''0.0.0.0'\'', // listen on all interfaces (required in Docker)"
      print "    port: 8081,"
      print "    hot: true, // enable HMR"
      print "    liveReload: true, // reload on changes"
      print "    client: {"
      print "      webSocketURL: '\''ws://localhost:" port "/ws'\'',"
      print "    },"
      print "  },"
      print ""
      done = 1
    }
  ' "$file" > "$tmp"
  # Overwrite in place to keep the file's permissions.
  cat "$tmp" > "$file"
  rm -f "$tmp"
  ok "Added a devServer block to $file (hot reload via ws://localhost:$JARVIS_FRONTEND_PORT/ws)"
  info "This is a local change for Docker. Do not commit it to jarvis-web."
}

add_dev_server

# Points frontend/config/default.env.js at the local Docker backend:
#   - const ENV = ENV_LOCAL;
#   - MS_JARVIS_API_URL in the `if (ENV === 'local')` block → the backend's
#     host port (the browser calls the API from outside Docker).
# The UAT values in the `else` block are never changed.
configure_frontend_env() {
  local file="frontend/config/default.env.js" tmp url
  url="http://localhost:$JARVIS_BACKEND_PORT"
  if [[ ! -f "$file" ]]; then
    warn "$file not found. Set ENV and MS_JARVIS_API_URL manually."
    return
  fi
  if ! grep -qE "^const ENV = [A-Z_]+;" "$file" || ! grep -q "^if (ENV === 'local') {" "$file"; then
    warn "Unexpected layout in $file. Set 'const ENV = ENV_LOCAL;' and MS_JARVIS_API_URL = '$url' manually."
    return
  fi
  if grep -q "^const ENV = ENV_LOCAL;" "$file" &&
     awk -v url="$url" '
       /^if \(ENV === .local.\) \{/ { inside = 1; next }
       inside && /^\}/ { inside = 0 }
       inside && index($0, "MS_JARVIS_API_URL = '\''" url "'\'';") { found = 1 }
       END { exit !found }' "$file"; then
    ok "$file already uses ENV_LOCAL with MS_JARVIS_API_URL = $url"
    return
  fi
  tmp="$(mktemp)"
  awk -v url="$url" '
    /^const ENV = [A-Z_]+;/ { print "const ENV = ENV_LOCAL;"; next }
    /^if \(ENV === .local.\) \{/ { inside = 1; print; next }
    inside && /^\}/ { inside = 0 }
    inside && /^[[:space:]]*MS_JARVIS_API_URL = / {
      match($0, /^[[:space:]]*/)
      print substr($0, 1, RLENGTH) "MS_JARVIS_API_URL = '\''" url "'\'';"
      next
    }
    { print }
  ' "$file" > "$tmp"
  # Overwrite in place to keep the file's permissions.
  cat "$tmp" > "$file"
  rm -f "$tmp"
  ok "Set 'const ENV = ENV_LOCAL;' and MS_JARVIS_API_URL = '$url' in $file"
  info "This is a local change for Docker. Do not commit it to jarvis-web."
}

configure_frontend_env
check_frontend_ports

# ---------------------------------------------------------------------------
# Install dependencies with the Makefile
# ---------------------------------------------------------------------------

step "Installing backend dependencies (make update-backend)"
info "Pulls '$GIT_BRANCH', switches to Node.js v$NODE_BACKEND, and runs a clean npm install."
make update-backend || die "'make update-backend' failed. Fix the error above and re-run ./setup.sh."
ok "Backend dependencies installed"

# Local Docker edits in frontend/ (see the frontend step). They are stashed
# before `git pull`, so an upstream change to these files cannot block the pull.
FRONTEND_LOCAL_FILES=(config/default.env.js vue.config.js)
FRONTEND_STASHED=false

stash_frontend_edits() {
  if git -C frontend diff --quiet HEAD -- "${FRONTEND_LOCAL_FILES[@]}"; then
    return
  fi
  git -C frontend stash push --quiet -m "jarvis-dockerize setup: local Docker config" -- "${FRONTEND_LOCAL_FILES[@]}"
  FRONTEND_STASHED=true
  info "Stashed local edits to ${FRONTEND_LOCAL_FILES[*]} before pulling."
}

restore_frontend_edits() {
  [[ "$FRONTEND_STASHED" == true ]] || return 0
  FRONTEND_STASHED=false
  if git -C frontend stash pop --quiet >/dev/null 2>&1; then
    ok "Restored local edits to ${FRONTEND_LOCAL_FILES[*]}"
    return
  fi
  # Upstream changed the same lines: take the new upstream files and apply the
  # Docker settings again. The old edits stay in the stash for reference.
  git -C frontend checkout --quiet HEAD -- "${FRONTEND_LOCAL_FILES[@]}"
  warn "Upstream changes conflict with your local edits to ${FRONTEND_LOCAL_FILES[*]}, so they could not be reapplied."
  info "Applying the Docker settings to the new upstream files instead."
  add_dev_server
  configure_frontend_env
  warn "Your previous edits are kept in the frontend stash. Review them with:"
  info "  git -C frontend stash show -p stash@{0}"
  info "Drop the stash when you no longer need it: git -C frontend stash drop stash@{0}"
}

step "Installing frontend dependencies (make update-frontend)"
info "Pulls '$GIT_BRANCH', switches to Node.js v$NODE_FRONTEND, and runs a clean npm install."
stash_frontend_edits
if ! make update-frontend; then
  restore_frontend_edits
  die "'make update-frontend' failed. Fix the error above and re-run ./setup.sh."
fi
restore_frontend_edits
ok "Frontend dependencies installed"

# ---------------------------------------------------------------------------
# Step 8: Docker images
# ---------------------------------------------------------------------------

step "Pulling Docker images"
for image in "${DOCKER_IMAGES[@]}"; do
  docker pull --quiet "$image" >/dev/null
  ok "$image"
done

# ---------------------------------------------------------------------------
# Old node_modules volumes
# ---------------------------------------------------------------------------

step "Removing old node_modules volumes"
remove_old_node_modules_volumes

# ---------------------------------------------------------------------------
# Step 9: Start the containers
# ---------------------------------------------------------------------------

if [[ "$START_CONTAINERS" == false ]]; then
  step "Setup complete"
  info "Start the containers with: make $MAKE_TARGET"
  exit 0
fi

step "Starting the containers (make $MAKE_TARGET)"
info "Frontend → http://localhost:$JARVIS_FRONTEND_PORT"
info "Backend  → http://localhost:$JARVIS_BACKEND_PORT"
info "RabbitMQ → http://localhost:$JARVIS_RABBITMQ_UI_PORT (guest / guest)"
exec make "$MAKE_TARGET"
