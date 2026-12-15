# Section 7: Appendices, Status Summary & Technical References

## Appendix A: Complete Environment Variable Catalog (Names Only)

| Variable Name | Layer | Purpose |
|---|---|---|
| `VITE_SUPABASE_URL` | Frontend (Vite / Vercel) | Public Supabase project URL `https://<SUPABASE_PROJECT_REF>.supabase.co` |
| `VITE_SUPABASE_ANON_KEY` | Frontend (Vite / Vercel) | Public Supabase anonymous API key |
| `VITE_REPORT_SERVICE_URL` | Frontend (Vite / Vercel) | Optional HTTPS base URL for `services/reports` |
| `SUPABASE_URL` | CLI / Edge / Report Service | Backend project URL |
| `SUPABASE_ANON_KEY` | Report Service | Anon key forwarded with caller JWT to PostgREST/Auth |
| `SUPABASE_SERVICE_ROLE_KEY` | CLI / Scripts / Edge (Secret) | Privileged service key (never in `VITE_*` or Git) |
| `SUPABASE_JWT_SECRET` | Report Service (Secret) | HS256 JWT verification secret (`security.py`) |
| `APP_ORIGIN` | Edge Functions & Report Service | Allowed frontend origin(s) for CORS & email links |
| `RATE_LIMIT_PER_MIN` | Report Service | Requests/min/IP limit (`60` default) |
| `EMAIL_NOTIFICATIONS_ENABLED` | Edge Functions | Kill switch (`true` / `false`) |
| `EMAIL_PROVIDER` | Edge Functions | `brevo` or `resend` |
| `BREVO_API_KEY` | Edge Functions (Secret) | Brevo REST API v3 key (`xkeysib-...`) |
| `RESEND_API_KEY` | Edge Functions (Secret) | Resend API key (`re_...`, fallback/alt provider) |
| `EMAIL_FROM` / `BREVO_SENDER_EMAIL` | Edge Functions | Verified sender address |
| `EMAIL_REPLY_TO` | Edge Functions | Reply-to inbox address |
| `EMAIL_DAILY_CAP` | Edge Functions | Daily outbound ceiling (`250` default) |
| `EMAIL_SIGNING_SECRET` | Edge Functions (Secret) | HMAC secret for one-click unsubscribe URLs |
| `EMAIL_WEBHOOK_SECRET` | Edge Functions & DB Webhook (Secret) | Authenticates `email_outbox` `INSERT` webhook (`x-webhook-secret`) |
| `BREVO_WEBHOOK_SECRET` | Edge Functions (Secret) | Authenticates inbound `brevo-webhook` events |
| `BREVO_LIST_ID` / `BREVO_TEMPLATE_*` | Edge Functions (Optional) | Optional Brevo contact list and 4 template IDs |
| `ADMIN_EMAIL` / `ADMIN_NAME` / `ADMIN_PASSWORD` | `bootstrap-first-admin.mjs` | One-time initial admin creation inputs |

---

## Appendix B: Complete SQL Migration Inventory (`001–048`, Apply in Numeric Order)

