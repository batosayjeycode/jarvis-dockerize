# jarvis-api review checklist (Node.js 22 / Express)

Before judging a pattern, compare it with neighbouring files in the same folder. Local consistency matters more than this list.

## Layering

- **Route → controller → query.** Routes live in `app/routes/`, controllers in `app/controllers/` and SQL in `app/queries/`. There should be no SQL in controllers and no `req`/`res` in queries.
- **V2 endpoints** use `postgre.connectNewDwh` and put their SQL in `app/queries/v2/`. Flag V2 code that reaches the old DWH connection, and new V1 code that should have been V2.
- **Auth middleware.** New routes are wired through the auth middleware (`app/middlewares/auth`) and carry the right permission key (see `app/helpers/permission.json`).

## Input and SQL

- **Validation.** New request params are validated following the pattern the route file already uses. Look for missing required checks, and for the wrong type (for example, a string date compared as a number).
- **No raw user input in SQL.** User input must never be interpolated into SQL template strings. Values must be bound parameters or strictly parsed first (`parseInt` with a fallback, or an enum whitelist for sort columns and directions). Flag any `${document.xxx}` that ends up in SQL unparsed.
- **Dates.** Dates are converted with `CountryHelper.toUtcStartOfDay` / `toUtcEndOfDay` (country-aware), not with ad-hoc `moment()` or `new Date()`. Check inclusive and exclusive bounds, and the case where start and end are the same day.
- **Country filter.** `country_code`, falling back to `context.user.country`, is applied consistently. Every sub-query or CTE must also respect it.
- **Data filters.** `data-filters` (brand or role restrictions) are applied to new queries the same way sibling queries apply them. Missing them leaks data across roles.
- **Query cost.**
  - No `SELECT *` on large DWH tables.
  - List endpoints are paginated.
  - Joins don't multiply rows. Watch for double-counted sums; a known past bug was MP and CP periods doubling when they were the same.
  - For a heavy query, see `backend/.claude/skills/sql-optimizer.md`.

## Caching (Redis)

- **Cache key.** The key includes every param that changes the result, including country, user role or data filters, pagination and sort. A missing param means users get someone else's data.
- **TTL.** The TTL fits how fresh the data needs to be. The cache is invalidated if the PR adds a write path.

## Workers (`app/workers/export-data-jarvis/`) and tasks

- **Message handling.** Each RabbitMQ message is acked or nacked exactly once on every path, including errors. There should be no unhandled rejection that leaves a message stuck.
- **Temp file cleanup.** Temp files are removed with `fs.rmSync(path, { force: true })` in the error path too (not `fs.unlinkSync`, which throws if the file is missing).
- **Memory.** Large exports stream or chunk rather than loading everything into memory. See `backend/.claude/playbooks/prevent-oom-node.md`.
- **Export formatting.** Column headers and order match the UI or ticket. Date formats in exports are consistent with the other workers.
- **Scheduled jobs.** New scheduled jobs are registered in `app/tasks/` and are idempotent if they run twice.

## General

- **Error handling.** Errors go to the existing error or response helpers with correct HTTP status codes. Internal errors or SQL must not leak to the client.
- **Leftovers.** No leftover `console.log`, commented-out code, `.only` in tests, or hardcoded credentials or hosts.
- **Env vars.** Any new env var is added to `.env-local`, and the reviewer is told about it.
