# jarvis-web review checklist (Vue 2 / Node 16)

Before judging a pattern, compare it with neighbouring files in the same `src/view/<domain>/` folder.

## Structure

- **Routes.** New pages are registered in `src/router/` with `loadPage()` lazy loading, the correct `meta` permission key and breadcrumb. A missing permission key makes the page visible to the wrong roles.
- **Shared components.** Pages reuse the shared components (`CommonInput`, `CommonSelect`, `CommonDatePicker`, and the shared table with pagination, sort and filter) rather than new one-off copies.
- **Vuex.** Changes to Vuex go into the right module, and there's no ad-hoc global state.

## API calls

- **Axios instance.** Calls go through the configured axios instance with the interceptor. Bypassing it loses request cancellation, NProgress and retry.
- **No hardcoded URLs.** There are no hardcoded API URLs. Base URLs come from `config/default.env.js`. The `ENV` value in that file must not be changed in the PR.
- **Params match the backend.** Request params match what the backend endpoint validates: names, date format, country.
- **Pagination.** Paginated tables send page and limit and reset to page 1 when filters change. There's no fetching of every row just to paginate on the client.
- **UI states.** Loading, empty and error states are handled. Errors surface through Vue-Toasted, and the UI doesn't fail silently.
- **Watchers.** Watchers and `created`/`mounted` hooks don't fire duplicate requests.

## Dates and data

- **Timezone.** Dates use moment in `Asia/Jakarta`. There's no `new Date()` formatting that depends on the browser's timezone.
- **Displayed range.** The date range the user sees matches what is sent, including inclusive end dates.
- **Number formatting.** Number and currency formatting is consistent with the existing helpers.

## Exports

- **Excel/CSV.** Exports use the existing `write-excel-file` or CSV helpers in `src/util/`. Columns and headers match the backend export or the ticket.

## General

- **Leftovers.** No leftover `console.log` or `debugger`, and no commented-out blocks.
- **Cleanup.** Listeners, intervals and socket subscriptions are cleaned up in `beforeDestroy`.
- **Keys.** `v-for` has a stable `:key`, not the index when the list can reorder.
- **Bundle size.** No large new dependencies without a reason. Moment locales stay restricted to `id` and `en`.