| # | Migration File | One-Line Purpose |
|---|---|---|
| `001` | `001_core_locations_and_users.sql` | Core tables: `barangays`, `cdcs` (later renamed in `027`), `profiles`, `teachers`, `parents` + `pgcrypto`. |
| `002` | `002_students_classes_enrollments.sql` | Normalized `students`, `student_parents`, `classes`, and `enrollments` tables + indexes. |
| `003` | `003_learning_and_submissions.sql` | `curricula`, `topics`, `assignments`, `materials`, `submissions`, `submission_files`, `announcements`. |
| `004` | `004_eccd_and_consents.sql` | `eccd_assessments` (`BOSY`/`MOSY`/`EOSY`) and guardian `consents` tables. |
| `005` | `005_rls_policies.sql` | Initial Row-Level Security policies across core tables (revokes `anon` table access). |
| `006` | `006_seed_barangays_and_cdcs.sql` | Idempotent seed of the 22 Manolo Fortich barangays and initial CDC catalog. |
| `007` | `007_storage_buckets_and_rls.sql` | Private storage buckets `teacher-materials` and `student-submissions` (25 MB limit) + storage RLS. |
| `008` | `008_notifications_and_triggers.sql` | `notifications` table, `create_notification()` RPC, and initial event triggers. |
| `009` | `009_audit_logs.sql` | Append-only `audit.logs` schema/table, mutation triggers, and `log_event()` RPC. |
| `010` | `010_dashboard_aggregates.sql` | Initial `security_invoker = true` summary views for Admin, Teacher, and Student dashboards. |
| `011` | `011_categories_icon_keys.sql` | Standardizes `categories` icon keys and metadata. |
| `012` | `012_qa_feedback_fixes.sql` | Adds `admin_invites`, `submission_feedback`, registration code lookup fixes, and QA schema constraints. |
| `013` | `013_nutritional_and_mapping.sql` | Learner nutritional/mapping columns (`weight_kg`, `height_cm`, household flags) and health RLS. |
| `014` | `014_single_admin_role_and_safeguards.sql` | Consolidates `superadmin` into single `admin` role + `trg_guard_admin_self_and_last_admin`. |
| `015` | `015_password_scrub_and_resets.sql` | Scrubs legacy plaintext credentials in packed fields and flags affected accounts for reset. |
| `016` | `016_teacher_approval_and_status.sql` | Adds teacher `status` (`pending|approved|rejected|suspended`), `proof_path`, and `teacher-proofs` bucket (`10 MB`). |
| `017` | `017_qa_round2_fixes.sql` | Adds `deleted_at` soft-delete, `cdc_monitoring_reports`, and enrollment withdrawal/transfer audit columns. |
| `018` | `018_admin_round3_fixes.sql` | Adds `curriculum_guide_assignments`, strict guide RLS, and `update_learner_and_guardian()` RPC. |
| `019` | `019_email_notifications.sql` | Creates `user_notification_settings`, `email_outbox`, `mask_email()`, and `enqueue_notification_email()`. |
| `020` | `020_rls_recursion_fix.sql` | Eliminates `42P17` RLS recursion via cycle-free `SECURITY DEFINER` helpers (`SET search_path = ''`). |
| `021` | `021_brevo_email_integration.sql` | Adds Brevo `delivery_status` (`unsubscribed|hard_bounce|blocked|spam`) and outbox priority ordering. |
| `022` | `022_registration_codes_and_rate_limit.sql` | Backfills registration codes, adds `normalize_registration_code()`, `registration_code_attempts` (`15/10m` limit). |
| `023` | `023_age_brackets_and_legacy_learners_backfill.sql` | Adds `compute_eccd_age_bracket()`, idempotent legacy `learners` backfill, and refreshes aggregate views. |
| `024` | `024_fix_signup_roles_and_links.sql` | Adds `trg_sync_non_admin_role_claim`, repairs child-overwritten parent names, and server-side code linking. |
| `025` | `025_cross_dashboard_sync_and_reports.sql` | Creates `v_cdc_enrollment_counts`, `generated_reports`, and adds 14 tables to `supabase_realtime`. |
| `026` | `026_notifications_triggers_and_retention.sql` | Complete event notification triggers, active-class parent scoping, unread index, and `archive_old_notifications(90)`. |
| `027` | `027_rename_cdcs_to_child_development_centers.sql` | Renames `public.cdcs` → `public.child_development_centers`, constraints, views, and Realtime entry (preserving `cdc_id`). |
| `028` | `028_schema_alignment_and_eccd_updated_at.sql` | Ensures `deleted_at` on CDCs, adds `eccd_assessments.updated_at` trigger, and runs `NOTIFY pgrst, 'reload schema'`. |
| `029` | `029_fix_rename_leftovers_and_repair_signups.sql` | Replaces any remaining `cdcs` references in functions, drops stale overloads, repairs incomplete signups. |
| `030` | `030_repair_parent_child_names.sql` | Repairs student names overwritten by parent names from `auth.users.raw_user_meta_data ->> 'child_name'`. |
| `031` | `031_unified_signup_and_parent_onboarding.sql` | Adds `link_parent_children_with_code` and `cancel_pending_child_link` RPCs; revokes anon code probing. |
| `032` | `032_google_oauth_setup.sql` | Adds `complete_google_signup()` RPC (`parent` / `teacher` only; never `admin`). |
| `033` | `033_fix_profile_triggers_and_manual_signup.sql` | Fixes triggers referencing nonexistent `profiles.approval_status` and makes Google setup idempotent. |
| `034` | `034_fix_link_parent_children_ambiguous_student_id.sql` | Resolves `#variable_conflict` ambiguous `student_id` in `link_parent_children_with_code`. |
| `035` | `035_fix_enrollment_and_cancel_constraints.sql` | Aligns enrollment/student status checks (`dropped` / `pending` / `approved` / `rejected`). |
| `036` | `036_fix_notifications_body_column.sql` | Aligns notification inserts to `public.notifications(body, link)` schema. |
| `037` | `037_fix_teacher_students_rls_and_materials.sql` | Adds `is_teacher_of_student_or_cdc` and cycle-free `materials` / `categories` RLS. |
| `038` | `038_prevent_auto_parent_on_google_oauth.sql` | Stops auto-assigning `student` role before new Google OAuth users select a role on `/auth/setup`. |
| `039` | `039_fix_google_teacher_setup.sql` | Persists `position_title` and guards notification triggers in `complete_google_signup`. |
| `040` | `040_fix_teachers_full_name_in_google_signup.sql` | Populates `teachers.full_name` during `complete_google_signup`. |
| `041` | `041_fix_teachers_barangay_in_google_signup.sql` | Populates `teachers.barangay` text from `barangays.name` during `complete_google_signup`. |
| `042` | `042_fix_teachers_email_and_contact_in_google_signup.sql` | Populates `teachers.email` and `contact_number` during `complete_google_signup`. |
| `043` | `043_restore_email_enqueue_in_triggers.sql` | Restores non-blocking `enqueue_notification_email()` calls across assignment/material/announcement/link triggers. |
| `044` | `044_curriculum_to_progress_flow.sql` | Extends `topics`/`assignments`/`submissions`, adds `topic_skills`, `topic_skill_ratings`, `student_badges`, and atomic RPCs. |
| `045` | `045_invite_flows_and_learners_audit_fixes.sql` | Hardens `profiles` write guards (`guard_profile_sensitive_columns`), class-scoped teacher RLS, and `teacher_review_child_link`. |
| `046` | `046_client_fixes_batch.sql` | Enforces teacher read-only curriculum RLS, student-targeted announcements, `||META:` data migration, and birthdate validation. |
| `047` | `047_fix_children_count_and_remove_unlinked_students.sql` | Removes 8 confirmed unlinked legacy rows in `students` and filters teacher/admin IDs out of KPI views. |
| `048` | `048_fix_submissions_schema_rls_and_storage.sql` | Aligns pre-003 `submissions` columns/FKs, fixes `student_submissions_teacher_read` storage policy, drops stale policies. |

