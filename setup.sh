#!/usr/bin/env bash
#
# Automates the installation steps described in README.md.
#
# Usage:
#   ./setup.sh               Run the full setup and start the containers
#   ./setup.sh --no-start    Run the setup without starting the containers
#   ./setup.sh --help        Show this help
#
# Dependencies are installed with the Makefile targets `update-backend` and
# `update-frontend` (git pull, then a clean `npm install`).
#
# The script is safe to re-run: setup steps that are already done are skipped,
# but dependencies are reinstalled on every run.

set -euo pipefail

ROOT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
cd "$ROOT_DIR"

BACKEND_REPO="git@bitbucket.org:Sociolla/jarvis-api.git"
FRONTEND_REPO="git@bitbucket.org:Sociolla/jarvis-web.git"
GIT_BRANCH="uat"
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

usage() { sed -n '3,14p' "$0" | sed 's/^# \{0,1\}//'; }

# ---------------------------------------------------------------------------
# Arguments
# ---------------------------------------------------------------------------

for arg in "$@"; do
  case "$arg" in
    --no-start) START_CONTAINERS=false ;;
    -h|--help)  usage; exit 0 ;;
    *)          usage; die "Unknown option: $arg" ;;
  esac
done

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

if [[ -f frontend/vue.config.js ]] && grep -q "devServer" frontend/vue.config.js; then
  ok "frontend/vue.config.js already contains a devServer block"
else
  warn "frontend/vue.config.js has no devServer block. Hot reload will not work until you add it (see README step 7)."
fi

info "Make sure the following files are adjusted for local development:"
info "  - frontend/config/default.env.js  → match frontend/config/default-local.env.js"
info "  - frontend/package.json           → match frontend/package-local.json"
pause "Adjust these files if you have not done so yet."

# ---------------------------------------------------------------------------
# Install dependencies with the Makefile
# ---------------------------------------------------------------------------

step "Installing backend dependencies (make update-backend)"
info "Pulls '$GIT_BRANCH', switches to Node.js v$NODE_BACKEND, and runs a clean npm install."
make update-backend || die "'make update-backend' failed. Fix the error above and re-run ./setup.sh."
ok "Backend dependencies installed"

step "Installing frontend dependencies (make update-frontend)"
info "Pulls '$GIT_BRANCH', switches to Node.js v$NODE_FRONTEND, and runs a clean npm install."
make update-frontend || die "'make update-frontend' failed. Fix the error above and re-run ./setup.sh."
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
# Step 9: Start the containers
# ---------------------------------------------------------------------------

if [[ "$START_CONTAINERS" == false ]]; then
  step "Setup complete"
  info "Start the containers with: make $MAKE_TARGET"
  exit 0
fi

step "Starting the containers (make $MAKE_TARGET)"
info "Frontend → http://localhost:8083"
info "Backend  → http://localhost:8990"
info "RabbitMQ → http://localhost:15673 (guest / guest)"
exec make "$MAKE_TARGET"
