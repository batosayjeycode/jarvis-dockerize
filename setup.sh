#!/usr/bin/env bash
#
# Automates the "Rekomendasi Workflow" steps in README.md for the Sanctum stack.
#
# Usage:
#   ./setup.sh                    Run the full setup and start the containers
#   ./setup.sh --no-start         Run the setup without starting the containers
#   ./setup.sh --check-conflicts  Only check container names and ports for conflicts
#                                 (reports the free port a full run would use)
#   ./setup.sh --clean-old-volumes
#                                 Only remove old node_modules volumes (also: make clean-old-volumes)
#   ./setup.sh --help             Show this help
#
# Repos are cloned into backend/ (sanctum-api), frontend/ (sanctum-web) and
# workers/ (workers, always on master). Dependencies are installed with the
# Makefile targets update-backend, update-frontend and update-workers-master.
#
# The backend and frontend use the `uat` branch by default. To use another
# branch, set GIT_BRANCH, e.g. `GIT_BRANCH=master ./setup.sh`.
#
# Local edits made for Docker (frontend config, workers send-email) are stashed
# around `git pull` and applied again afterwards. Never commit them upstream.
#
# Host ports in use are replaced by the next free port, saved in .env at the
# project root (docker compose reads it). Override with SANCTUM_FRONTEND_PORT,
# SANCTUM_BACKEND_PORT or SANCTUM_RABBITMQ_UI_PORT.
#
# The script is safe to re-run: setup steps that are already done are skipped,
# but dependencies are reinstalled on every run.

set -euo pipefail

ROOT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
cd "$ROOT_DIR"

BACKEND_REPO="git@ssh.bitbucket.org:Sociolla/sanctum-api.git"
FRONTEND_REPO="git@ssh.bitbucket.org:Sociolla/sanctum-web.git"
WORKERS_REPO="git@ssh.bitbucket.org:Sociolla/workers.git"
GIT_BRANCH="${GIT_BRANCH:-uat}"
BACKEND_BRANCH="$GIT_BRANCH"
FRONTEND_BRANCH="$GIT_BRANCH"
WORKERS_BRANCH="master"

# Must match NODE_BACKEND / NODE_FRONTEND in the Makefile and the Dockerfiles.
NODE_BACKEND="22.23.4"
NODE_FRONTEND="16.14.2"
DOCKER_IMAGES=(
  "redis:6"
  "rabbitmq:3-management"
  "node:${NODE_FRONTEND}-alpine"
  "node:${NODE_BACKEND}-alpine"
)

# Must match docker-compose.dev.yml.
CONTAINER_NAMES="sanctum_backend sanctum_worker_export_data sanctum_worker_send_email sanctum_frontend sanctum_redis sanctum_rabbitmq"

# Host ports. docker-compose.dev.yml reads them from the root .env file (the
# defaults below apply when it has no value). When a port is taken, setup.sh
# picks the next free one and saves it to .env, so `make sanctum*` uses it too.
# Precedence: environment variable > .env > default.
PORTS_FILE="$ROOT_DIR/.env"
DEFAULT_FRONTEND_PORT=8084
DEFAULT_BACKEND_PORT=7002
DEFAULT_RABBITMQ_UI_PORT=15674
PORT_SEARCH_RANGE=100

# Files edited locally for Docker, relative to their repo.
FRONTEND_LOCAL_FILES=(config/default.env.js config/web.env.js package.json .dockerignore)
WORKERS_LOCAL_FILES=(send-email/index.js)

START_CONTAINERS=true
CHECK_ONLY=false
CLEAN_ONLY=false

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

# confirm QUESTION: returns 0 on y/Y. Defaults to no.
confirm() {
  [[ -t 0 ]] || return 1
  local answer
  read -r -p "    $1 [y/N] " answer
  [[ "$answer" == [yY] || "$answer" == [yY][eE][sS] ]]
}

usage() { sed -n '3,29p' "$0" | sed 's/^# \{0,1\}//'; }

# Overwrites a file in place, keeping its permissions.
replace_file() { cat "$2" > "$1"; rm -f "$2"; }

# ---------------------------------------------------------------------------
# Container name and port conflicts
# ---------------------------------------------------------------------------

COMPOSE_PROJECT="$(basename "$ROOT_DIR" | tr '[:upper:]' '[:lower:]')"

