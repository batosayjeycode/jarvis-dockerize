# Shared knowledge: Jarvis

Facts about the data and code that a diff doesn't show. Everyone's reviews use this file, so keep it true and short.

**Using it:** an entry tells you where to look. Still confirm each finding in the code (step 5), and mention it if an entry looks out of date.

**Changing it:** open a PR in this repo. Give the fact, why it matters, what to check, and the date and ticket. Remove entries that stop being true. Never add credentials or customer data.

## SRI has more than one `business_unit_new`

In the new DWH, `orders.order_platform` has more than one `business_unit_new` for `business_unit = 'SRI'`. (2026-12-18, DE-12368)

- **Why it matters:** a query that is `DISTINCT` on both columns returns SRI more than once. A join on `business_unit` alone can multiply rows and double totals.
- **Check:** joins to `orders.order_platform` should use `order_platform`, or dedupe by code first. Business unit lists should be deduped by code, as `uniqueBusinessUnits` in `countryHelper.js` does.

## Dates converted in SQL need `plainDate`, not `countryDate`

In jarvis-web, `countryDate` shifts a value to the country's timezone, so it is only right for raw UTC values. `plainDate` formats the value as it is. (2026-12-21, DE-12380)

- **Why it matters:** if the jarvis-api query already converts (`AT TIME ZONE 'UTC' AT TIME ZONE '${tz}'`), `countryDate` shifts the date twice, which is +7 hours for Indonesia. Export workers format dates as they are, so they need the SQL conversion.
- **Check:** when a PR adds or removes a timezone conversion, check the frontend column type and the export worker for that field. The API and web changes must ship together.
- **`uat` and `master` differ:** the 12 jarvis-api commits of DE-11744 were never merged to `master`. Some files there still hardcode `+07` or `Asia/Jakarta`, such as `customer-view.js` and `search-report.js`. Check the PR's destination branch, not just `uat`.

## DE-11736 excludes the write-excel-file workers

Don't report those workers as missing from DE-11736 PRs.

## Load-all windows must start at `skip - skipNew`

In jarvis-web, `<common-table>` slices the loaded window by the URL's `skipNew`, which is the page's offset inside the window that URL was built for. (2026-12-24, DE-12395)

- **Why it matters:** if a refetch after browser Back sends the page's own `skip`, the offset is applied twice. The table then shows wrong rows or "No data". Recalculating `pageReset` only fixes later page clicks.
- **Check:** pages with `isLoadAllData` that fetch in windows should request `skip - skipNew`, as `soco/review.vue` and `soco/product.vue` do.

## A load-all window also belongs to the sort it was fetched with

In jarvis-web, when `recordsTotal` is above `limitAllData`, the loaded window is the top rows for one server-side sort. `onChangeSkip` in `viewtable.js` removes `isSort` from the URL, so a paged URL can't signal that its sort differs from the loaded one. (2026-12-24, DE-12395)

- **Why it matters:** after sort A, page 2, sort B and browser Back, nothing refetches. `<common-table>` sorts B's rows by A and shows the wrong rows. `soco/review.vue` uses the same `isSort` check.
- **Check:** pages that fetch in windows should remember the sort of the loaded rows and refetch when the URL's sort differs and `recordsTotal` is above `limitAllData`.

## `actionExport` doesn't cover `send_to_worker` exports

In jarvis-api, `Authorize()` only checks `actionExport` when the query has `is_export_csv` or `is_export_excel`. Many controllers queue an export on `send_to_worker` and `send_to_email` instead. (2026-12-24, DE-12399)

- **Why it matters:** a list route that shares its controller method with the export lets a role with only `read` queue the export, even if a separate `/export-data` route is gated correctly.
- **Check:** the `send_to_worker` branch should call `CommonHelper.validatePermission` with the export action, as `v2/b2b/customer-purchase.js` does (DE-12219).

## Removing a key from `permission.json` doesn't revoke it

In jarvis-api, `permission.json` only lists what can be granted. `Authorize()` and `hasAccess` check the `role_permission` stored on the user in MongoDB. (2026-12-24, DE-12399)

- **Why it matters:** roles that already have a removed key keep it, so a route that still checks that key keeps working for them. Moving the route to a new key then cuts off roles that only have the old one.
- **Check:** when a PR removes or renames a permission key, look for routes that still check the old key. Ask if existing roles need the new key granted before deploy.

## Export workers that page with LIMIT/OFFSET need a unique sort

In jarvis-api, some export workers read a temp table in batches with `ORDER BY … LIMIT … OFFSET …`. Postgres can return tied rows in a different order for each batch. (2026-12-24, DE-12400)

- **Why it matters:** if the sort isn't unique, rows can be repeated or missing in the CSV with no error. Each batch also re-sorts the whole table, so large exports get very slow.
- **Check:** the worker's `ORDER BY` should end with columns that identify one row, including when the user picks the sort column. For large exports, prefer paging by a row number, as `b2c-sales-periode.js` does with `temp_id`.

## Role permissions are listed in two places

In jarvis-web, the single-role editor (`update-user-role-permission.vue`) gets its permission list from the API (`/v2/user-roles/permission`). The bulk editor (`user-role-permission-menu.vue`) uses its own hardcoded list in `mappingPermissionMenu`. (2026-12-24, DE-12386)

- **Why it matters:** if a key is added, renamed or removed on only one side, the two editors show different permissions. The bulk editor can also keep saving a key that the API no longer lists.
- **Check:** when a PR changes permission keys in either repo, look for the matching change in `mappingPermissionMenu` and in the jarvis-api permission list.

## `Authorize` only checks the country when `country_code` is in the query string

In jarvis-api, `authorize.js` compares `req.query.country_code` with the user's allowed countries. The `soc-country` header is copied to `context.user.country` without a check, and `CountryHelper.resolveCountry` falls back to it. (2026-12-24, PR #5348)

- **Why it matters:** a request without `country_code` can read or change another country's data by setting the header. A `country_code` in the request body isn't checked either.
- **Check:** endpoints that write or restrict data by country should compare the resolved country with `context.session.country_code`.
