# Supabase SQL & RLS Tests

These scripts verify Row Level Security policies, cross-role isolation, curriculum read-only enforcement, target-specific announcement scoping, badge/progress calculations, and ECCD age helpers directly inside Postgres.

> **SAFETY WARNING:** Run these **ONLY** against your separate **TEST** Supabase project (never against production). Each script wraps all operations in `BEGIN; ... ROLLBACK;` so no test rows persist, and raises an error immediately (`RAISE EXCEPTION`) if any security or logic invariant fails.

---

## Option A — Run via `psql` (Recommended)

Verify your connection string points to your **TEST** project ref first, then run:

```bash
psql "$TEST_SUPABASE_DB_URL" -v ON_ERROR_STOP=1 -f supabase/tests/01_rls_and_security.sql
psql "$TEST_SUPABASE_DB_URL" -v ON_ERROR_STOP=1 -f supabase/tests/02_progress_badges_and_age.sql
```

Expected output at the end of each script:
- `NOTICE: PASS: All SQL & RLS Security Suite 01 assertions succeeded cleanly.`
- `NOTICE: PASS: All SQL Verification Suite 02 assertions succeeded cleanly.`

## Option B — Run via TEST Supabase SQL Editor

1. Confirm the dashboard URL project ref matches your **TEST** project (not production).
2. Paste the contents of `supabase/tests/01_rls_and_security.sql` and click **Run**.
3. Verify the `Messages` pane prints `PASS: ...` and zero errors.
4. Repeat for `supabase/tests/02_progress_badges_and_age.sql`.
