SHELL := /bin/bash
.ONESHELL:

NVM := source ~/.nvm/nvm.sh

NODE_BACKEND := 22.23.4
NODE_FRONTEND := 16.14.2
GIT_BRANCH ?= uat

# Bitbucket moved SSH to ssh.bitbucket.org. Private dependencies (e.g. logger,
# pulled in by sociolla-core's own install) still use git@bitbucket.org URLs,
# so git rewrites them for every command run by make, including setup.sh's npm
# installs. This does not change ~/.gitconfig. Needs Git 2.31 or newer.
export GIT_CONFIG_COUNT := 2
export GIT_CONFIG_KEY_0 := url.ssh://git@ssh.bitbucket.org/.insteadOf
export GIT_CONFIG_VALUE_0 := ssh://git@bitbucket.org/
export GIT_CONFIG_KEY_1 := url.git@ssh.bitbucket.org:.insteadOf
export GIT_CONFIG_VALUE_1 := git@bitbucket.org:

update-backend:
	$(NVM) && \
	cd backend && \
	git checkout $(GIT_BRANCH) && \
	git pull origin $(GIT_BRANCH) && \
	nvm use $(NODE_BACKEND) && \
	rm -rf node_modules && \
	npm install && \
	npm install sociolla-core && \
	npm install metric-collector

update-frontend:
	$(NVM) && \
	cd frontend && \
	git checkout $(GIT_BRANCH) && \
	git pull origin $(GIT_BRANCH)

update-workers-master:
	$(NVM) && \
	cd workers && \
	git checkout master && \
	git pull origin master && \
	nvm use $(NODE_BACKEND) && \
	rm -rf node_modules && \
	npm install && \
	npm install sociolla-core && \
	npm install metric-collector

sanctum: update-backend update-frontend update-workers-master
	docker-compose -f docker-compose.dev.yml up --build

sanctum-dev:
	docker-compose -f docker-compose.dev.yml up --build

sanctum-new: update-backend update-frontend update-workers-master
	docker compose -f docker-compose.dev.yml up --build

sanctum-new-dev:
	docker compose -f docker-compose.dev.yml up --build

# ---------------------------------------------------------------------------
# Dependency changes
#
# node_modules is bind-mounted from the host into every container, so a
# dependency change needs no rebuild: install on the host, then restart only
# the affected containers (if they are running).
#
# The frontend is the exception: Vite's native binaries (esbuild, rollup) built
# on macOS do not run in the Alpine container, so its node_modules lives in the
# container and npm runs there instead.
# ---------------------------------------------------------------------------

COMPOSE := $(shell docker compose version >/dev/null 2>&1 && echo "docker compose" || echo "docker-compose") -f $(CURDIR)/docker-compose.dev.yml
BACKEND_SERVICES := backend worker-export-data
WORKERS_SERVICES := worker-send-email
FRONTEND_SERVICES := frontend

# $(call restart_running,<services>): restarts the given services that are running.
define restart_running
{ running="$$($(COMPOSE) ps --services --filter status=running 2>/dev/null)"; \
	  targets=""; \
	  for s in $(1); do if echo "$$running" | grep -qx "$$s"; then targets="$$targets $$s"; fi; done; \
	  if [ -n "$$targets" ]; then echo "Restarting:$$targets"; $(COMPOSE) restart $$targets; \
	  else echo "Containers are not running. The changes apply on the next start."; fi; }
endef

# make deps-backend                          npm install (e.g. after a pull changed package.json)
# make deps-backend ARGS="install lodash"    add or upgrade a library
# make deps-backend ARGS="uninstall lodash"  remove a library
deps-backend:
	$(NVM) && \
	cd $(CURDIR)/backend && \
	nvm use $(NODE_BACKEND) && \
	npm $(or $(ARGS),install) && \
	$(call restart_running,$(BACKEND_SERVICES))

# Same as deps-backend, for workers/.
deps-workers:
	$(NVM) && \
	cd $(CURDIR)/workers && \
	nvm use $(NODE_BACKEND) && \
	npm $(or $(ARGS),install) && \
	$(call restart_running,$(WORKERS_SERVICES))

# Same ARGS as deps-backend, but npm runs inside the running frontend container
# (Node $(NODE_FRONTEND), Linux binaries). package.json and package-lock.json are
# updated on the host through the ./frontend mount.
deps-frontend:
	@if ! $(COMPOSE) ps --services --filter status=running 2>/dev/null | grep -qx frontend; then \
	  echo "The frontend container is not running. Start the stack first (make sanctum-dev or make sanctum-new-dev)."; \
	  exit 1; \
	fi
	$(COMPOSE) exec frontend npm $(or $(ARGS),install) && \
	$(COMPOSE) restart $(FRONTEND_SERVICES)

# Updates the private Git dependencies to their latest commit.
update-sociolla-core:
	$(NVM) && \
	nvm use $(NODE_BACKEND) && \
	cd $(CURDIR)/backend && npm install sociolla-core metric-collector && \
	cd $(CURDIR)/workers && npm install sociolla-core metric-collector && \
	$(call restart_running,$(BACKEND_SERVICES) $(WORKERS_SERVICES))

# Restart only, e.g. after running npm in backend/ or workers/ yourself.
restart-backend:
	$(call restart_running,$(BACKEND_SERVICES))

restart-workers:
	$(call restart_running,$(WORKERS_SERVICES))

restart-frontend:
	$(call restart_running,$(FRONTEND_SERVICES))

# Removes the old anonymous node_modules volumes of backend and
# worker-send-email (from before node_modules was bind-mounted). Run it before
# the first start after updating; the two containers are recreated on the next
# start. The frontend volume is kept.
clean-old-volumes:
	$(CURDIR)/setup.sh --clean-old-volumes

.PHONY: update-backend update-frontend update-workers-master \
	sanctum sanctum-dev sanctum-new sanctum-new-dev \
	deps-backend deps-workers deps-frontend update-sociolla-core \
	restart-backend restart-workers restart-frontend \
	clean-old-volumes
