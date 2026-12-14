# CLAUDE.md

This file provides guidance to Claude Code (claude.ai/code) when working with code in this repository.

## Overview

This is the **Sanctum** backend — a Node.js/Express + TypeScript API serving a role-based access control (RBAC) system for Sociolla's internal tooling. It manages users, roles, permissions, analytics dashboards, and data exports.

**Stack:** Node.js 22, Express, TypeScript, MongoDB (Mongoose), PostgreSQL (analytics), Redis (sessions/cache), RabbitMQ (async jobs), AWS S3/SES.

## Commands

```bash
# Install dependencies
npm install

# Local development (ts-node, no hot-reload)
npm run dev-local

# Development with hot-reload (nodemon)
npm run dev

# Lint & type-check
npm run lint

# Format with Prettier
npm run format

# Format + lint fix
npm run format-lint

# Build TypeScript → dist/
npm run build

# Build & start production
npm start
```

**Docker (via Makefile):**
```bash
make uat        # Spin up full stack (backend + workers + Redis + RabbitMQ) with hot-reload
make uat-new    # Same but forces image rebuild
```

Backend runs on port **7001** inside container, exposed on **7006** locally. Health check endpoint: `GET /health`.

No test suite exists — code quality is enforced via ESLint + Prettier + TypeScript strict mode.

## Architecture

### Request Flow

```
HTTP Request → Express Route → Auth Middleware → Schema Validation → Controller → Query/Model → Response
```

### Directory Structure

```
src/
├── server.ts              # Express app bootstrap
├── controllers/           # Request handlers (business logic)
│   └── v2/               # V2 API handlers
├── routes/                # Express route definitions
│   └── v2/               # V2 API routes
├── models/                # Mongoose schemas (MongoDB)
├── queries/               # PostgreSQL query builders (analytics)
│   └── v2/
├── middlewares/
│   └── auth/             # JWT verification, ACL permission checks, Joi validation
├── acl/                   # Role-based ACL configs per role
├── helpers/               # JWT helper, NLP stopwords
├── utils/                 # Shared utilities (phone, password, etc.)
├── interfaces/            # TypeScript type definitions
├── workers/
│   ├── export-data/      # RabbitMQ consumer for async data exports
│   └── load-scheduled-jobs/  # Cron jobs (password expiry, etc.)
└── config/                # JWT and environment config
```

### Key Architectural Patterns

**Two database backends:**
- **MongoDB** (Mongoose) — operational data: users, roles, settings, tiers
- **PostgreSQL** (via `sociolla-core` client) — analytics queries powering dashboards; all SQL lives in `src/queries/`

**Role-Based Access Control:**
- Roles: `superadmin`, `admin`, `staff`, `tier_1`, `tier_2`, `tier_3`
- ACL definitions in `src/acl/` (one file per role)
- Enforced via `sociolla-acl` package in auth middleware
- JWT token stored in Redis as `sanctum-{userId}` for session management

**Async Workers (RabbitMQ):**
- `export-data` worker handles heavy data export jobs (sales, reviews, dashboards)
- `load-scheduled-jobs` worker runs cron tasks like password expiry notifications
- Workers run as separate processes (see `docker-compose.dev.yml`)

**V1 vs V2 API:**
- V1 routes/controllers/queries are at `src/routes/`, `src/controllers/`, `src/queries/`
- V2 equivalents are nested under `/v2/` subdirectories

**Internal packages:**
- `sociolla-core` — Logger, Redis client, RabbitMQ client, PostgreSQL client, custom error classes
- `sociolla-acl` — ACL middleware factory
- `metric-collector` — Metrics collection

### Key Domains

| Domain | Description |
|---|---|
| Auth | Login, signup, OTP, password reset |
| Users | Profile management, password history |
| Roles | Role definition and permission assignment |
| Tiers | Tiered user access (tier_1–3) |
| Brands | Brand configuration and filtering |
| Sales | Sales analytics dashboards |
| Reviews | Review management and word-cloud NLP |
| Customers | Shopper profiles |
| Exports | Async data export jobs via RabbitMQ |
| Settings | Global and per-user configuration |

## Deployment

Kubernetes manifests: `prod-deployment.yml` (10 replicas, autoscale 2–20) and `staging-deployment.yml`.

Production ingress: `sanctum-api.sociolla.net`
Staging ingress: `{DEPLOYMENT_NAME}-sanctum-api.sociolabs.io`