# lsof without sudo does not see listeners of other users (e.g. root), so a
# connect test on localhost is done as well.
port_listening() {
  if command -v lsof >/dev/null 2>&1 && lsof -nP -iTCP:"$1" -sTCP:LISTEN >/dev/null 2>&1; then
    return 0
  fi
  command -v nc >/dev/null 2>&1 && nc -z -w 1 127.0.0.1 "$1" >/dev/null 2>&1
}

# read_saved_port KEY: prints KEY's value from .env, if it is a valid port.
read_saved_port() {
  local value
  [[ -f "$PORTS_FILE" ]] || return 0
  value="$(grep -E "^$1=" "$PORTS_FILE" | tail -n 1 | cut -d= -f2- | tr -d "\"' \r")" || true
  [[ "$value" =~ ^[0-9]+$ ]] && (( value > 0 && value < 65536 )) && echo "$value"
  return 0
}

# Loads the ports: environment variable, then .env, then the default.
load_ports() {
  FRONTEND_PORT="${SANCTUM_FRONTEND_PORT:-$(read_saved_port SANCTUM_FRONTEND_PORT)}"
  BACKEND_PORT="${SANCTUM_BACKEND_PORT:-$(read_saved_port SANCTUM_BACKEND_PORT)}"
  RABBITMQ_UI_PORT="${SANCTUM_RABBITMQ_UI_PORT:-$(read_saved_port SANCTUM_RABBITMQ_UI_PORT)}"
  FRONTEND_PORT="${FRONTEND_PORT:-$DEFAULT_FRONTEND_PORT}"
  BACKEND_PORT="${BACKEND_PORT:-$DEFAULT_BACKEND_PORT}"
  RABBITMQ_UI_PORT="${RABBITMQ_UI_PORT:-$DEFAULT_RABBITMQ_UI_PORT}"
}

# Writes the ports to .env, keeping any other lines in it. Only rewrites the
# file when a value changes.
save_ports() {
  local tmp
  tmp="$(mktemp)"
  {
    if [[ -f "$PORTS_FILE" ]]; then
      grep -vE "^SANCTUM_(FRONTEND|BACKEND|RABBITMQ_UI)_PORT=" "$PORTS_FILE" || true
    else
      echo "# Host ports for docker-compose.dev.yml, chosen by setup.sh. Edit to change them."
    fi
    echo "SANCTUM_FRONTEND_PORT=$FRONTEND_PORT"
    echo "SANCTUM_BACKEND_PORT=$BACKEND_PORT"
    echo "SANCTUM_RABBITMQ_UI_PORT=$RABBITMQ_UI_PORT"
  } > "$tmp"
  if [[ -f "$PORTS_FILE" ]] && cmp -s "$tmp" "$PORTS_FILE"; then
    rm -f "$tmp"
  else
    mv "$tmp" "$PORTS_FILE"
    ok "Saved the ports to .env (read by docker-compose.dev.yml)"
  fi
}

# find_free_port START TAKEN...: prints the first port from START upwards that
# is not listening and not in TAKEN. Fails after PORT_SEARCH_RANGE tries.
find_free_port() {
  local port="$1" last=$(( $1 + PORT_SEARCH_RANGE )) taken
  shift
  for (( ; port <= last && port < 65536; port++ )); do
    for taken in "$@"; do
      [[ "$port" == "$taken" ]] && continue 2
    done
    port_listening "$port" || { echo "$port"; return 0; }
  done
  return 1
}

