# Section 3: System Administration and Security

## 3.1 Administrator Roles, Scopes & Governance `[IMPLEMENTED]`

EarlyLearn Hub enforces **least privilege across four operational roles**: three inside the application (`app_metadata.role` in `src/lib/roles.js`) and one at the cloud infrastructure layer:

1. **MSWD Administrator (`admin`)**: Municipal-wide governance account. Manages CDCs, curriculum guides/topics/skills, teacher approval/suspension/CDC assignment, parent and teacher oversight, scoped password resets (teachers & parents only), admin invitations, audit log inspection, generated reports, and email outbox logs. **Cannot** deactivate/demote self, delete the last active admin, choose/view plaintext user passwords, or sign up publicly.
2. **Day Care Teacher / CDW (`teacher`)**: Class- and CDC-scoped educator. Requires `teachers.status = 'approved'` and `is_active = true` (`is_approved_teacher()`). Manages class learners, parent link approvals/declines, registration code rotation/pause, learning materials, weekly topic assignments, submission grading/skill ratings/redo requests, and ECCD evaluations. **Cannot** reset parent passwords (`403` on Edge Function), delete submissions, edit MSWD curriculum guides/skills (`046`), or view other teachers' class rosters (`045`). Pending/rejected/suspended teachers receive `current_teacher_cdc_id() = NULL` and zero table access.
3. **Parent / Guardian (`student`)**: Household-scoped account. Enters a teacher's registration code to request linking one or more children (`link_parent_children_with_code`), monitors multiple linked children, views assigned activities/announcements/progress/badges for **confirmed (`approval_status = 'approved'`) children only**, uploads private activity files (`<= 25 MB`), and opts into email alerts. **Cannot** self-approve learners, edit teacher grades/badges, or view other learners.
4. **Technical System Administrator (IT Custodian)**: Holds Vercel, Supabase Project Owner, Docker host, Brevo, Google Cloud, and DNS credentials. Responsible for applying SQL migrations (`001–048`), deploying Edge Functions, rotating secrets, configuring Database Webhooks, running backups/restores, and monitoring Postgres logs.

> **Figure 9: Parent Dashboard Home & Multi-Child Switcher Placeholder** — Capture on route `/parent/home` logged in as `student` (approved parent with 2+ linked children if available), showing the `All Linked Children` cards, announcements, and progress summary.

---

## 3.2 User Account & Access Management Procedures `[IMPLEMENTED]`

### Procedure 3.2.1: Invite a New MSWD Administrator (Invite-Only) `[IMPLEMENTED]`
* **In App:** Log in as active `admin` → **Manage Users → Admins (`/admin/users/admins`)** → **Invite Admin** → enter colleague's real email (non-`@earlylearn.ph`) and expiry (`1–72` hours, default `24h`) → click **Generate Invite**. Copy the one-time link (`/admin-invite?code=...`) if email sending is disabled, or let the configured email provider send it.
* **Server Enforcement (`supabase/functions/admin-invite/index.ts`):** Hashes invite codes with `SHA-256` (`admin_invites.code_hash`), forbids self-invites and `@earlylearn.ph` emails, blocks accepting invites while signed into Google (`403`), logs `admin_invite_issued` / `admin_invite_accepted` / `admin_invite_revoked` / `admin_invite_deleted` in `audit.logs`, and notifies all other active admins.
* **Manage Existing Invites:** Use **Resend** (auto-revokes prior unused invite), **Revoke** (on `Pending` invites), or **Delete** (with confirmation modal) in **Recent Admin Invites**.

> **Figure 10: Admin Recent Admin Invites & Invite Modal Placeholder** — Capture on route `/admin/users/admins` logged in as `admin`, showing `Pending`/`Accepted`/`Revoked`/`Expired` status pills and `Resend`/`Revoke`/`Delete` actions (no unredeemed live token URL exposed).