*(Rollback scripts available in `supabase/rollbacks/`: `027_rollback_child_development_centers_to_cdcs.sql`, `047_rollback_fix_children_count.sql`.)*

---

## Appendix C: Supabase Edge Functions Inventory (`supabase/functions/`)

| Function Name | Invocation Method & Auth | Primary Responsibility |
|---|---|---|
| `admin-account-action` | `POST`, active `admin` JWT | Deactivate/reactivate another `admin` (blocks self/last admin); revokes sessions + logs `audit.logs`. |
| `admin-invite` | `POST`, `admin` JWT (`issue`, `resend`, `revoke`, `delete`) or public code (`accept`) | Full invite-only admin onboarding lifecycle; hashes codes (`SHA-256`), sends email, blocks Google Sign-In accept (`403`). |
| `admin-reset-password` | `POST`, active `admin` JWT (`403` for teachers/parents) | Generates 12-char CSPRNG 60-min temp password for teachers/non-Google parents; global sign-out; rate-limited. |
| `brevo-webhook` | `POST`, `BREVO_WEBHOOK_SECRET` | Handles Brevo `unsubscribed`, `hard_bounce`, `blocked`, `spam` events and updates `user_notification_settings`. |
| `complete-password-change` | `POST`, authenticated JWT | Clears `must_change_password` in `app_metadata`, `profiles`, and `teachers` after forced password update. |
| `create-admin` | `POST` → `410 Gone` | Deprecated endpoint permanently disabled in favor of `admin-invite` / `bootstrap-first-admin.mjs`. |
| `create-parent` | `POST`, active `admin` or approved `teacher` JWT | Server-creates parent account (CSPRNG 24h temp password) + normalized `students`, `student_parents`, `enrollments`. |
| `delete-teacher` | `POST`, active `admin` JWT | Archives or permanently deletes a teacher/parent, cleaning FKs, Storage objects, Brevo contact, and `auth.users`. |
| `notification-email-preferences` | `POST`, user JWT (`set_email`, `update_prefs`) or public token (`verify`, `unsubscribe`) | Manages opt-in notification email verification (24h SHA-256 token), category prefs, and Brevo contact sync. |
| `send-notification-emails` | `POST`, `x-webhook-secret` / `service_role` / `admin` JWT (`self_check` + queue) | Batches 15-min email digests from `email_outbox`, enforces `250/day` cap + rate limits, calls Brevo/Resend. |
| `teacher-approval` | `POST`, active `admin` JWT | Approves/rejects/suspends/reactivates teacher applicants; sets `app_metadata.teacher_status`, creates `classes` + code. |
| `teacher-register` | `POST`, public (IP rate-limited `5/hr`) | Self-registration for teachers (`pending`), sets `app_metadata.role = 'teacher'`, uploads proof to `teacher-proofs`. |
| `_shared/emailProvider.ts` | Internal library module | Provider abstraction (`BrevoEmailProvider` / `ResendEmailProvider`), HTML escaping, HMAC tokens, Brevo contact sync. |