# Checks container names and host ports. A name used by another project is a
# conflict (names are fixed in docker-compose.dev.yml). A port in use is
# replaced by the next free port; with REASSIGN=false (--check-conflicts) it is
# only reported. Returns 1 if a conflict is left.
check_conflicts() {
  local reassign="${1:-true}"
  load_ports

  if [[ -n "$(docker ps -q --filter "label=com.docker.compose.project=$COMPOSE_PROJECT")" ]]; then
    ok "This stack is already running, so its names and ports are in use by itself. Skipping the check."
    info "Ports: frontend $FRONTEND_PORT, backend $BACKEND_PORT, RabbitMQ UI $RABBITMQ_UI_PORT"
    return 0
  fi

  local conflict=0 name project var label port new taken=()
  for name in $CONTAINER_NAMES; do
    project="$(docker inspect -f '{{index .Config.Labels "com.docker.compose.project"}}' "$name" 2>/dev/null)" || continue
    if [[ "$project" != "$COMPOSE_PROJECT" ]]; then
      warn "Container name '$name' is used by another project (${project:-not Compose}). Remove it with: docker rm -f $name"
      conflict=1
    fi
  done
  [[ $conflict -eq 0 ]] && ok "Container names (sanctum_*) are free"

  for entry in "FRONTEND_PORT:Frontend" "BACKEND_PORT:Backend" "RABBITMQ_UI_PORT:RabbitMQ UI"; do
    var="${entry%%:*}"; label="${entry#*:}"; port="${!var}"
    # A port already given to another service of this stack counts as taken.
    if ! port_listening "$port" && [[ " ${taken[*]-} " != *" $port "* ]]; then
      ok "$label port $port is free"
      taken+=("$port")
      continue
    fi
    new="$(find_free_port "$port" "${taken[@]+"${taken[@]}"}")" ||
      die "$label port $port is in use and no free port was found up to $(( port + PORT_SEARCH_RANGE ))."
    if [[ "$reassign" == true ]]; then
      warn "$label port $port is already in use. Using port $new instead."
      printf -v "$var" '%s' "$new"
    else
      warn "$label port $port is already in use. ./setup.sh would use port $new instead."
      conflict=1
    fi
    taken+=("$new")
  done

  [[ "$reassign" == true ]] && save_ports
  return $conflict
}

# ---------------------------------------------------------------------------
# Old node_modules volumes
# ---------------------------------------------------------------------------

# Older versions of docker-compose.dev.yml gave backend and worker-send-email an
# anonymous volume at /app/node_modules. node_modules is now bind-mounted from
# the host, so those volumes are unused. Anonymous volumes carry no project
# label, so they can only be identified safely through the containers that
# still use them: remove those containers (they are recreated on the next
# start) and then the volumes. The frontend keeps its /app/node_modules volume
# on purpose (Vite needs Linux binaries), so it is never touched here.
remove_old_node_modules_volumes() {
  local containers="" volumes="" id vol service
  for service in backend worker-send-email; do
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

  info "Removing the old backend/worker-send-email containers that still use them (they are recreated on the next start)..."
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

for arg in "$@"; do
  case "$arg" in
    --no-start)        START_CONTAINERS=false ;;
    --check-conflicts)   CHECK_ONLY=true ;;
    --clean-old-volumes) CLEAN_ONLY=true ;;
    -h|--help)         usage; exit 0 ;;
    *)                 usage; die "Unknown option: $arg" ;;
  esac
done

if [[ "$CHECK_ONLY" == true ]]; then
  step "Checking container names and ports for conflicts"
  docker info >/dev/null 2>&1 || die "Docker is not running. Start Docker and try again."
  check_conflicts false || exit 1
  exit 0
fi

if [[ "$CLEAN_ONLY" == true ]]; then
  step "Removing old node_modules volumes"
  docker info >/dev/null 2>&1 || die "Docker is not running. Start Docker and try again."
  remove_old_node_modules_volumes
  exit 0
fi

# ---------------------------------------------------------------------------
# README step 1: Prerequisites (Node.js via NVM, Docker, Git)
# ---------------------------------------------------------------------------

step "Checking prerequisites"

for cmd in git docker rsync make; do
  command -v "$cmd" >/dev/null 2>&1 || die "'$cmd' is not installed."
  ok "$cmd found"
done

docker info >/dev/null 2>&1 || die "Docker is installed but not running. Start Docker and try again."
ok "Docker daemon is running"

# The Makefile sources ~/.nvm/nvm.sh directly.
export NVM_DIR="$HOME/.nvm"
[[ -s "$NVM_DIR/nvm.sh" ]] || die "NVM not found at $NVM_DIR/nvm.sh. Install NVM first."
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
  MAKE_TARGET="sanctum-new-dev"
  ok "Using 'docker compose' (newer Docker version)"
elif command -v docker-compose >/dev/null 2>&1; then
  MAKE_TARGET="sanctum-dev"
  ok "Using 'docker-compose' (older Docker version)"
else
  die "Neither 'docker compose' nor 'docker-compose' is available."
fi

step "Checking container names and ports for conflicts"
if ! check_conflicts; then
  confirm "Container name conflicts found. Continue anyway?" || die "Remove the containers above and re-run ./setup.sh."
fi

# ---------------------------------------------------------------------------
# README steps 3-5: Clone sanctum-api, sanctum-web and workers
# ---------------------------------------------------------------------------