### Procedure 3.2.2: Review, Approve, Reject, or Suspend a Teacher `[IMPLEMENTED]`
* **In App:** **Manage Users → Teachers (`/admin/users/teachers`)** → filter `Pending` → click **Details** to inspect assigned CDC and view appointment proof (`teacher-proofs` signed URL) → choose **Approve**, **Reject** (reason required), **Suspend** (reason required), or **Reactivate**.
* **Backend (`supabase/functions/teacher-approval/index.ts`):** Updates `auth.users.app_metadata.teacher_status`, `public.teachers.status` & `is_active`, ensures a `classes` row exists, auto-generates a unique registration code (`ELH-<CDC>-<SUFFIX>`) on approval, writes to `audit.logs`, and sends an in-app + opt-in email notification to the teacher.

> **Figure 11: Admin Manage Users Placeholder** — Capture on route `/admin/users/teachers` logged in as `admin`, showing the Teachers / Parents / Admins segment tabs, search/status filters, and row action controls (personal info masked).

### Procedure 3.2.3: Parent Code Linking & Teacher Enrollment Approval `[IMPLEMENTED]`
1. **Verify Teacher Code Health (Optional SQL Diagnostic):** Run `supabase/diagnostics/registration_codes.sql` to verify `would_pass_verify = true`.
2. **Parent Request:** Parent opens `/parent/home` (or `/signup` + dashboard onboarding), enters child details (`birthdate` validated within EarlyLearn Hub bounds), and submits the teacher's `registration_code`. Rate-limited `link_parent_children_with_code` (`031`/`035`/`045`/`046`) resolves `teacher_id`, `cdc_id`, `barangay_id`, and active `class_id` strictly server-side, creates `students` (`approval_status = 'pending'`), `student_parents`, and `enrollments`, and alerts the teacher.
3. **Teacher Decision (`/teacher/learners`):** Under **Pending Link Requests**, teacher clicks **Confirm Link** or **Decline** (reason required) → executes `teacher_review_child_link` RPC (`045`). Approving switches `students.approval_status = 'approved'`; declining sets `'rejected'` and `enrollments.status = 'dropped'` without hiding parent cancellation/retry.
4. **Code Rotation & Pause:** Teacher clicks **New Code** or **Disable Code** in **My Learners** (`set_teacher_registration_code_state`, `045`). Disabling/rotating blocks *new* sign-ups with the old code while keeping all already-enrolled learners intact.

> **Figure 12: Teacher My Learners & Registration Code Placeholder** — Capture on route `/teacher/learners` logged in as `teacher`, showing the Class Registration Code card (`New Code` / `Disable Code`) and active learners roster cleanly separated from pending requests (names masked).

### Procedure 3.2.4: Scoped Password Resets & Direct Parent Provisioning `[IMPLEMENTED]`
* **Rules (`docs/ADMIN_USERS_AND_ACCESS.md`):** No actor chooses passwords for another user. Server generates a 12-char CSPRNG one-time secret (`admin-reset-password` or `create-parent`), returned **once** (never stored in DB or `localStorage`), sets `app_metadata.must_change_password = true` with expiry (`60 min` reset / `24h` new parent), revokes active sessions (`signOut(..., 'global')`), enforces rate limits (`10/hr` actor, `3/hr` target), and logs `password_reset`.
* **Who Can Reset Whom:** **Admin** → Teachers & non-Google Parents only (`403` for Admins or self). **Teacher** → **Forbidden (`403`)**; teachers can only *provision* a brand-new parent/learner via **My Learners → Create Parent Account** (`create-parent`). **Admins** recover their own passwords solely via Supabase Auth email recovery on `/login`.
* **First Login Completion:** User signs in on `/login` → enters new password matching `passwordPolicy.js` → `complete-password-change` Edge Function clears `must_change_password` in `app_metadata`, `profiles`, and `teachers`.

