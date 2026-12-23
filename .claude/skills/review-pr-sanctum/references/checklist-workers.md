# workers review checklist (plain Node.js, RabbitMQ consumers)

Each top-level folder is an independently deployed worker. Read the worker's `index.js` and the base class it extends (`abstract-worker.js`, `abstract-worker-new.js` or `abstract-factory.js`) before judging it.

## Connections and lifecycle

- **Connect once.** Mongo and Postgres connections are opened once in the worker's `index.js` and passed down. They are not opened or closed per message (repo README rule).
- **One connection per database.** Use a separate `MongoClient` per database. Don't share one client to switch databases.
- **Acks and errors.** In the `RabbitMq.listenQueue` handler, check how a failed message is handled. A thrown error must not crash the process or silently drop the message unless that's intended. Look for duplicate processing on retry: is the handler idempotent?
- **Promise chains.** In Q chains, each `.then` that starts async work returns it. Every rejection ends in a `.catch` that logs through the `sociolla-core` `Logger`.

## Data safety

- **Writes in `send-email`.** On `master`, the Mongo user is read-only. A PR that adds Mongo writes to `send-email` must handle that. Check whether `index.js` or `index-local-prod.js` is the file actually deployed.
- **Queries.** Queries built from message payloads must use bound parameters (`pg`) or cast values (Mongo). The payload comes from another service and isn't trusted input.
- **Bulk work.** Bulk jobs (CSV imports, bulk orders, vouchers) process in batches and don't load everything into memory. Partial failures are reported.
- **No sensitive data in logs.** Don't log emails in bulk, tokens or full payloads.

## Deployment

- **Manifests.** Manifest changes (`*-deployment.yml`) affect only that worker's folder. Check replicas, resources and env vars for dev, staging and prod.
- **Env vars.** A new env var must be added to `.env.local` and every manifest that needs it.
- **Node version.** The production `Dockerfile` uses Node 16 and the dev image uses Node 22. New syntax or dependencies must run on Node 16.

## General

- **Lint.** `npm run format-lint` must be clean. There are no tests in this repo, so say so in the report.
- **Leftovers.** No leftover debug logs or commented-out code, and no local-only changes such as `.env` or `index-local-prod.js` wiring.