# Clones into a temp folder, then rsyncs over the harness files already in the
# target folder (same as `git clone ... X-temp && rsync -av X-temp/ X/`).
clone_into() {
  local repo="$1" target="$2" tmp
  if [[ -d "$target/.git" ]]; then
    ok "$target/ is already a Git repository, skipping clone"
    # Bitbucket moved SSH from bitbucket.org to ssh.bitbucket.org.
    local url
    url="$(git -C "$target" remote get-url origin 2>/dev/null || true)"
    if [[ "$url" == git@bitbucket.org:* ]]; then
      git -C "$target" remote set-url origin "git@ssh.bitbucket.org:${url#git@bitbucket.org:}"
      ok "Updated $target/ origin to the new SSH host ssh.bitbucket.org"
    fi
    return
  fi
  tmp="$(mktemp -d)"
  info "Cloning $repo..."
  git clone --quiet "$repo" "$tmp/repo" || { rm -rf "$tmp"; die "Could not clone $repo. Check your Bitbucket SSH access."; }
  rsync -a "$tmp/repo/" "$target/"
  rm -rf "$tmp"
  ok "Cloned $repo into $target/"
}

step "Cloning application repositories"
info "Branches: backend/ and frontend/ on '$GIT_BRANCH', workers/ on '$WORKERS_BRANCH'"
clone_into "$BACKEND_REPO" backend
clone_into "$FRONTEND_REPO" frontend
clone_into "$WORKERS_REPO" workers

# ---------------------------------------------------------------------------
# Install dependencies with the Makefile (git checkout + pull + npm install)
# ---------------------------------------------------------------------------