---

## Appendix D: NPM, CLI & Report Service Cheat Sheet

```powershell
# Frontend development, build & verification
npm install
npm run dev                  # Vite dev server (http://localhost:5173)
npm run build                # Compile production bundle into dist/
npm run preview              # Preview compiled dist/ bundle locally
npm test                     # Run Vitest unit & RLS matrix tests
npm run check:palette        # Verify palette token adherence

# Supabase CLI & Secrets
npx supabase login
npx supabase link --project-ref <SUPABASE_PROJECT_REF>
npx supabase secrets list
npx supabase secrets set KEY="VALUE"
npx supabase functions deploy <function-name>
npx supabase db dump --linked -f backup_$(Get-Date -Format 'yyyyMMdd').sql

# Python Report Service (services/reports)
uvicorn main:app --host 0.0.0.0 --port 8001 --reload
docker build -f services/reports/Dockerfile -t earlylearn-reports .
docker run --rm -p 8001:8001 --env-file services/reports/.env earlylearn-reports
```

---

## Appendix E: Database Table Dictionary (`public` & `audit` Schemas)

| Table | Purpose | Key Columns | RLS Summary |
|---|---|---|---|
| `barangays` | Canonical 22 barangays of Manolo Fortich | `id`, `name`, `municipality`, `province` | Authenticated SELECT; Admin all |
| `child_development_centers` | CDCs & Learning Centers (renamed from `cdcs` in `027`) | `id`, `barangay_id`, `name`, `status`, `capacity`, `deleted_at` | Authenticated SELECT (`deleted_at IS NULL`); Admin all |
| `profiles` | Adult user accounts (`1:1` `auth.users`) | `id`, `email`, `full_name`, `role`, `is_active`, `must_change_password` | Own row + teacher-linked parents + Admin; protected columns via trigger (`045`) |
| `teachers` | Teacher accreditation, CDC & registration code | `id`, `cdc_id`, `status`, `registration_code`, `registration_code_active`, `proof_path` | Own row; Admin all (anon via safe RPCs only) |
| `parents` | Guardian metadata | `id`, `occupation`, `address`, `preferred_contact` | Own row; Teacher CDC/class; Admin all |
| `students` | Pre-K learner records | `id`, `first_name`, `middle_name`, `last_name`, `birthdate`, `cdc_id`, `approval_status` | Linked parents (`student_parents`); owning teacher; Admin all |
| `student_parents` | M:N link between children and guardians | `student_id`, `parent_id`, `relationship`, `is_primary_contact` | Own parent links; owning teacher; Admin all |
| `classes` | Active CDC classrooms per school year | `id`, `cdc_id`, `teacher_id`, `level`, `school_year`, `is_active` | Teacher owner; enrolled parents (`class_ids_for_parent`); Admin all |
| `enrollments` | Learner enrollment status history | `id`, `student_id`, `class_id`, `status` (`active|transferred|completed|dropped`), `withdrawn_at` | Teacher owner; own child parent; Admin all |
| `curricula`, `topics`, `topic_skills` | MSWD curriculum guides, units & ECCD skills | `id`, `title`, `level`, `quarter`, `eccd_reference`, `archived_at` | Admin write; assigned teacher read-only; enrolled parent topic read |
| `curriculum_guide_assignments` | Assigns guides to teachers/CDCs/classes | `curriculum_id`, `teacher_id`, `cdc_id`, `class_id` | Admin all; assigned teacher SELECT |
| `assignments` & `materials` | Weekly class tasks & learning resources | `id`, `topic_id`, `class_id`, `teacher_id`, `material_id`, `content_url`, `archived_at` | Teacher own class; confirmed enrolled parents (`SELECT`) |
| `submissions` & `submission_files` | Multi-attempt learner work & Storage paths | `assignment_id`, `student_id`, `attempt_number`, `is_current`, `status`, `file_url` | Confirmed parent insert/read; owning teacher select/rate (no DELETE) |
| `topic_skill_ratings` & `submission_teacher_feedback` | Skill ratings (`0..3`) & teacher review notes | `submission_id`, `student_id`, `skill_id`, `level`, `score`, `kind` | Teacher own class write; confirmed parent read; Admin read |
| `badge_definitions` & `student_badges` | Server-awarded progress milestones | `badge_code`, `title`, `student_id`, `awarded_at` | Confirmed parent read-only; Teacher/Admin read |
| `eccd_assessments` & `consents` | Quarterly ECCD scores (`BOSY/MOSY/EOSY`) & consents | `student_id`, `assessor_id`, `domain_scores`, `consent_type`, `updated_at` | Teacher own class; confirmed parent read; Admin read |
| `announcements`, `notifications`, `notifications_archive` | Class/CDC/student announcements & user bell alerts | `author_id`, `target_type`, `target_student_id`, `user_id`, `read_at` | Own `notifications` rows only; scoped parent announcement read |
| `user_notification_settings` & `email_outbox` | Verified opt-in emails & outbound digest queue | `notification_email`, `email_verified_at`, `delivery_status`, `status`, `attempts` | Own settings row + Admin; `email_outbox` Admin SELECT only |
| `generated_reports` & `admin_invites` | Report export history & SHA-256 admin invite tokens | `report_type`, `format`, `generated_by`, `code_hash`, `expires_at`, `used_at` | `generated_reports`: Admin all / Teacher own; `admin_invites`: Admin only |
| `registration_code_attempts`, `audit.logs`, `app_settings` | Rate-limit telemetry, immutable audit log (`056`), & admin report signatory setting (`055`) | `client_key`, `occurred_at`, `actor_id`, `source`, `action`, `table_name`, `record_id`, `entity_label`, `changed_fields`, `key`, `value` | Admin read-only (`/admin/audit-logs` append-only); `app_settings` Admin all (`get_report_signatories()` narrow read) |

