# sanctum-api review checklist (Node.js 22 / Express / TypeScript)

Before judging a pattern, compare it with neighbouring files in the same folder. Local consistency matters more than this list.

## Layering

- **Route → controller → query/model.** Routes are in `src/routes/` (V2 in `src/routes/v2/`), controllers in `src/controllers/`, Postgres SQL in `src/queries/` and Mongoose models in `src/models/`. There should be no SQL or Mongo calls in routes, and no `req`/`res` in controllers.
- **V1 vs V2.** New analytics endpoints usually belong in V2 (`routes/v2`, `controllers/v2`, `queries/v2`). Flag V2 code that imports V1 queries, unless neighbouring V2 code does the same.
- **Promise style.** Controllers mostly use `Q.try(...).then(...)` chains. Every `.then` that starts async work must `return` it, or errors escape the chain and the response is sent early.

## Auth and ACL

- **`Authorize()` on every non-public route.** Public routes (no `Authorize()`) must be intentional: login, OTP, forgot password, invitation flows. Each public route must check a secret it was given, such as the invitation `key` + `token` (see SC-1503 and SC-1535).
- **ACL check.** Each authorized route builds a `context` with `routePermission` and `permissions: req.context.permissions`, then calls `req.app.locals.acl.can(role.code).context(context).execute('<action>').on('<resource>')`. Check that:
  - `routePermission` is the right `<permission>-<view|add|update|...>` key for the action, not a read key on a write route.
  - The `execute`/`on` pair exists in every `src/acl/<role>.ts` that should allow it. A rule missing from one role silently denies that role. A rule with no `condition` allows that role regardless of permissions.
  - The ACL check runs **before** the controller writes anything. Watch for a `Q.all([permission, Controller.update(...)])` pattern where the write starts even if the ACL check throws.
- **ACL does not filter writes.** The ACL rules use `publicFields: ['*']`, so `.payload(req.body)` does **not** strip fields. Field allow-listing must happen in the controller.

## Mass-assignment (SC-1551 class)

- **No raw body to the database.** Flag any `Model.create(req.body)`, `findOneAndUpdate(..., document)` or `{ ...document }` where `document` is the request body. The controller must pick an explicit allow-list of fields. See `UsersController.pickFields` in `src/controllers/users.ts` for the pattern.
- **Server-controlled fields** must never come from the body: `password` (unless it's hashed and checked against the policy in a dedicated flow), `role`, `tier`, `is_employee`, `is_active` (unless the screen is meant to edit it), `is_verified_*`, `is_deleted`, `is_never_expired`, `is_account_locked`, `password_key`, `password_token`, `password_token_expired_at`, `password_failure_count`, `status`, `created_by` and `updated_by`.
- **References are looked up by id.** Roles and tiers are looked up in the database by `id`, and `name`/`code` are copied from the database document, never from the body.
- **Privilege rules.**
  - Only a superadmin may assign the `superadmin` role or edit a superadmin account.
  - A user must not be able to raise their own role.
  - The superadmin role's permissions can't be edited (`RolesController.updateById`).

## Input validation and SQL

- **`FilterInput([...])` lists every query param.** It validates with the Joi schema in `src/middlewares/auth/schema-validator.ts`. The schema calls `.unknown()`, so a param that isn't listed passes through **unvalidated**. A new param needs both an entry in the route's `FilterInput` list and a strict entry in the validator (integer, `.valid(...)` enum, or date).
- **SQL is built from template strings.** Most queries in `src/queries/` interpolate values (`${id_brand}`, `'${start_date}'`). This is only safe when the value is strictly typed by Joi. Flag any new interpolated value that is:
  - a string param with no pattern or enum (for example, `id_brand_mongo` is only `Joi.string()`);
  - an array element whose items aren't typed (`id_brands_mongo`, `stores_mongo`, `id_categories_mongo`, `business_unit`, `ids` and `keywords` are untyped `Joi.array()`), which gets joined into `IN ('...')`;
  - used as a column name or sort direction without an enum whitelist.

  Prefer bound parameters for new code.
- **Mongo filters.** User input placed in a Mongo filter must be cast (`String(x)`, `isValidObjectId`), to block operator injection such as `{"$ne": null}`. Look at how `isEmailVerified` and `updateProfileFromInvitationLink` cast `key` and `token`.
- **Brand restriction.** `middlewares/auth/attach.ts` enforces the user's brands on `id_brand` and `id_brands` only. A new brand-scoped param, including `*_mongo` variants, must be checked against the user's brands the same way, or users can read other brands' data.
- **Tier date restriction.** For non-employee users, `authorize.ts` restricts `start_date`/`end_date` to the tier period. New date params, such as compare ranges, must respect the same restriction.

## Data and performance

- **No `SELECT *`** on DWH tables. List endpoints must be paginated (`limit` is capped at 1000 by the validator).
- **Mongo reads** use `.lean()` and a projection. Don't return `password`, `password_key` or `password_token` in responses: check the projection (`criteriaFields`) or the ACL filter.
- **Exports.** Heavy exports go through RabbitMQ to `src/workers/export-data/`, not inline in the request.
- **Redis cache (`CacheData`).** The cache key must include every param that changes the result, including the user's brands and role. Otherwise one user's cached data is served to another.

## Tests

- **Jest tests** live in `tests/` (`npm test`). Database and queue access is mocked with `jest.mock`, and Mongoose `.lean()` chains are stubbed. See `tests/controllers/users.test.ts`.
- **Security fixes** should come with a regression test that asserts a low-privilege caller is rejected, or a field is dropped.

## General

- **Leftovers.** No leftover `console.log`, commented-out code, `.only` in tests, or hardcoded credentials or hosts.
- **Env vars.** A new env var must be added to `.env-local` and the deployment manifests (`staging-deployment.yml`, `prod-deployment.yml`).
- **Local overrides.** The PR must not commit local-override changes, such as `.env` pointed at local services or `Dockerfile.dev` tweaks.
