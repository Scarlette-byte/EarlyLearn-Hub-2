# Fix: `cdcs` -> `child_development_centers` Rename Leftovers & Sign-Up Repair

## 1. Database Functions Still Referencing `public.cdcs`
- **Cause:** Migration 027 renamed `public.cdcs` to `public.child_development_centers`, but three `SECURITY DEFINER` functions still referenced `public.cdcs`:
  - `public.list_public_cdcs()` (`016_teacher_approval_and_status.sql`)
  - `public.verify_teacher_registration_code(p_code text, p_client_key text DEFAULT 'web')` (`022_registration_codes_and_rate_limit.sql`)
  - `public.sync_parent_signup_to_normalized(...)` (`024_fix_signup_roles_and_links.sql`, plus a stale 7-arg overload from `023_age_brackets_and_legacy_learners_backfill.sql`)
- **Fix:**
  - Created `supabase/diagnostics/rename_leftovers.sql` (read-only) to list any function, view, trigger, or RLS policy still referencing `cdcs`, and to print the current cloud definitions of the three functions.
  - Created `supabase/migrations/029_fix_rename_leftovers_and_repair_signups.sql` to recreate all three functions against `public.child_development_centers` with their existing `SECURITY DEFINER`, `SET search_path`, and `GRANT EXECUTE` permissions.
- **How I can check it myself:** Run `supabase/diagnostics/rename_leftovers.sql` before and after applying Migration 029. After Migration 029, sections 1–4 should return 0 rows.

## 2. Duplicate Function Overloads & Client RPC Cleanup
- **Cause:**
  - `verify_teacher_registration_code` had a 1-arg (`012`) and 2-arg (`022`) history, and `learnersService.js` tried 2-arg then fell back to 1-arg.
  - `sync_parent_signup_to_normalized` had both a 7-arg (`023`) and 8-arg (`024`) overload in the database. `SignUp.jsx` calls the 8-arg overload; no trigger calls it.
- **Fix:**
  - Migration 029 drops all overloads of both functions and recreates only `verify_teacher_registration_code(p_code text, p_client_key text DEFAULT 'web')` and `sync_parent_signup_to_normalized(p_parent_id uuid, p_parent_name text, p_parent_phone text, p_child_name text, p_child_age text DEFAULT '3-3.11', p_cdc_id uuid DEFAULT NULL, p_class_id uuid DEFAULT NULL, p_registration_code text DEFAULT NULL)`.
  - Updated `src/lib/learnersService.js` to call `verify_teacher_registration_code` once with `{ p_code, p_client_key }`.
- **How I can check it myself:** Run section 5 of `supabase/diagnostics/rename_leftovers.sql` after Migration 029 and confirm each function has exactly one signature.

## 3. Incomplete Parent Sign-Ups Repair
- **Cause:** Because `sync_parent_signup_to_normalized` failed with `relation "public.cdcs" does not exist`, parent sign-ups after the rename created `auth.users` rows without complete `profiles`, `parents`, `students`, `student_parents`, or `enrollments` rows.
- **Fix:**
  - Created `supabase/diagnostics/incomplete_signups.sql` (read-only) to list incomplete parent/student accounts with masked contacts, created date, and missing rows.
  - Added an idempotent, no-delete repair block in Migration 029 that re-runs `sync_parent_signup_to_normalized` from `auth.users.raw_user_meta_data` and logs `MANUAL_FOLLOWUP` notices for any account missing a valid `registration_code`.
- **How I can check it myself:** Run `supabase/diagnostics/incomplete_signups.sql` before Migration 029, apply Migration 029 (reviewing `NOTICE` output for any `MANUAL_FOLLOWUP` user IDs), then re-run `incomplete_signups.sql`.

## 4. Error Handling (No More Disguised Server Faults)
- **Cause:**
  - `learnersService.js` (`verifyTeacherRegistrationCode`) caught RPC errors and fell through to `"This code isn't active..."`.
  - `SignUp.jsx` did not check `{ error }` from `sync_parent_signup_to_normalized`, leaving half-built accounts with no error shown.
  - `TeacherSignUp.jsx` (`list_public_cdcs`) silently ignored RPC errors.
- **Fix:**
  - `verifyTeacherRegistrationCode` now distinguishes `(a)` invalid/inactive code, `(b)` `rate_limited`, and `(c)` server/system failure (`reason: 'server_error'`, message `"We couldn't verify the code right now. Please try again in a few minutes or contact MSWDO."`, with `console.error` logging).
  - `SignUp.jsx` checks `syncErr`, logs `signup_sync_failed` via `log_event`, signs out the partial session, and shows a clear error message.
  - `TeacherSignUp.jsx` logs `list_public_cdcs` errors and displays an error message to the user.
- **How I can check it myself:** Temporarily test with an invalid code (shows `"This code isn't active..."`), and confirm `npm run build` succeeds.

## 5. Prevention
- **Fix:**
  - Added `docs/APPLY_ORDER.md` requiring `supabase/diagnostics/rename_leftovers.sql` after any table/column rename.
  - Added `src/lib/tableNames.js` (`TABLES`) for shared table name constants.
- **How I can check it myself:** Review `docs/APPLY_ORDER.md` and `src/lib/tableNames.js`.