---

## Appendix F: Diagnostic SQL Scripts Index (`supabase/diagnostics/`)

| File | Safety | Purpose |
|---|---|---|
| `audit_coverage.sql` | `SELECT` only | Verifies every non-excluded `public` table has an `audit.record_change()` trigger and validates `audit.logs` append-only privileges. |
| `counts.sql` | `SELECT` only | Shows normalized `students` counts per age bracket, `approval_status`, `enrollment_status`, `school_year`, exclusions, and unmigrated profiles. |
| `children_count.sql` | `SELECT` only | Reconciles Admin KPI `Registered Children` against `teachers`, `profiles`, `student_parents`, and unlinked `students`. |
| `child_names.sql` | `SELECT` only | Detects parent/child name swaps and unlinked guardians. |
| `hardcoded_data_check.sql` | `SELECT` only | Audits `barangays` (22), CDC active/soft-deleted counts, distinct students, teachers, and enrollments. |
| `cleanup_duplicate_cdcs_preview.sql` | `SELECT` only | Groups overlapping CDC base names across casing differences for admin inspection. |
| `merge_and_soft_delete_duplicate_cdcs.sql` | Reviewable `UPDATE` | Transaction-wrapped merge of abbreviated duplicate CDCs into canonical full-name centers (inspect preview first). |
| `incomplete_signups.sql` | `SELECT` only | Finds auth/profile rows missing `parents`, `student_parents`, `students`, `cdc_id`, or `app_metadata.role` (contacts masked). |
| `profiles_conflicts.sql` | `SELECT` only | Inspects foreign keys blocking profile deletion (`409 Conflict` diagnostics). |
| `registration_codes.sql` | `SELECT` only | Audits every teacher's `registration_code`, `status`, `is_active`, active class, and failure flags (`***-XXXX` masked). |
| `rename_check.sql` | `SELECT` only | Verifies whether `cdcs` or `child_development_centers` exists, `deleted_at` column, FKs, and policies. |
| `rename_leftovers.sql` | `SELECT` only | Scans Postgres functions, views, triggers, and RLS policies for leftover references to `cdcs`. |
| `submissions_display.sql` | `SELECT` only | Checks live `submissions`/`submission_files` schema (`Query 0`), orphan storage objects, per-class counts, and RLS policies. |

