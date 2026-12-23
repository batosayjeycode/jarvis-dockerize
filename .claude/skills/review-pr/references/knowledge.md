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
