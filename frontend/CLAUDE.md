# CLAUDE.md

This file provides guidance to Claude Code (claude.ai/code) when working with code in this repository.

## Commands

```bash
npm run serve    # dev server on port 8080
npm run build    # production build (output: dist/)
npm run preview  # preview production build on port 8888
```

No lint or test scripts are configured.

## Stack

- **Vue 3** with **Vite** build tool
- **Pinia** for state management
- **Vue Router 4** with lazy-loaded routes
- **Axios** with custom interceptor middleware
- Highcharts, HeadlessUI, vue-toastification, vite-plugin-pwa

## Architecture

### Entry Point & App Layout

`src/main.js` mounts the app and registers Pinia, Vue Router, axios interceptors, global components, and plugins. `src/App.vue` switches between three layouts based on auth state:
- `src/layouts/Noauth.vue` — unauthenticated (login, forgot-password, etc.)
- `src/layouts/Dashboard.vue` — authenticated users (nav + sidebar + router-view)
- `src/layouts/ChangePassword.vue` — when forced password change is required

### Routing

Routes are defined in `src/router/index.js`. All page components are lazy-loaded via dynamic `import()`. Protected routes carry `meta: { auth: true }`. The `beforeResolve` hook handles auth checks, permission validation (redirects to Unauthorized if denied), and route history tracking. The `beforeEach` hook cancels in-flight axios requests on navigation and enforces password change if needed.

### State Management (Pinia Stores)

`src/store/` contains module stores:
- `auth.js` — currentUser, isLoggedIn, userToken, userPermissions, userBrands, isChangePassword
- `resources.js` — brands, stores, permissions, categories
- `browser.js` — isDesktop / isMobile detection
- `modal.js`, `navbar.js`, `sidebar.js` — UI state
- `report.js`, `tiers.js`, `password-policy.js` — domain data

### API Integration

`src/utils/interceptors.js` wraps all axios requests:
- Injects `Authorization: Bearer <token>` header
- Adds `SOC-PLATFORM` header (mobile/desktop)
- Adds a tracking GUID
- Cancels pending requests when route changes
- Drives NProgress bar

API base URLs are pulled from `config/web.env.js` at runtime. Use `src/utils/http.js` `errorMessage()` for normalizing API error responses.

### Environment / Config

There are no `.env` files. All config is in JavaScript:
- `config/web.env.js` — primary config; detects environment by checking `window.location.origin` against a whitelist of dev/UAT domains
- `config/default.env.js` — fallback; toggle `ENV_LOCAL` or `ENV_UAT` for local development
- `config/web-local.env.js` / `config/default-local.env.js` — local overrides (not committed)

Defines 15+ microservice URLs (MS_SANCTUM_API_URL, MS_REVIEW_API_URL, MS_ACCOUNTS_API_URL, etc.) and web app URLs for each brand (Soco, BJ, Sociolla, Lulla, etc.).

### Permissions

The permission system is integrated into routing. Menus with their required permissions are defined in `src/constants/menus.js`. The router's `beforeResolve` hook cross-checks the target route against `userPermissions` from the auth store. The `$hasAccess()` global method is available in templates for conditional rendering.

### Storage

`src/utils/storage.js` provides localStorage helpers with keys defined in a `storageName` object (userToken, guid, userBrandSelected, lastRoute, prevRoute).

### CSS / SCSS

Global SCSS partials (`base.scss`, `mixins.scss`, `default.scss`, `form.scss`, `toasted.scss`) are auto-injected into every component via Vite's `css.preprocessorOptions.additionalData`. Component-scoped styles use `<style scoped>`.