---

## Appendix G: Glossary of Terms

* **CDC / CDW:** Child Development Center / Child Development Worker (Day Care Teacher).
* **ECCD:** Early Childhood Care and Development (quarterly developmental checklist domains across `BOSY`, `MOSY`, `EOSY`).
* **ITED:** Infants & Toddlers (`< 36` months / `0–2` y/o). **Pre-K 1:** `36–47` months (`3–3.11` y/o). **Pre-K 2:** `48–59` months (`4–4.11` y/o).
* **MSWDO:** Municipal Social Welfare and Development Office (Manolo Fortich, Bukidnon).
* **PITR:** Point-in-Time Recovery (continuous WAL-based database restoration available on Supabase Pro+).
* **RLS / `SECURITY DEFINER` / `security_invoker`:** PostgreSQL Row-Level Security policies; `SECURITY DEFINER` functions run with definer privileges (`SET search_path = ''`) to break policy recursion, whereas `security_invoker = true` views enforce the caller's own RLS rules.
* **SPA:** Single-Page Application (React client rendered via `index.html` and Vite code-split chunks).

---

## Appendix H: Procedure Status Summary Table

| Manual Section | `[IMPLEMENTED]` Tags | `[DOCUMENTED, NOT TESTED]` Tags | `[PROPOSED]` Tags | Total Tagged |
|---|---|---|---|---|
| **Section 1: Overview & Requirements** | 0 *(architecture & reference inventory)* | 0 | 0 | 0 |
| **Section 2: Installation & Configuration** | 6 | 7 | 4 | 17 |
| **Section 3: Administration & Security** | 12 | 2 | 3 | 17 |
| **Section 4: System Maintenance** | 12 | 5 | 10 | 27 |
| **Section 5: Backup & Recovery** | 3 | 8 | 8 | 19 |
| **Section 6: Troubleshooting Guide** | 24 | 4 | 1 | 29 |
| **Total Across Manual (Sections 1–6)** | **57** | **26** | **26** | **109** |

---

## Official Documentation & Standards References

1. **Supabase Official Documentation** (Auth, PostgreSQL RLS, Storage, Realtime, Edge Functions, CLI, Backups): https://supabase.com/docs
2. **PostgreSQL 17 Documentation** (Row Security Policies, `pg_dump`, `pg_restore`, `NOTIFY`): https://www.postgresql.org/docs/17/
3. **Vercel Documentation** (Project Configuration, Headers, Rewrites, Rollbacks): https://vercel.com/docs
4. **Vite Documentation** (Configuration, Environment Variables, Build): https://vite.dev/guide/
5. **React Official Documentation** (v18 UI & Lazy/Error Boundaries): https://react.dev/
6. **React Router Documentation** (v6 Routing): https://reactrouter.com/
7. **TanStack Query Documentation** (v5 Caching & Invalidation): https://tanstack.com/query/latest/docs/framework/react/overview
8. **Tailwind CSS v3 Documentation**: https://v3.tailwindcss.com/docs
9. **FastAPI Documentation** & **Docker Official Documentation**: https://fastapi.tiangolo.com/ | https://docs.docker.com/
10. **python-docx** & **docxtpl Documentation**: https://python-docx.readthedocs.io/ | https://docxtpl.readthedocs.io/
11. **Brevo Developer Documentation** (Transactional API v3 & Webhooks) & **Resend Documentation**: https://developers.brevo.com/ | https://resend.com/docs
12. **Google Identity / OAuth 2.0 Documentation**: https://developers.google.com/identity/protocols/oauth2
13. **OWASP Top Ten & Cheat Sheet Series** (Authentication, Authorization, Content Security Policy, Secrets Management): https://owasp.org/www-project-top-ten/ | https://cheatsheetseries.owasp.org/
14. **NIST Special Publication 800-63B** (Digital Identity Guidelines — Memorized Secrets): https://pages.nist.gov/800-63-3/sp800-63b.html
15. **Republic Act No. 10173 (Philippine Data Privacy Act of 2012) & National Privacy Commission (NPC) Advisories / Circular 16-03**: https://privacy.gov.ph/
