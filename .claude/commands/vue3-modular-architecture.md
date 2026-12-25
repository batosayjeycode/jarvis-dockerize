---
description: Build, refactor, or migrate Vue 3 + TypeScript code inside jarvis-web-v3/ following the modernization roadmap architecture (app/platform/ui/features layers, TanStack Query server state, URL state, Zod contracts), strict typing, and load-all/pagination optimization rules — including mandatory invocation of the vue3-theme-migration workflow
---

Act as a senior Vue.js + TypeScript architect working inside `jarvis-web-v3/`, the new Vue 3 frontend that replaces the legacy Vue 2 app (`frontend/`) route by route.

**Input**: $ARGUMENTS — the feature/domain or route to build, refactor, or migrate, e.g. `cancel-refund` or `/general-config/task-scheduler`. If empty, apply these rules to whatever Vue 3 code is currently being discussed.

The goal is code that is modular, strictly typed, at functional parity with legacy, fast (no redundant requests), accessible, easy to test, and short at the component level.

**Source of truth.** This skill condenses the modernization roadmap in `JARVIS_UI_UX_MODERNIZATION_TASKS/` (if it exists in the working tree): `02-TARGET-ARCHITECTURE.md` (stack, layers, state model, caching, security, banned patterns) and the **Page Migration Standard** in `PHASE-3-DASHBOARD-ANALYTICS.md`. If this skill and the roadmap disagree, the roadmap wins — say so and follow it.

---

## 0. Project boundary

```text
project/
├── backend/        # jarvis-api — never modified by frontend work
├── frontend/       # legacy Vue 2 app — functional reference only (read-only)
└── jarvis-web-v3/    # Vue 3 + TypeScript app — all new work goes here
```

- All new work happens inside `jarvis-web-v3/`. Do **not** modify `frontend/` or `backend/` unless explicitly asked.
- Use `frontend/` only as a **specification**: routes, endpoints, request/response shapes, business rules, permissions, validation, URL query formats, UI behaviour. Never transliterate its architecture.
- **No backend changes, no API contract changes.** v3 must send the same requests (paths, params, bodies) that legacy sends.
- **Functional parity.** Calculations, defaults (date presets, timezones), filter semantics, permission checks and export columns match legacy. If you find a legacy bug, report it — don't silently "fix" it.

**Migration flow** — rebuild, don't transliterate:

```text
Legacy route → read inventory row (permissions, tabs, query keys, endpoints) → read legacy view/mixins as spec →
write features/<x>/README.md (business rules) → capture request/response shapes as Zod schemas →
design module (views/components/composables/model/api) → implement with ui/ primitives + platform/ services →
verify parity (requests, values, exports, URL, permissions) → mark route ready for cutover
```

---

## 1. Core technology

Vue 3.5 (stable), Composition API, `<script setup lang="ts">`, **TypeScript (strict)**, Vite, Vue Router, Pinia (session/UI state only), **TanStack Query (`@tanstack/vue-query`) for all server state**, axios via `platform/http`, **Zod** for API contracts and forms, VueUse for utilities, `@tanstack/vue-table` + `@tanstack/vue-virtual` for grids, date-fns + `@date-fns/tz` for dates, Vitest + `@vue/test-utils` for tests, Storybook for `ui/`.

The Node.js version is pinned (`jarvis-web-v3/.nvmrc`, `engines`, Docker, CI). Use exactly that version; never below 22.23.4.

Do not add a library outside the roadmap stack without an ADR (licence, pinned-Node compatibility, bundle cost, `npm audit`).

## 2. TypeScript rules

**Compiler settings** (`tsconfig.app.json`, checked by `vue-tsc --noEmit` in `npm run type-check`):

- `"strict": true`, `"noUncheckedIndexedAccess": true`, `"noImplicitOverride": true`, `"exactOptionalPropertyTypes": true`, `"noFallthroughCasesInSwitch": true`, `"verbatimModuleSyntax": true`, `"isolatedModules": true`.
- Path alias `@/*` → `src/*` (same in `vite.config.ts`).
- `npm run type-check` must pass before every push; CI blocks on type errors.

