# sanctum-web review checklist (Vue 3 / Vite / Pinia)

Before judging a pattern, compare it with neighbouring files in the same `src/views/<domain>/` or `src/components/` folder.

## Structure

- **Routes.** New pages are registered in `src/router/index.js` as a lazy `() => import(...)`, with `meta: { auth: true }` when they need login. The required permission is declared in `src/constants/menus.js`, which `beforeResolve` checks through `onCheckPermission`. A page missing from `MENUS`, or with the wrong permission key, is visible to the wrong roles.
- **Hiding isn't authorization.** Buttons and sections gated with `$hasAccess()` / `hasAccessMultiple` hide UI only. The backend must also enforce the permission. If the PR adds a gated action, check that the API route has the matching ACL check (see the sanctum-api checklist).
- **State.** State lives in the right Pinia store (`src/store/`). Don't add new global state in components or reach into another store's internals.
- **Modals.** Modals go through `$store.modal` and the `components/modal/extend/` pattern.

## API calls

- **Axios instance.** Calls use `this.$axios` (or the store's configured axios) so `src/utils/interceptors.js` applies. The interceptor provides the Bearer token, the `SOC-PLATFORM` header, the GUID, cancellation on route change and NProgress.
- **No hardcoded URLs.** Base URLs come from `this.$config` / `Config` (`MS_SANCTUM_API_URL`, etc.).
- **Config files.** The PR must not change `config/default.env.js`, `config/web.env.js`, `package.json` or `.dockerignore` to their local versions (see the root `CLAUDE.md` local-override list).
- **Send only what the screen edits.** Payloads should contain only the fields the screen edits. Sending a whole object back (for example, a full user record) invites mass-assignment if the backend doesn't allow-list fields.
- **Params match the backend.** Param names, date format, and array vs. comma-separated strings must match the backend's `FilterInput` list and Joi types.
- **Pagination.** Pagination sends `skip` and `limit`, and resets to the first page when filters change.
- **Errors.** Errors are shown with `errorMessage()` from `src/utils/http.js` and a toast. Nothing fails silently with only `console.log`.
- **Duplicate requests.** Watchers and `onMounted`/`created` hooks don't fire duplicate requests.

## Security

- **No `v-html`** with API or user data unless it's sanitized.
- **No secrets.** Tokens and secrets aren't stored outside `src/utils/storage.js`, and aren't put in URLs. The invitation link's `key` and `token` are an existing exception.
- **Redirects.** Redirect targets from query params (`?redirect=`) are validated as internal routes.

## Dates and data

- **Timezone.** Dates are formatted consistently with existing helpers, in `Asia/Jakarta`. There's no formatting that depends on the browser's timezone.
- **Displayed range.** The date range shown matches the range sent, including the inclusive end date.
- **Charts.** Highcharts options follow existing chart components (formatters, colours, empty state).

## General

- **Leftovers.** No leftover `console.log`, `debugger` or commented-out blocks.
- **Cleanup.** Listeners and intervals are cleaned up in `onUnmounted`/`beforeUnmount`.
- **Keys.** `v-for` has a stable `:key`.
- **Dependencies.** No large new dependencies without a reason. The production image is nginx serving `dist/`, so the build must still pass on Node 16.