### Procedure 3.2.5: Deactivate, Archive, or Permanently Delete Accounts `[IMPLEMENTED]`
* **Admin Account Action (`admin-account-action`):** Active admin deactivates/reactivates another `admin` in **Manage Users → Admins**. Protected by `trg_guard_admin_self_and_last_admin` (`014`), preventing self-deactivation or removing the last active admin.
* **Teacher / Parent Archive or Permanent Delete (`delete-teacher`):**
  * **Archive (Reversible):** Bans user (`876000h`), sets `is_active = false` / `teachers.status = 'archived'`, revokes sessions, and preserves historical assessments/submissions. Optionally reassigns active classes to another teacher.
  * **Permanent Delete:** Requires exact full-name confirmation (`confirmName`), requires class reassignment or explicit `deleteClassData` confirmation when active learners exist, removes dependent records (`submission_teacher_feedback`, `topic_skill_ratings`, `submissions`, `eccd_assessments`, `assignments`, `materials`, `classes`, `email_outbox`, `notifications`, `profiles`), cleans private Storage files, unsubscribes Brevo contact, and deletes the `auth.users` account.
* **Diagnostic & Batch Cleanup (`scripts/cleanup-sample-accounts.mjs`, `supabase/diagnostics/incomplete_signups.sql`):** Dry-run by default; requires explicit `--execute` and `--ids=...` to remove test accounts safely.

### Procedure 3.2.6: Troubleshooting Missing Role Claims `[IMPLEMENTED]`
If an approved user sees `"Account role claim is not configured"`:

1. Have the user sign out and sign back in (`Login.jsx` performs one `refreshSession()` retry).
2. In SQL Editor, run `supabase/diagnostics/incomplete_signups.sql` to check whether `auth.users.raw_app_meta_data ->> 'role'` matches `public.profiles.role`.
3. For non-admin users, updating/re-triggering `public.profiles` runs `trg_sync_non_admin_role_claim` (`024`); for admins, confirm `raw_app_meta_data` has `{"role":"admin"}` via `auth.admin.updateUserById`.

> **Figure 13: Teacher Check Submissions & Skill Rating Placeholder** — Capture on route `/teacher/submissions` logged in as `teacher`, showing the submission queue, signed media preview modal, skill rating selector (`Not yet`–`Mastered`), and `Ask to Redo` control.

---

## 3.3 Role-Permission Matrix `[IMPLEMENTED]`

Derived directly from `supabase/migrations/005`, `014`, `016`, `018`, `020`, `025`, `037`, `044`, `045`, `046`, `src/lib/routes.js`, and Edge Functions:

| Module / Resource | Anonymous (`anon`) | Parent (`student`) | Teacher (`teacher`, approved) | MSWD Admin (`admin`, active) |
|---|---|---|---|---|
| **Public Routes & CDC Dropdown** (`/login`, `/signup`, `list_public_cdcs`, `verify_teacher_registration_code`) | Read/RPC only (rate-limited) | Read/RPC | Read/RPC | Full |
| **`barangays` & `child_development_centers`** | `list_public_cdcs` RPC only | Read active CDCs/barangays | Read active CDCs/barangays | Full CRUD + soft-delete/restore |
| **`curricula`, `topics`, `topic_skills`** | None | Read topics via enrolled `assignments` only | Read **assigned** guides only (`046`) | Full CRUD + archive (`admin_remove_or_archive_topic_skill`) |
| **`assignments` & `materials`** | None | Read active/published items in enrolled class | CRUD on **own classes** only | Full Read/Write + program monitoring |
| **`students` & `enrollments`** | None | Read own linked children (`student_parents`); update birthdate (`parent_update_child_birthdate`); request link (`link_parent_children_with_code`) | Read/update learners in **own active classes**; review pending link requests; Withdraw/Transfer | Full Read + `update_learner_and_guardian` + Manage Users |
| **`submissions`, `submission_files`, `topic_skill_ratings`, `student_badges`** | None | Submit/resubmit **own confirmed child** (`submit_child_activity`); read own child's files (signed URL), ratings & badges | Read own class submissions; check/rate (`review_submission_and_rate`), request redo (`ask_submission_redo`); **no DELETE** | Aggregate summary (`get_admin_progress_summary`) + RLS select |
| **`announcements`** | None | Read class/CDC/child-targeted items for enrolled classes | Create/edit/delete for **own classes/learners** | Full municipal/CDC CRUD |
| **`eccd_assessments`** | None | Read own child's assessments | Create/update for own class learners | Municipal read/monitoring |
| **`admin_invites` & `admin-account-action`** | Accept invite with one-time code only | **Denied (403 / 0 rows)** | **Denied (403 / 0 rows)** | Full lifecycle (no self-target or last-admin lock) |
| **`generated_reports` & Python Service** | None | **Denied (403)** | Read/Insert **own** generated reports; download class reports | Read/Insert **all** reports + municipal exports |
| **`audit.logs`, `app_settings`, `email_outbox`, `registration_code_attempts`** | None (`log-auth-attempt` rate-limited Edge Function for failed login) | **Denied (0 rows)** (`app_settings` table Admin only; `get_report_signatories` narrow read) | **Denied (0 rows)** (`app_settings` table Admin only; `get_report_signatories` narrow read) | Read-only `/admin/audit-logs` & CSV export (`audit.logs` append-only); Admin CRUD on `app_settings` |