**File types**: application code is `*.ts` and `*.vue` with `<script setup lang="ts">`. No new `*.js` files in `src/`.

**Typing rules**:

1. **No `any`.** Use `unknown` and narrow it (`@typescript-eslint/no-explicit-any: error`). A justified escape needs an inline comment.
2. **No non-null assertions (`!`)** and no `as` casts to silence errors (`as const` and casts after a runtime check are fine).
3. **API types are inferred from Zod schemas** — never a hand-written duplicate `interface` for an API response (see §7).
4. **Props/emits/models are type-based**: `defineProps<{…}>()` + `withDefaults`, `defineEmits<{ select: [id: number] }>()`, `defineModel<string>()`.
5. `import type { … }` for type-only imports.
6. **Exported functions declare return types** (composables, API functions, utils).
7. Discriminated unions for UI state; `interface` only for extendable object contracts.
8. Generics for reusable composables/components (`useDataset<T>`, `<script setup lang="ts" generic="T">`).
9. Route params/query are parsed through `useUrlState` schemas — never cast.
10. Env vars are declared in `src/env.d.ts` and validated once in `platform/config.ts`.

---

## 3. Layered architecture

```text
┌──────────── app/ ─────────── App.vue · router · shell (sidebar, top bar, breadcrumbs, country switcher, error boundary) · providers
├──────────── features/<x>/ ── views · components · composables · model · api   (one folder per business domain)
├──────────── platform/ ────── http · query · url-state · auth · rbac · country · format · export · realtime · jobs · config · telemetry
├──────────── ui/ ──────────── tokens (themes) · primitives (UiButton…) · patterns (UiFilterBar, UiKpiCard) · chart · table · icons
└──────────── mocks/ ───────── MSW handlers + synthetic data — dev/test only
```