# stash_local REPO FILES...: stashes local edits to FILES so `git pull` cannot
# be blocked by them. Sets STASHED_<repo>=true when something was stashed.
stash_local() {
  local repo="$1"; shift
  local existing=() f
  for f in "$@"; do
    git -C "$repo" ls-files --error-unmatch "$f" >/dev/null 2>&1 && existing+=("$f")
  done
  [[ ${#existing[@]} -gt 0 ]] || return 0
  if git -C "$repo" diff --quiet HEAD -- "${existing[@]}"; then
    return 0
  fi
  git -C "$repo" stash push --quiet -m "sanctum setup: local Docker config" -- "${existing[@]}"
  printf -v "STASHED_$repo" '%s' true
  info "Stashed local edits in $repo/ before pulling."
}

# restore_local REPO FILES...: pops the stash. If upstream changed the same
# lines, keeps the upstream files; the config step below applies the local
# settings again, and the old edits stay in the stash for reference.
restore_local() {
  local repo="$1"; shift
  local var="STASHED_$repo"
  [[ "${!var:-false}" == true ]] || return 0
  printf -v "$var" '%s' false
  if git -C "$repo" stash pop --quiet >/dev/null 2>&1; then
    ok "Restored local edits in $repo/"
    return
  fi
  git -C "$repo" checkout --quiet HEAD -- "$@" 2>/dev/null || true
  warn "Upstream changes conflict with your local edits in $repo/, so they were not reapplied."
  info "The local settings are applied again below. Your old edits are in: git -C $repo stash show -p stash@{0}"
}

run_update() {
  local target="$1" repo="$2"; shift 2
  step "Updating $repo/ (make $target)"
  stash_local "$repo" "$@"
  if ! make "$target" GIT_BRANCH="$GIT_BRANCH"; then
    restore_local "$repo" "$@"
    die "'make $target' failed. Fix the error above and re-run ./setup.sh."
  fi
  restore_local "$repo" "$@"
  ok "$repo/ is up to date"
}

run_update update-backend backend
run_update update-frontend frontend "${FRONTEND_LOCAL_FILES[@]}"
run_update update-workers-master workers "${WORKERS_LOCAL_FILES[@]}"

for entry in "backend:$BACKEND_BRANCH" "frontend:$FRONTEND_BRANCH" "workers:$WORKERS_BRANCH"; do
  repo="${entry%%:*}"; branch="${entry##*:}"
  current="$(git -C "$repo" rev-parse --abbrev-ref HEAD)"
  [[ "$current" == "$branch" ]] || die "$repo/ is on '$current', expected '$branch'."
done

# ---------------------------------------------------------------------------
# README step 7: backend/.env
# ---------------------------------------------------------------------------

step "Setting up the backend"
ok "backend/ is on branch '$BACKEND_BRANCH'"

while [[ ! -f backend/.env ]]; do
  warn "backend/.env is missing."
  info "Create it by copying the UAT .env, then adjust its values to match backend/.env-local."
  pause "Create backend/.env now."
done
ok "backend/.env exists (check its values against backend/.env-local)"

# ---------------------------------------------------------------------------
# README step 8: frontend config
# ---------------------------------------------------------------------------

step "Setting up the frontend"
ok "frontend/ is on branch '$FRONTEND_BRANCH'"

# frontend/config/default.env.js: `const ENV = ENV_LOCAL;` and the local
# backend URL in the `if (ENV === "local")` block (see default-local.env.js).
configure_default_env() {
  local file="frontend/config/default.env.js" url="http://localhost:$BACKEND_PORT" tmp
  if [[ ! -f "$file" ]]; then
    warn "$file not found. Apply frontend/config/default-local.env.js manually."
    return
  fi
  if ! grep -qE "^const ENV = [A-Z_]+;" "$file" || ! grep -qE "^if \(ENV === ['\"]local['\"]\) \{" "$file"; then
    warn "Unexpected layout in $file. Apply frontend/config/default-local.env.js manually."
    return
  fi
  tmp="$(mktemp)"
  awk -v url="$url" '
    /^const ENV = [A-Z_]+;/ { print "const ENV = ENV_LOCAL;"; next }
    /^if \(ENV === .local.\) \{/ { inside = 1; print; next }
    inside && /^\}/ { inside = 0 }
    inside && /^[[:space:]]*MS_SANCTUM_API_URL = / {
      match($0, /^[[:space:]]*/)
      print substr($0, 1, RLENGTH) "MS_SANCTUM_API_URL = `" url "`;"
      next
    }
    { print }
  ' "$file" > "$tmp"
  if cmp -s "$tmp" "$file"; then
    rm -f "$tmp"
    ok "$file already uses ENV_LOCAL with MS_SANCTUM_API_URL = $url"
  else
    replace_file "$file" "$tmp"
    ok "Set 'const ENV = ENV_LOCAL;' and MS_SANCTUM_API_URL = $url in $file"
  fi
}

# frontend/.dockerignore: package.json and package-lock.json must not be
# ignored, because Dockerfile.dev copies them (see .dockerignore-local).
configure_dockerignore() {
  local file="frontend/.dockerignore" tmp
  if [[ ! -f "$file" ]]; then
    ok "$file not found, nothing to adjust"
    return
  fi
  if ! grep -qxE "/?package(-lock)?\.json" "$file"; then
    ok "$file does not ignore package.json / package-lock.json"
    return
  fi
  tmp="$(mktemp)"
  grep -vxE "/?package(-lock)?\.json" "$file" > "$tmp" || true
  replace_file "$file" "$tmp"
  ok "Removed package.json and package-lock.json from $file"
}

# frontend/config/web.env.js: adds a local branch before the UAT `else` of
# `if (NODE_ENV === "production")`, pointing at the local backend (see
# web-local.env.js). The production and UAT branches are never changed.
configure_web_env() {
  local file="frontend/config/web.env.js" url="http://localhost:$BACKEND_PORT" tmp
  [[ -f "$file" ]] || die "$file not found."
  grep -qE "^if \(NODE_ENV === ['\"]production['\"]\) \{" "$file" ||
    die "Unexpected layout in $file: no 'if (NODE_ENV === \"production\") {' block."
  tmp="$(mktemp)"
  awk -v url="$url" '
    /^if \(NODE_ENV === .production.\) \{/ { inprod = 1 }
    inlocal && /^\}/ { inlocal = 0 }
    inlocal && /^[[:space:]]*MS_SANCTUM_API_URL = / {
      match($0, /^[[:space:]]*/)
      print substr($0, 1, RLENGTH) "MS_SANCTUM_API_URL = `" url "`;"
      next
    }
    inprod && /^\} else if \(true\) \{/ { inlocal = 1; inprod = 0; print; next }
    inprod && /^\} else/ {
      print "} else if (true) {"
      print "  MS_SANCTUM_API_URL = `" url "`;"
      inprod = 0
    }
    { print }
  ' "$file" > "$tmp"
  if ! grep -q "^} else if (true) {" "$tmp"; then
    rm -f "$tmp"
    die "Unexpected layout in $file: no 'else' after the production block."
  fi
  if cmp -s "$tmp" "$file"; then
    rm -f "$tmp"
    ok "$file already has the local branch with MS_SANCTUM_API_URL = $url"
  else
    replace_file "$file" "$tmp"
    ok "Set the local branch with MS_SANCTUM_API_URL = $url in $file"
  fi
}

# frontend/package.json: merges frontend/package-local.json into it (nested
# objects such as "scripts" are merged key by key). The file is only rewritten
# when a value changes.
configure_package_json() {
  local file="frontend/package.json" ref="frontend/package-local.json" result
  [[ -f "$file" ]] || die "$file not found."
  [[ -f "$ref" ]] || die "$ref not found."
  result="$(
    set +u
    nvm use --silent "$NODE_FRONTEND" >/dev/null
    node -e '
      const fs = require("fs");
      const [file, ref] = process.argv.slice(1);
      const pkg = JSON.parse(fs.readFileSync(file, "utf8"));
      const local = JSON.parse(fs.readFileSync(ref, "utf8"));
      const isObj = (v) => v && typeof v === "object" && !Array.isArray(v);
      const merge = (target, source) => {
        let changed = false;
        for (const [k, v] of Object.entries(source)) {
          if (isObj(v) && isObj(target[k])) {
            changed = merge(target[k], v) || changed;
          } else if (JSON.stringify(target[k]) !== JSON.stringify(v)) {
            target[k] = v;
            changed = true;
          }
        }
        return changed;
      };
      if (merge(pkg, local)) {
        fs.writeFileSync(file, JSON.stringify(pkg, null, 2) + "\n");
        console.log("changed");
      }
    ' "$file" "$ref"
  )" || die "Could not apply $ref to $file."
  if [[ "$result" == changed ]]; then
    ok "Applied $ref to $file"
  else
    ok "$file already matches $ref"
  fi
}

configure_default_env
configure_web_env
configure_package_json
configure_dockerignore

# ---------------------------------------------------------------------------
# README step 9: workers send-email (read-only Mongo on master)
# ---------------------------------------------------------------------------

step "Setting up the workers"
ok "workers/ is on branch '$WORKERS_BRANCH'"

while [[ ! -f workers/.env ]]; do
  warn "workers/.env is missing."
  info "Create it by copying the UAT .env, then adjust its values to match workers/.env-local."
  pause "Create workers/.env now."
done
ok "workers/.env exists (check its values against workers/.env-local)"

# On master the local Mongo access is read-only, so every Mongo write in
# send-email/index.js must be commented out (see index-local-prod.js).
configure_send_email() {
  local file="workers/send-email/index.js" ref="workers/send-email/index-local-prod.js"
  local writes='\.(insertOne|insertMany|updateOne|updateMany|replaceOne|findOneAndUpdate|deleteOne|deleteMany)\('
  if [[ ! -f "$file" ]]; then
    warn "$file not found."
    return
  fi
  if ! grep -vE '^[[:space:]]*//' "$file" | grep -qE "$writes"; then
    ok "$file has no active Mongo writes"
    return
  fi
  warn "$file still has active Mongo insert/update calls, which fail on the read-only Mongo."
  if confirm "Replace it with $ref? (the current file is saved as index.js.orig)"; then
    cp "$file" "$file.orig"
    cp "$ref" "$file"
    ok "Replaced $file with $ref"
  else
    info "Comment out the Mongo insert/update calls in $file, using $ref as reference."
    pause "Edit $file now."
  fi
}

configure_send_email
info "These are local changes for Docker. Do not commit them to sanctum-web or workers."

# ---------------------------------------------------------------------------
# README step 10: Docker images
# ---------------------------------------------------------------------------

step "Pulling Docker images"
for image in "${DOCKER_IMAGES[@]}"; do
  docker pull --quiet "$image" >/dev/null
  ok "$image"
done

step "Removing old node_modules volumes"
remove_old_node_modules_volumes

# ---------------------------------------------------------------------------
# README step 11: Start the containers
# ---------------------------------------------------------------------------

if [[ "$START_CONTAINERS" == false ]]; then
  step "Setup complete"
  info "Start the containers with: make $MAKE_TARGET"
  info "Ports: frontend $FRONTEND_PORT, backend $BACKEND_PORT, RabbitMQ UI $RABBITMQ_UI_PORT (saved in .env)"
  exit 0
fi

step "Starting the containers (make $MAKE_TARGET)"
info "Frontend → http://localhost:$FRONTEND_PORT"
info "Backend  → http://localhost:$BACKEND_PORT"
info "RabbitMQ → http://localhost:$RABBITMQ_UI_PORT (guest / guest)"
info "After switching branches in backend/, restart the worker containers too."
exec make "$MAKE_TARGET"