> **Table 3.1:** Authoritative Role-Permission Matrix Verified Against Database RLS and Edge Functions.

---

## 3.4 Implemented Security Controls & Data Privacy Compliance `[IMPLEMENTED]`

1. **Server-Trusted Authorization & Cycle-Free RLS (`020`, `045`):** Client-side guards (`ProtectedRoute.jsx`) decode JWT `app_metadata.role` (`roles.js`), never `user_metadata` or `profiles.role` alone. Database RLS prevents privilege escalation (`guard_profile_sensitive_columns` trigger in `045` blocks non-admins from changing `profiles.role`, `is_active`, or `must_change_password`), and all cross-table policies invoke cycle-free `SECURITY DEFINER` helpers (`SET search_path = ''`, `(select auth.uid())`) to eliminate `42P17` recursion.
2. **Authentication, Password Policy & Rate Limiting:**
   * Shared policy (`src/lib/passwordPolicy.js`): `>= 8` chars (`12` recommended, `72` max bcrypt cap), blocks common/breached dictionary words (with leetspeak normalization like `P@ssw0rd` and municipal terms like `earlylearn`/`manolofortich`), keyboard sequences, and repetitive patterns.
   * Edge Function and RPC rate limits: `15/10m` on teacher registration code checks (`022`), `5/hr` per IP on `teacher-register`, `10/hr` on `admin-invite`, `20/hr` on `create-parent`, `10/hr` actor & `3/hr` target on `admin-reset-password`, and `60/min` per IP on the Python report service (`security.py`).
3. **Storage, Media & Transport Security:** Private buckets (`teacher-materials`, `student-submissions`, `teacher-proofs`) enforce `25 MB` / `10 MB` ceilings and short-lived signed URLs (`mediaStorage.js`), auto-re-signing stale URLs cleanly. `vercel.json` enforces `HTTPS` (`upgrade-insecure-requests`), `X-Frame-Options: DENY`, `X-Content-Type-Options: nosniff`, `Permissions-Policy: camera=(), microphone=(), geolocation=()`, and strict CSP with self-hosted Lottie WASM. Open redirects on `?next=` are blocked by `isPathAllowedForRole()` in `src/lib/routes.js`.
4. **RA 10173 (Philippine Data Privacy Act of 2012) Safeguards:**
   * Timestamped Data Privacy Notice acceptance is enforced during signup and Google onboarding, and `/privacy` plus contact email (`mswdo@manolofortich.gov.ph`) appear on all public and dashboard pages (`AppIdentityFooter.jsx`).
   * **Email & Notification Minimization:** Email outbox (`email_outbox`), `audit.logs`, and Brevo contact sync (`FIRSTNAME`, `ROLE`, `CLASS_OR_CDC` only) **never** transmit children's full names, evaluation scores, teacher feedback text, or health details outside authenticated Supabase sessions.

---

## 3.5 Security Incident Response Checklist `[PROPOSED]`