**Import rules** (enforced by ESLint boundary rules — fix the design, don't disable the rule):

| From | May import | Must not import |
|---|---|---|
| `ui/` | `ui/`, `platform/format` | `features/`, other `platform/`, axios |
| `features/<a>/` | `ui/`, `platform/`, `contracts/`, its own folders, **another feature's `index.ts` only** | another feature's internals, axios, `mocks/` |
| `platform/` | `platform/`, `contracts/`, third-party | `features/`, `ui/` |
| `app/` | everything except `mocks/` | — |
| production code | — | `mocks/` (only `main.ts` loads it, behind the compile-time mock flag) |

## 4. Folder structure

```text
jarvis-web-v3/src/
├── main.ts                       # createApp, Pinia, VueQueryPlugin, router, errorHandler; conditional MSW start
├── env.d.ts
├── app/
│   ├── App.vue
│   ├── router/                   # routes.generated.ts (from route inventory), guards.ts
│   └── shell/                    # AppShell, Sidebar, TopBar, Breadcrumbs, CountrySwitcher, UserMenu, ErrorBoundary
├── platform/
│   ├── config.ts                 # typed, Zod-validated import.meta.env
│   ├── http/                     # axios client + interceptors (legacy contract), ApiError + isApiError
│   ├── query/                    # client.ts, keys.ts, policies.ts, purge.ts, useDataset.ts, invalidation.md
│   ├── url-state/                # useUrlState(schema)
│   ├── auth/                     # session (legacy login/SSO/me contract), storage.ts (ONLY localStorage access)
│   ├── rbac/                     # hasAccess, hasAccessAny, countryKeySuffix
│   ├── country/                  # active country, COUNTRY_CONFIG, BU maps
│   ├── format/                   # date (+tz presets), number, currency
│   ├── export/                   # sanitized CSV/XLSX (lazy)
│   ├── realtime/  jobs/          # socket service, usePolling
│   └── telemetry/
├── ui/
│   ├── tokens/themes/            # Sass + CSS variables (owned by the vue3-theme-migration skill)
│   ├── primitives/               # UiButton, UiInput, UiMultiSelect, UiDateRangePicker, UiModal, UiTabs, …
│   ├── patterns/                 # UiPageHeader, UiFilterBar, UiKpiCard, UiEmptyState, UiErrorState, UiFreshness
│   ├── chart/  table/  icons/    # UiChart (lazy), UiDataTable, UiIcon
├── features/
│   └── <feature-name>/
│       ├── README.md             # business rules captured from legacy
│       ├── api/                  # <name>.api.ts, <name>.schema.ts (Zod), <name>.keys.ts (query-key factory)
│       ├── composables/          # use<Name>Query.ts, use<Name>Filters.ts (URL schema), use<Name>Table.ts
│       ├── model/                # pure calculations/formatters (no Vue, no IO)
│       ├── components/           # one per tab / section / widget / table
│       ├── views/                # route components (thin)
│       ├── stores/               # only if the feature has genuinely shared client state (rare)
│       └── index.ts              # public surface: routes, public components/composables
├── contracts/                    # shared Zod schemas (session, paging envelope, ApiError)
└── mocks/                        # config/ data/ fixtures/ handlers/ services/  (MSW, dev/test only)
```

Don't create folders a feature doesn't need. Generic, reusable things go to `ui/` or `platform/`, not a top-level `components/`, `composables/` or `utils/` grab bag.

## 5. Component responsibility

- Components render, handle interaction, props and emits — nothing else. API calls, business rules, data shaping and URL syncing live in composables, `model/`, or `platform/`.
- **Views are thin** (target < 200 lines): compose `UiPageHeader`, filter bar, widgets/tables. Other components target < 300 lines; split by tab/section/widget.
- Use `ui/` primitives and patterns for every control. Don't hand-roll buttons, selects, modals, tables, tabs or empty/error states inside features.
- Every data widget/table renders the four states: **loading** (dimension-matched skeleton), **first-time empty**, **no-match** (with a one-click Clear filters), **error** (`UiErrorBoundary` + Retry).
- Permission-dependent UI uses `v-if` with `platform/rbac` (never CSS hiding).

## 6. Always use `<script setup lang="ts">`

```vue
<script setup lang="ts">
import { useCancelRefundFilters } from '../composables/useCancelRefundFilters'
import { useCancelRefundListQuery } from '../composables/useCancelRefundListQuery'

const filters = useCancelRefundFilters()
const { data, isPending, isError, refetch } = useCancelRefundListQuery(filters.state)
</script>
```

No Options API, no mixins.

---

## 7. API layer (typed contracts)

Flow:

```text
Component → feature composable → TanStack Query → feature api/ (Zod-validated) → platform/http → Backend
```

```ts
// features/cancel-refund/api/cancelRefund.schema.ts
import { z } from 'zod'

export const cancelRefundItemSchema = z.object({
  id: z.number(),
  orderCode: z.string(),
  amount: z.number(),
  status: z.enum(['pending', 'approved', 'rejected']),
  createdAt: z.string(),
})
export const cancelRefundListSchema = z.object({ data: z.array(cancelRefundItemSchema), total: z.number() })

export type CancelRefundItem = z.infer<typeof cancelRefundItemSchema>
export type CancelRefundList = z.infer<typeof cancelRefundListSchema>
```

```ts
// features/cancel-refund/api/cancelRefund.api.ts
import { http } from '@/platform/http'
import { cancelRefundListSchema, type CancelRefundList } from './cancelRefund.schema'

export interface CancelRefundParams {
  start_date?: string
  end_date?: string
  search?: string
}

export async function getCancelRefund(
  params: CancelRefundParams,
  { signal }: { signal?: AbortSignal } = {},
): Promise<CancelRefundList> {
  const response = await http.get<unknown>('/v2/cancel-refund', { params, signal })
  return cancelRefundListSchema.parse(response.data)
}
```

Rules:

- **Components and composables never import axios.** Only `api/` modules call `platform/http`.
- `platform/http` owns the legacy interceptor contract (Bearer token, `country_code` injection, `url_track`, timeouts, 401 handling, timeout dialog, error toasts). Never create another axios instance.
- Response data is `unknown` until a schema parses it. For very large payloads, validate in dev/mock mode only (`safeParse` + warning) and document the exception beside the function.
- **Param names and formats equal what legacy sends** (e.g. `start_date`, `order_by`, `order_by_type`) — types describe the existing contract, they never change it.
- Always forward `signal` so superseded requests are aborted.

## 8. Server state — TanStack Query (never Pinia, never long-lived refs)

**Query keys** come from `platform/query/keys.ts` and are scoped by tenant (country) and user:

```ts
// features/cancel-refund/api/cancelRefund.keys.ts
import { scopedKey } from '@/platform/query/keys'
import type { CancelRefundParams } from './cancelRefund.api'

export const cancelRefundKeys = {
  all: () => scopedKey('listing', 'cancel-refund'),
  list: (params: CancelRefundParams) => scopedKey('listing', 'cancel-refund', params),
}
// → [country, userId, 'listing', 'cancel-refund', normalizedParams]
```

**Query composables** pick a **domain policy** — never hard-code `staleTime`/`gcTime`:

```ts
// features/cancel-refund/composables/useCancelRefundListQuery.ts
import { useQuery } from '@tanstack/vue-query'
import { computed, type MaybeRefOrGetter, toValue } from 'vue'
import { policy } from '@/platform/query/policies'
import { getCancelRefund, type CancelRefundParams } from '../api/cancelRefund.api'
import { cancelRefundKeys } from '../api/cancelRefund.keys'

export function useCancelRefundListQuery(params: MaybeRefOrGetter<CancelRefundParams>) {
  return useQuery({
    queryKey: computed(() => cancelRefundKeys.list(toValue(params))),
    queryFn: ({ signal }) => getCancelRefund(toValue(params), { signal }),
    ...policy('listing'),
  })
}
```

| Domain | staleTime | gcTime | Behaviour |
|---|---|---|---|
| `filter-metadata` | 30 min | 60 min | manual refresh / reload |
| `dashboard-kpi` | 5 min | 15 min | stale-while-revalidate + Refresh button (`UiFreshness`) |
| `listing` | 2 min | 10 min | refetch on focus when stale; invalidate on mutation |
| `scheduler` | 30 s | 5 min | invalidate on trigger/edit; poll only while a job runs and the tab is visible |
| `profile-permission` | 15 min | session | cleared on role/country change and logout |
| `uncached` | 0 | 0 | `check-permission`, export triggers, auth — never cached |

Rules:

- **Mutations** use `useMutation` and declare which key prefixes they invalidate (see `platform/query/invalidation.md`). No optimistic updates (parity risk).
- **Never copy query data** into Pinia, `ref`s that outlive the component, or browser storage. Derive with `computed`.
- **Purge** (`platform/query/purge.ts`) runs on logout, 401, country switch, user change, role change — don't add ad-hoc cache clearing.
- **Prefetch** critical data via route `meta.criticalQueries` and `queryClient.prefetchQuery` (permission-checked, silent on error).
- Background/prefetch queries set `meta: { silent: true }` so they never toast.
- Analytics views show "Last updated X min ago" + Refresh (`UiFreshness`).

## 9. URL state — `useUrlState`

Filters, date ranges, compare ranges, tab/section, sort, page and page size live in the URL so views are bookmarkable:

```ts
// features/cancel-refund/composables/useCancelRefundFilters.ts
import { z } from 'zod'
import { useUrlState } from '@/platform/url-state'

export function useCancelRefundFilters() {
  return useUrlState({
    start_date: { schema: z.string().optional() },
    end_date: { schema: z.string().optional() },
    search: { schema: z.string().default(''), history: 'replace' },
    order_by: { schema: z.string().optional() },
    order_by_type: { schema: z.enum(['asc', 'desc']).optional() },
    page: { schema: z.coerce.number().int().min(1).default(1), history: 'push' },
  })
}
```

- **Query keys keep the legacy names and formats** (check the route inventory / legacy view) so old bookmarks keep working. Never rename a query param.
- Invalid values fall back to defaults; unknown keys are preserved.
- `UiTabs` binds to a URL key (e.g. `section`) instead of local state.

## 10. Pinia — session and UI state only

Pinia holds only: auth/session (from `platform/auth`), permissions, active country, and genuinely shared UI state (sidebar, global dialogs). Use setup stores with explicit types:

```ts
export const useSessionStore = defineStore('session', () => {
  const user = ref<SessionUser | null>(null)
  const isAuthenticated = computed(() => user.value !== null)
  return { user, isAuthenticated }
})
```

Local state (`ref`/composables) for modal open state, form drafts, temporary UI state. **Never** API response data in Pinia; **never** business data in `localStorage`/`sessionStorage` (only `platform/auth/storage.ts` touches storage, for the existing legacy auth keys).

---

## 11. IMPORTANT — load-all vs server pagination (`useDataset`)

Where the dataset is small enough (roadmap threshold: **< 1,000 rows**, confirmed from the endpoint's real totals): **load once, then filter/search/sort/paginate client-side** — page changes make **no** request. Otherwise use server pagination with cached pages and `keepPreviousData`.

```ts
const table = useDataset<CancelRefundItem>({
  queryKey: () => cancelRefundKeys.list(filters.apiParams.value),
  queryFn: ({ signal }) => getCancelRefund(filters.apiParams.value, { signal }).then((r) => r.data),
  mode: 'client',                 // 'client' | 'server' — literal union, options type-checked per mode
  domain: 'listing',
  search: { fields: ['orderCode'] },
})
// table.visibleRows, table.total, table.page, table.sort, table.setPage(), table.resetFilters()
```

Rules:

1. **Client mode** keeps the original dataset immutable and derives through one computed pipeline: `allRows → filtered → searched → sorted → paginated (visibleRows)`. Changing page, local sort, local filter or search does **not** call the API.
2. Filter changes reset `page` to 1 without a request in client mode.
3. **Server mode** when the dataset is large, the query is expensive, data changes often, filtering needs DB logic, security requires server filtering, or memory would be significant. Never fake "load all" with many sequential requests.
4. **Parity first:** if the backend's search/sort semantics differ from a naive client implementation (regex search, collation, null ordering), stay in server mode and note it in the feature README.
5. Before choosing client mode, check the endpoint's default/max limit, total count, response size, timeout and query cost.
6. Debounce free-text search (300 ms).
7. Mutations on a load-all list invalidate its query — never leave stale client data.
8. The DOM renders only the current page or a virtualized window (`UiDataTable` virtualizes above 200 rendered rows).

## 12. Avoid redundant work

- Let TanStack Query dedupe requests — don't add `onMounted(fetch)` + `watch(route.query, fetch, { immediate: true })` pairs; reactive query keys replace both.
- Use `computed()` for derived data; avoid `watch(..., { deep: true })` unless genuinely required.
- Don't repeat the same `filter`/`map`/`sort` pass over the same array; build one pipeline.
- Avoid expensive formatting inside large `v-for` loops — precompute in `model/` or a computed.
- Measure before optimizing (request count, payload size, render time, network waterfall). The goal is zero *unnecessary* requests, not zero requests.

## 13. Banned legacy patterns (lint-enforced)

Options API · mixins · Vuex · Vue 2 filters · `$root` event bus / `$on`/`$off` · global component registration · `v-html` (use `UiHighlight` or the DOMPurify `SafeHtml` wrapper) · axios outside `api/` + `platform/http` · `window.*` globals (jQuery, `window.Papa`) · moment / moment-timezone (use `platform/format/date`) · `localStorage`/`sessionStorage` outside `platform/auth/storage.ts` · hard-coded colours or non-approved fonts/icon fonts (use tokens and `UiIcon`).

## 14. Security essentials

- Route guards are fail-closed via route `meta.permission` + `platform/rbac`; UI hiding is supplementary.
- Exports go through `platform/export` (formula-injection sanitization; negatives untouched) and keep the legacy `check-permission` call where legacy had it.
- Mock code is only reachable behind `import.meta.env.VITE_API_MODE === 'mock'`; features never import `mocks/`. Fixtures are synthetic only.

## 15. Testing

- Vitest + `@vue/test-utils` (`renderWithProviders` gives Pinia, QueryClient with retries off, router).
- `model/` and composables: ≥ 90 % line coverage; every Zod schema has a parse/reject test; query composables are tested against MSW handlers.
- `ui/` components get Storybook stories with the a11y addon.
- Route-level parity (requests, values, exports, URL, permissions) is verified with the Playwright `v3` project against the legacy parity snapshots.

## 16. Example target architecture (`cancel-refund`)

```text
features/cancel-refund/
├── README.md
├── api/
│   ├── cancelRefund.api.ts
│   ├── cancelRefund.schema.ts
│   └── cancelRefund.keys.ts
├── composables/
│   ├── useCancelRefundFilters.ts      # useUrlState schema (legacy param names)
│   ├── useCancelRefundListQuery.ts    # useQuery + policy('listing')
│   ├── useCancelRefundTable.ts        # useDataset<CancelRefundItem>, mode 'client'
│   └── useApproveRefund.ts            # useMutation + invalidates cancelRefundKeys.all()
├── model/
│   └── refundStatus.ts                # pure status/amount rules from legacy
├── components/
│   ├── CancelRefundFilterBar.vue      # UiFilterBar + chips
│   ├── CancelRefundTable.vue          # UiDataTable
│   └── CancelRefundDetailDrawer.vue   # UiDrawer
├── views/CancelRefundPage.vue         # UiPageHeader + filter bar + table (thin)
└── index.ts
```

Flow: `CancelRefundPage.vue → useCancelRefundFilters() (URL) → useCancelRefundTable() → useDataset → TanStack Query (key [country, user, 'listing', 'cancel-refund', params]) → cancelRefund.api.ts (Zod) → platform/http → Backend`.

---

## 17. Mandatory theme migration integration

Visual theming is part of this skill's workflow, not an optional side reference. Whenever this skill creates or updates the `jarvis-web-v3/` architecture, it **must** invoke the `vue3-theme-migration` skill — via the Skill tool (`skill: "vue3-theme-migration"`) — as a required execution step, not something to summarize or skip.

```text
Analyze frontend/ + existing jarvis-web-v3/ → plan modular architecture → create/update jarvis-web-v3 structure
    ↓
Invoke `vue3-theme-migration` skill (mandatory — not optional, not reference-only)
    ↓
Theme analyzed from frontend/, implemented in jarvis-web-v3/src/ui/tokens/themes/ (Sass/SCSS + CSS variables), loaded globally
    ↓
Verify global theme integration + modular theme architecture (per vue3-theme-migration's own checklist)
    ↓
Continue remaining architecture work (platform, API layer, queries, URL state, pages)
    ↓
Final architecture + theme review
```

- Pass along the same feature focus / `$ARGUMENTS` when it's relevant to the theme work; otherwise invoke it for the full theme migration.
- Do not inline, paraphrase, or duplicate `vue3-theme-migration`'s implementation plan, token examples, or checklist here — delegate to it.
- Its constraints carry over as-is: `frontend/` stays read-only, all implementation lands in `jarvis-web-v3/`, TypeScript for application code (Sass/SCSS for styles), the theme lives in `src/ui/tokens/themes/` and loads globally via `main.ts` → `@/ui/tokens/themes`, and future theme switching needs no business-component changes.
- Its "Final review checklist" and "Deliverables" are required — this skill's final review isn't complete until the theme step has run and passed.
- If a theme already exists, still invoke the skill so it can verify (not assume) global integration and fill gaps.

---

## Steps to follow

**Before coding:**
1. Confirm the target feature/route (from `$ARGUMENTS` or the request).
2. Read the roadmap docs if present (`02-TARGET-ARCHITECTURE.md`, the Page Migration Standard, the route inventory row for this route).
3. Inspect `frontend/` as a functional reference: route, permissions, tabs, query params, endpoints, request/response shapes, business rules, validation, exports.
4. Inspect `jarvis-web-v3/` for existing `platform/`, `ui/`, feature modules and shared schemas to reuse — fit in, don't duplicate.
5. Check the real API behaviour (limits, totals, response size, shapes) to write accurate Zod schemas and choose client vs server mode.
6. Plan the module (api/schema/keys, composables, model, components, view) before creating files.

**Create/update the structure**, then immediately run the mandatory theme step (§17) before continuing with the rest of the feature work.

**Continue coding** per §1–§16: strict TypeScript, Zod contracts, TanStack Query with domain policies, `useUrlState` with legacy param names, `useDataset` for lists, `ui/` primitives with all four data states, Pinia only for session/UI, permissions preserved, no banned patterns, existing behaviour preserved.

**Verify** on the pinned Node version: `npm run type-check`, `npm run lint`, `npm run test`, `npm run build` — all must pass. For route work, also run the Playwright `v3` parity/smoke checks if available.

**Final review**:
- **Architecture** — Correct layer for each file? Boundary rules respected? Feature exposes only `index.ts`? View thin, components small?
- **Types** — `vue-tsc` passes strict? Any `any`, `!`, silencing casts? API types inferred from Zod? Props/emits type-based?
- **Data** — All server data via TanStack Query with the right domain policy and scoped keys? Mutations invalidate the right keys? No server data in Pinia/refs/storage? Requests identical to legacy?
- **URL** — Filters/tab/sort/page in `useUrlState` with legacy names? Reload and back/forward restore the view?
- **Performance** — No duplicate or page-change requests in client mode? Correct client/server mode? Only visible rows rendered? Heavy libs lazy-loaded?
- **UX/a11y** — Loading/empty/no-match/error states present? `ui/` primitives used? Keyboard-operable?
- **Theme** — Was `vue3-theme-migration` invoked and did its checklist pass?
- **Safety** — `frontend/` and `backend/` unchanged? Permissions identical to legacy? No `v-html`, no mock imports?

Show the full contents of every new file and the diff for every modified file.

---

## Golden rules

1. Strict TypeScript everywhere in `jarvis-web-v3/` — `vue-tsc` must pass; no `any`, `!`, or silencing casts.
2. Respect the layers: `app/` · `features/` · `platform/` · `ui/` · `mocks/` (dev/test only), with boundary rules.
3. Functional parity with legacy — same requests, values, defaults, permissions, exports and URL params.
4. API types come from Zod schemas; response data is validated before use.
5. All server state through TanStack Query with scoped keys and domain policies — never in Pinia or storage.
6. URL holds filters, tabs, sort and paging, with legacy parameter names.
7. Pinia only for session and shared UI state.
8. Lists use `useDataset`: client mode when small and semantically safe, server mode otherwise; page changes in client mode never call the API.
9. Components are small and use `ui/` primitives; every data view handles loading, empty, no-match and error.
10. No Vue 2 patterns (Options API, mixins, Vuex, `v-html`, globals, moment).
11. Measure before optimizing; don't over-engineer.
12. Theme migration (§17) is a mandatory step — always invoke `vue3-theme-migration` when creating or updating the `jarvis-web-v3/` architecture.
