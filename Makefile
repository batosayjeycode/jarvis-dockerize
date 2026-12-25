SHELL := /bin/bash
.ONESHELL:

NVM := source ~/.nvm/nvm.sh

NODE_BACKEND := 22.23.4
NODE_FRONTEND := 16.14.2
# jarvis-web-v3 reads its version from jarvis-web-v3/.nvmrc (26.15.1).
GIT_BRANCH ?= uat

update-backend:
	$(NVM) && \
	cd backend && \
	git checkout $(GIT_BRANCH) && \
	git pull origin $(GIT_BRANCH) && \
	nvm use $(NODE_BACKEND) && \
	rm -rf node_modules && \
	rm -rf package-lock.json && \
	npm install && \
	npm install sociolla-core && \
	npm install metric-collector

update-frontend:
	$(NVM) && \
	cd frontend && \
	git checkout $(GIT_BRANCH) && \
	git pull origin $(GIT_BRANCH) && \
	nvm use $(NODE_FRONTEND) && \
	rm -rf node_modules && \
	npm install

jarvis: update-backend update-frontend
	docker-compose -f docker-compose.dev.yml up --build

jarvis-dev:
	docker-compose -f docker-compose.dev.yml up --build

jarvis-new: update-backend update-frontend
	docker compose -f docker-compose.dev.yml up --build

jarvis-new-dev:
	docker compose -f docker-compose.dev.yml up --build

# Legacy stack plus the Vue 3 app (jarvis-web-v3, http://localhost:8086).
jarvis-v3-dev:
	docker compose -f docker-compose.dev.yml --profile v3 up --build

# ---------------------------------------------------------------------------
# Dependency changes
#
# node_modules is bind-mounted from the host into every container, so a
# dependency change needs no rebuild: install on the host, then restart only
# the affected containers (if they are running).
# ---------------------------------------------------------------------------

COMPOSE := $(shell docker compose version >/dev/null 2>&1 && echo "docker compose" || echo "docker-compose") -f $(CURDIR)/docker-compose.dev.yml
BACKEND_SERVICES := backend worker-export-data task-trigger-schedule-job
FRONTEND_SERVICES := frontend
FRONTEND_V3_SERVICES := frontend-v3

# $(call restart_running,<services>): restarts the given services that are running.
define restart_running
{ running="$$($(COMPOSE) ps --services --status running 2>/dev/null)"; \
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

# Same as deps-backend, for the frontend.
deps-frontend:
	$(NVM) && \
	cd $(CURDIR)/frontend && \
	nvm use $(NODE_FRONTEND) && \
	npm $(or $(ARGS),install) && \
	$(call restart_running,$(FRONTEND_SERVICES))

# Same, for jarvis-web-v3 (Node from its .nvmrc). The host install serves the editor and
# type-checking; the container reinstalls its own Linux node_modules on restart when the lockfile changed.
deps-frontend-v3:
	$(NVM) && \
	cd $(CURDIR)/jarvis-web-v3 && \
	nvm install && \
	npm $(or $(ARGS),install) && \
	$(call restart_running,$(FRONTEND_V3_SERVICES))

# Updates the private Git dependencies to their latest commit.
update-sociolla-core:
	$(NVM) && \
	cd $(CURDIR)/backend && \
	nvm use $(NODE_BACKEND) && \
	npm install sociolla-core metric-collector && \
	$(call restart_running,$(BACKEND_SERVICES))

# Restart only, e.g. after running npm in backend/ or frontend/ yourself.
restart-backend:
	$(call restart_running,$(BACKEND_SERVICES))

restart-frontend:
	$(call restart_running,$(FRONTEND_SERVICES))

restart-frontend-v3:
	$(call restart_running,$(FRONTEND_V3_SERVICES))

# Removes the old anonymous node_modules volumes of backend and frontend (from
# before node_modules was bind-mounted). Run it before the first start after
# updating; the two containers are recreated on the next start.
clean-old-volumes:
	./setup.sh --clean-old-volumes

# Local web app for running several PR reviews in parallel. See review-dashboard/README.md.
review-dashboard:
	@$(NVM) && \
	nvm use $(NODE_BACKEND) >/dev/null && \
	node review-dashboard/update.mjs && \
	exec node review-dashboard/server.mjs

.PHONY: update-backend update-frontend jarvis jarvis-dev jarvis-new jarvis-new-dev jarvis-v3-dev \
	deps-backend deps-frontend deps-frontend-v3 update-sociolla-core restart-backend restart-frontend \
	restart-frontend-v3 \
	clean-old-volumes review-dashboard