| Phase | Action Steps | Owner | Status |
|---|---|---|---|
| **1. Detect & Contain** | Suspect leaked key (`BREVO_API_KEY`, `SUPABASE_SERVICE_ROLE_KEY`), unauthorized admin change, or spam spike? **Immediately disable outbound email** (`npx supabase secrets set EMAIL_NOTIFICATIONS_ENABLED=false`), suspend suspect account via **Manage Users** (or ban in Supabase Auth), and capture browser/Edge logs. | MSWDO Admin / IT | **`[IMPLEMENTED]` kill switch / `[PROPOSED]` playbook** |
| **2. Investigate** | Open **`/admin/audit-logs`** (or query `audit.logs` `ORDER BY occurred_at DESC`), `registration_code_attempts`, and `email_outbox` for anomalous spikes; check Supabase **Auth Logs** and **Postgres Logs**. | IT SysAdmin | **`[IMPLEMENTED]`** |
| **3. Eradicate & Rotate** | Rotate compromised API keys (`BREVO_API_KEY`, `EMAIL_SIGNING_SECRET`, `EMAIL_WEBHOOK_SECRET`, or Supabase `JWT Secret` / `service_role` in Project Settings) and revoke affected sessions (`auth.admin.signOut(..., 'global')`). | IT SysAdmin | **`[DOCUMENTED, NOT TESTED]`** |
| **4. Recover & Notify** | Verify system integrity with Section 2.9 smoke tests; if personal/child data was breached, follow NPC Circular 16-03 (**72-hour notification** assessment to NPC and affected guardians via MSWDO). | MSWDO Head / IT | **`[PROPOSED]`** |

> **Table 3.2:** Security Incident Response Playbook (aligned with RA 10173 & NPC breach notification rules).

---

## 3.6 Administrative Command & Diagnostic Tool Reference `[IMPLEMENTED]`

| Tool / Command | Purpose | Caution / Risk Note |
|---|---|---|
| `npm run dev` / `npm run build` / `npm run preview` | Run Vite dev server (`5173`), compile production `dist/`, or preview locally. | Never bake `SERVICE_ROLE` keys into `.env` before `npm run build`. |
| `npm test` / `npm run test:api` | Execute Vitest unit/RLS matrix tests and Node API smoke runner. | Run `test:api` only against local/staging test stacks (`TEST_RUN_ALLOW`). |
| `npm run check:palette` / `node scripts/check-contrast-tokens.mjs` | Verify Tailwind custom tokens and WCAG AA (`>= 4.5:1`) contrast compliance. | Read-only static check. |
| `node scripts/bootstrap-first-admin.mjs` | Provision the initial active `admin` on a fresh database. | Exits if any active admin already exists; unset `SUPABASE_SERVICE_ROLE_KEY` afterward. |
| `node scripts/cleanup-sample-accounts.mjs [--execute --ids=...]` | List or delete synthetic/test accounts (`test_*`, `e2e-*`). | **Dry-run by default**; verify list before passing `--execute`. |
| `node scripts/migrate_chunked_media_to_storage.mjs [--apply]` | Migrate legacy `[MEDIA_CHUNK]` material payloads into `teacher-materials` Storage. | Dry-run by default; back up DB before `--apply`. |
| `npx supabase link --project-ref <SUPABASE_PROJECT_REF>` | Link local repo CLI to target cloud Supabase project. | Double-check ref so staging commands never hit production. |
| `npx supabase secrets list` / `secrets set K=V` | Inspect secret names/digests or update Edge Function secrets. | Values are write-only; never paste keys into Git or docs. |
| `npx supabase functions deploy <name>` | Deploy Deno Edge Functions (`admin-invite`, `delete-teacher`, etc.). | Verify `config.toml` `verify_jwt` setting matches function auth design. |
| `NOTIFY pgrst, 'reload schema';` | Refresh PostgREST API schema cache after DDL changes. | Required after table renames, new columns, or new RPCs (`028`). |
| `supabase/diagnostics/*.sql` (`12` scripts; see **Appendix F**) | Inspect live DB counts, schema mismatches, duplicate CDCs, incomplete sign-ups, rename leftovers, and profile conflicts. | **11 are read-only `SELECT`s**; review Section 1 before running Section 2 of `merge_and_soft_delete_duplicate_cdcs.sql`. |

> **Table 3.3:** Verified CLI, Script, SQL, and Diagnostic Command Reference.
