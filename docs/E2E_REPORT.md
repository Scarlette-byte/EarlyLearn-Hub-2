# EarlyLearn Hub — End-to-End Browser Test Report

**Date:** 2026-11-27  
**Framework:** Playwright (`playwright.config.js`, Chromium Desktop `1280x800` + Mobile Chrome `360x740`)

---

## 1. Staging Safety & Seed Architecture
- **Safety Guard (`scripts/seed-e2e.mjs` & `scripts/cleanup-e2e.mjs`):**
  - Refuses to run unless `.env.test` exists with `E2E_ALLOW=staging`.
  - Refuses to run if `.env.test` `VITE_SUPABASE_URL` matches production `.env`.
  - Creates 6 `E2E-` accounts (`superadmin`, `admin`, `teacher1`, `teacher2`, `parent1`, `parent2`) with cryptographically random passwords written only to `.env.test` (never printed or committed).
  - `npm run cleanup:e2e` deletes only `e2e-*@earlylearn.test` accounts and their `teachers` / `profiles` rows.

---

## 2. E2E Test Suites Created
- `tests/e2e/auth.spec.js`:
  - Unauthenticated redirect checks (`/`, `/admin-dashboard`, `/teacher-dashboard`, `/student-dashboard` → `/login`) with zero `pageerror`s.
  - Wrong password error alert check.
  - Registration code blank/invalid check on `/signup`.
  - Full role login + redirect + logout cycle (runs when `.env.test` staging credentials are present).
- `tests/e2e/roles-access.spec.js`:
  - Cross-role URL denial matrix (`teacher` vs `/admin-dashboard` & `/student-dashboard`; `parent` vs `/admin-dashboard` & `/teacher-dashboard`).
  - QA rules assertions (`Announcements` label, 0 `Paminaw sa Bisaya` buttons, horizontal overflow check at `1280px` & `360px`).

---

## 3. Manual Steps Required to Execute Against Staging
1. Create a staging Supabase project and apply `supabase/migrations/001..012`.
2. Copy `.env.test.example` to `.env.test`, set `E2E_ALLOW=staging`, and fill in your staging `VITE_SUPABASE_URL`, `VITE_SUPABASE_ANON_KEY`, and `SUPABASE_SERVICE_ROLE_KEY`.
3. Seed staging test accounts: `npm run seed:e2e`
4. Run the full E2E suite: `npm run test:e2e` (or `npm run test:e2e:headed`)
5. Clean up `E2E-` data afterward: `npm run cleanup:e2e`
