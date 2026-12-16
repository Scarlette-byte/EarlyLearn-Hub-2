# EarlyLearn Hub — Manolo Fortich MSWDO ECCD Portal

EarlyLearn Hub is the municipal **Early Childhood Care and Development (ECCD)** web platform built for the **Municipality of Manolo Fortich Municipal Social Welfare and Development Office (MSWDO)**. It connects **MSWDO Administrators**, **Child Development Workers (CDWs / Teachers)**, and **Parents / Guardians** across barangay Child Development Centers (CDCs) to manage learner enrollment, curriculum delivery, weekly home-activity submissions, skill-level progress tracking, BOSY/MOSY/EOSY ECCD developmental assessments, targeted center announcements, official municipal reports, and a normalization-proof audit log trail.

---

## System Overview & Core Guarantees

Day care centers previously relied on manual paperwork, disconnected messaging, and spreadsheet age calculations for ECCD monitoring across barangays. EarlyLearn Hub centralizes operations around a normalized 3NF PostgreSQL schema (`barangays` → `child_development_centers` → `classes` → `students` ↔ `student_parents` + `enrollments`) while enforcing strict security and privacy boundaries:

- **Single source of truth for children & ages:** Every learner has one `students` record with a real `birthdate` (`YYYY-MM-DD`, local calendar arithmetic without UTC shifts in [src/lib/age.js](file:///C:/earlyLearningHub/EarlyLearn-Hub-2/src/lib/age.js)). Pre-K eligibility (`3 years, 0 months` to `4 years, 11 months` / `36–59 months`) and ECCD age brackets (`ITED (0-2 y/o)`, `Pre-K1 (3-3.11 y/o)`, `Pre-K2 (4-4.11 y/o)`, `Kindergarten (5+ y/o)`) match server SQL functions (`compute_child_age_months`, `compute_eccd_age_bracket`) across dashboards, rosters, and reports.
- **Children-only learner rosters:** Parents are stored in `profiles` + `parents` and linked via `student_parents`. **My Learners**, dashboard summary views (`v_admin_dashboard_summary`, `v_teacher_dashboard_summary`, `v_cdc_enrollment_counts`), and enrollment reports count and display verified children (`students`) only—never teacher or parent-only accounts.
- **Server-trusted permissions:** Authorization reads strictly from Supabase JWT `app_metadata.role` (`admin`, `teacher`, `student`) via [src/lib/roles.js](file:///C:/earlyLearningHub/EarlyLearn-Hub-2/src/lib/roles.js) plus PostgreSQL Row Level Security (RLS) and Deno Edge Functions—never from client-editable `user_metadata` or `localStorage`.
- **Privacy-first media & notifications:** Uploaded lesson files, child submission photos/videos, and teacher proofs live in private Supabase Storage buckets accessed only through short-lived signed URLs ([src/lib/mediaStorage.js](file:///C:/earlyLearningHub/EarlyLearn-Hub-2/src/lib/mediaStorage.js)), and email notifications are strictly opt-in (`email_outbox` + verified real emails, skipping synthetic `@earlylearn.ph` login identifiers).
- **Tamper-evident audit trail & privacy-safe reporting:** All database mutations and key application/authentication events are recorded in an append-only `audit.logs` ledger with automatic sensitive-column redaction (`audit.sensitive_columns`), while official reports support a DB-computed **Overview (counts only)** mode that never queries or exposes per-child PII.

---

## System Workflows & Data Flow

```mermaid
flowchart TD
  A["MSWDO Admin (/admin/*)"] -->|"1. Create Guide, Topics & Skills"| B["Curriculum & Skills (file optional)"]
  A -->|"2. Assign Quarter / Guide / Tasks"| C["Assigned Teacher (Read-Only View)"]
  C -->|"3. Assign Weekly Topic + Activity"| D["Parent Activities Feed (/parent/activities)"]
  D -->|"4. Upload Photo / Video / Note"| E["Teacher Checking Queue (/teacher/submissions)"]
  E -->|"5a. Ask to Redo + Reason"| D
  E -->|"5b. Rate Skills (0..3) + Comment -> Checked"| F["Server Badges & Topic % (/parent/progress)"]
  F -->|"Reflected Live"| C
  F -->|"Reflected Live"| A
  A -->|"6. Reports (Overview/Detailed) & Audit Trail"| G["/admin/reports & /admin/audit-logs"]
```

### 1. Onboarding, Approval & Invite Flows
- **Role-Neutral Sign-In (`/login`):** Users sign in with an **Email**, **Philippine Mobile Number** (`09...` / `+639...` normalized to `@earlylearn.ph`), or **Teacher ID** (`TCH-...`). Login error messages stay role-neutral and never leak account existence. Failed sign-ins, rate limits, unconfirmed logins, and password-reset requests are logged non-blockingly via `log-auth-attempt` without storing passwords or plaintext identifiers.
- **Parent Sign-Up & Child Linking (`/signup`, `/auth/setup`, `/parent/home`):**
  - Parents register manually or via Google OAuth (`complete_google_signup` assigns `'student'` role only after Data Privacy Notice acceptance).
  - After signing in, parents enter a **Teacher Registration Code** (rate-limited at 15 attempts / 10 minutes), enter their child's full name and **Birthdate** (with live read-only age readout), and submit a pending link request (`link_parent_children_with_code`).
  - The assigned teacher confirms or rejects pending requests in **My Learners** (`teacher_review_child_link`), unlocking class activities and progress for confirmed parents.
- **Teacher Registration & MSWDO Approval (`/signup?type=teacher`, `/auth/setup`):**
  - Teachers self-register manually (`teacher-register` Edge Function, 5/hr/IP rate limit) or via Google OAuth, selecting their barangay CDC and optionally uploading a private proof of appointment.
  - Accounts start `pending` (shown **Waiting for MSWDO Approval**) until an Admin approves or rejects them (`teacher-approval` Edge Function), which issues a Teacher Registration Code and creates an active class.
- **Invite-Only Administrators (`/admin-invite`, `/admin/users/admins`):**
  - Admin accounts can never be created via public sign-up or Google OAuth. Existing admins issue single-use expiring SHA-256 hashed invites (`admin-invite`), accepted only via email/password matching the invited email.
- **Temporary Passwords & Admin Resets (`admin-reset-password`, `create-parent`, `complete-password-change`):**
  - Teachers have **no** password-reset capability. Only Admins can reset **teacher** or **parent** accounts (never admins or self), generating a CSPRNG temporary password with `must_change_password = true`, forcing an immediate password update upon next sign-in.

### 2. Curriculum-to-Progress Flow (`Admin → Teacher → Parent`)
1. **Curriculum Management (`/admin/curriculum`):** Admin creates guides (`Quarter → Theme → Week → Topic`) with `1..N` measurable skills (`topic_skills`, optional DepEd ECCD reference). File attachments (`.pdf` / `.doc` / `.docx`, max `20 MB`) are optional.
2. **Guide & Topic Task Assignment:** Admin assigns guides and MSWD topic tasks (`curriculum_guide_assignments`, `mswd_topic_assignments`, `mswd_topic_assignment_items`) to all approved teachers, specific teachers, a CDC, or a class, triggering in-app + opt-in email notifications (`trg_notify_curriculum_assigned`).
3. **Class Assignment (`/teacher/assigned-topics`):** Assigned teachers view unlocked guides read-only, track MSWD topic tasks, and assign one topic/activity per week to their own class (`assign_topic_to_class`).
4. **Parent Submission (`/parent/activities`):** Parents upload child output (photo `<=10 MB`, video/PDF/document `<=25 MB`) into the private `student-submissions` bucket (`submit_child_activity`).
5. **Checking, Skill Rating & Redo (`/teacher/submissions`):**
   - Teacher either clicks **Ask to Redo** (`ask_submission_redo`, status `'redo_requested'`, parent resubmits incrementing `attempt_number` and `is_current`) or rates every skill using the 4-level ECCD rubric (`review_submission_and_rate`):
     - **Not yet** (`0`) • **Emerging** (`1`) • **Developing** (`2`) • **Mastered** (`3`)
   - Server triggers/RPCs store immutable rating history (`topic_skill_ratings`), calculate topic mastery percentage (`round(avg(latest score) / 3.0 * 100)` via `v_child_topic_progress`), save teacher feedback (`submission_teacher_feedback`), and award badges automatically (`student_badges`, e.g., **First Activity Done**, **\<Topic\> Master**). Parents can never write ratings, feedback, or badges directly.
6. **Progress Dashboards (`/parent/progress`, `/teacher/progress`, `/admin/overview`):** Parents view skill growth, comments, and badges; Teachers and MSWDO Admins see aggregate checking/mastery metrics (`get_teacher_class_progress_summary`, `get_admin_progress_summary`).

### 3. Class & Student-Targeted Announcements + Opt-In Email Outbox
- Teachers can publish **Whole Class** (`target_type = 'class'`) or **Specific Child** (`target_type = 'student'`, `target_student_id`) announcements (`/teacher/announcements`) stored in `public.announcements`. Strict RLS ensures personal announcements are visible only to that child's confirmed parents (`announcements_parent_select`).
- Database trigger `trg_notify_announcement_created` creates targeted in-app `notifications` and queues `email_outbox` rows (only for verified non-`@earlylearn.ph` addresses that have not unsubscribed).
- Edge Function `send-notification-emails` digests queued items in 15-minute buckets and dispatches via **Brevo** or **Resend**, while `brevo-webhook` updates bounce/spam/unsubscribe delivery statuses.

### 4. Reports Overview Mode, Signatories & Official Templates
- **Overview (Counts Only) vs. Detailed Mode (`/admin/reports`, `/teacher/reports`):** [ReportsGeneration.jsx](file:///C:/earlyLearningHub/EarlyLearn-Hub-2/src/components/admin/ReportsGeneration.jsx) and [services/reports/main.py](file:///C:/earlyLearningHub/EarlyLearn-Hub-2/services/reports/main.py) (`?mode=overview` / `/reports/overview`) call `public.get_report_overview_counts()` directly in PostgreSQL. In Overview mode, zero per-child PII rows are fetched by the browser or report service; teachers remain scoped to their own classes/CDC.
- **Database-Driven `"Noted by"` Signatory:** `public.app_settings` stores `report_noted_by_name` (seeded with `'Catherine Palomar'`). Admins can update it in **Admin → Reports → Report Signatories** (`set_report_signatory`), and both Admin and Teacher exports read it via `get_report_signatories()` ([src/lib/reportSignatories.js](file:///C:/earlyLearningHub/EarlyLearn-Hub-2/src/lib/reportSignatories.js)), automatically updating jsPDF fallbacks ([src/lib/templateExport.js](file:///C:/earlyLearningHub/EarlyLearn-Hub-2/src/lib/templateExport.js)), printable ECCD sheets ([TeacherReportSheet.jsx](file:///C:/earlyLearningHub/EarlyLearn-Hub-2/src/components/teacher/TeacherReportSheet.jsx), [TeacherChildDevelopment.jsx](file:///C:/earlyLearningHub/EarlyLearn-Hub-2/src/components/teacher/TeacherChildDevelopment.jsx)), and `.docx`/`.pdf` municipal templates ([services/reports/generator.py](file:///C:/earlyLearningHub/EarlyLearn-Hub-2/services/reports/generator.py)).

### 5. Normalization-Proof Audit Logs System (`/admin/audit-logs`)
- **Append-Only Ledger (`audit.logs`):** Extended in-place (`056_audit_system_normalization_proof.sql`) with `occurred_at`, `actor_id`, `source` (`'database'` | `'app'`), `action`, `record_id`, `entity_label`, `changed_fields`, `request_context`, and `status` (`'success'` | `'failed'` | `'blocked'` | `'denied'`), enforced by a `BEFORE UPDATE OR DELETE` immutability trigger.
- **Dynamic Table Coverage & Redaction:** `audit.enable_all_tables()` inspects `information_schema.tables` dynamically and attaches `audit.record_change()` triggers across `public` base tables (skipping high-churn/internal tables listed in `audit.table_exclusions`: `notifications`, `notifications_archive`, `email_outbox`, `registration_code_attempts`, and `audit.*`). `audit.record_change()` logs changed-only diffs (`changed_fields`) and masks PII/secrets configured in `audit.sensitive_columns` (passwords, tokens, hashes, emails, phone numbers, birthdates, addresses, weights/heights, IP addresses).
- **Application & Auth Event Coverage:** `public.log_event(p_event_type, p_metadata, p_context)` (restricted to `authenticated`/`service_role`) and the rate-limited `log-auth-attempt` Edge Function record `login_success`, `google_oauth_login_success`, `login_failed`, `login_rate_limited`, `login_unconfirmed`, `password_reset_requested`, `logout`, `report_setting_updated`, `report_export`, `audit_logs_exported_csv`, `notification_email_prefs_updated`, `notification_email_cleared`, `file_uploaded`, `category_created`, `category_deleted`, plus all Edge Function and RPC admin/teacher/parent actions.
- **Admin Audit Logs UI ([AdminAuditLogs.jsx](file:///C:/earlyLearningHub/EarlyLearn-Hub-2/src/components/admin/AdminAuditLogs.jsx)):** Uses central label dictionaries ([src/lib/auditLabels.js](file:///C:/earlyLearningHub/EarlyLearn-Hub-2/src/lib/auditLabels.js) keyed off [src/lib/tableNames.js](file:///C:/earlyLearningHub/EarlyLearn-Hub-2/src/lib/tableNames.js)) and [src/lib/auditService.js](file:///C:/earlyLearningHub/EarlyLearn-Hub-2/src/lib/auditService.js) to provide keyset pagination (`get_audit_logs`), multi-facet filtering (`get_audit_filter_options`), a live new-events indicator (`check_audit_new_events`), a field-level before/after diff modal, and filtered CSV export.

---

## Who It Is For & Detailed Feature Breakdown

| Role | Trusted Claim (`app_metadata.role`) | Route Prefix | Feature Breakdown |
|---|---|---|---|
| **MSWDO Administrator** | `admin` *(invite-only)* | `/admin/*` | **Overview (`/admin/overview`):** municipal stats & progress summary (`v_admin_dashboard_summary`).<br>**Enrollee Population (`/admin/enrollees`):** census, deduplicated child roster, **Needs Review** badge/filter for missing/invalid/out-of-range birthdates.<br>**Day Care Centers (`/admin/daycare-centers`):** CDC monitoring, permits & `.docx`/`.pdf` monitoring reports.<br>**Reports (`/admin/reports`):** Overview (counts only) vs. Detailed mode, configurable **Report Signatories** (`"Noted by"`), CSV/PDF/DOCX exports (`reportRegistry.js`).<br>**Activity Monitoring (`/admin/activity-monitoring`):** teacher material review & approvals.<br>**Curriculum Guides (`/admin/curriculum`):** guides (optional file), topics/skills CRUD, archive/remove skills, multi-target teacher assignment & MSWD topic tasks.<br>**Manage Users (`/admin/users/*`):** teacher approval/rejection, suspend/reactivate, archive/permanent delete, admin invites, scoped password resets.<br>**Email Log (`/admin/email-log`):** `email_outbox` delivery log.<br>**Audit Logs (`/admin/audit-logs`):** append-only security & change trail with keyset paging, diff modal, and CSV export.<br>**Categories (`/admin/categories`):** learning category CRUD. |
| **Teacher / CDW** | `teacher` *(requires `approved` + active)* | `/teacher/*` | **Overview (`/teacher/overview`):** class summary & quick actions.<br>**Assigned Topics (`/teacher/assigned-topics`):** read-only unlocked guides, MSWD topic task checklist, and weekly class assignment.<br>**My Learners (`/teacher/learners`):** children-only roster, clean contacts, pending parent-link confirm/reject, learner details modal, create parent+child with birthdate.<br>**Child Development (`/teacher/child-development`):** BOSY/MOSY/EOSY ECCD domain scoring (`eccd_assessments` + `eccd_domain_scores`).<br>**Materials (`/teacher/materials`):** private material uploads (`file_url`, `metadata`, `description`) and publish toggles.<br>**Announcements (`/teacher/announcements`):** class or 1-student announcements.<br>**Submissions & Progress (`/teacher/submissions`, `/teacher/progress`):** signed-URL media preview, 4-level skill rubric rating, redo workflow, class mastery summary.<br>**Reports (`/teacher/reports`):** scoped printable ECCD sheets, CSV/DOCX/PDF exports (with Overview counts mode & DB `"Noted by"` signatory).<br>**Profile & Code (`/teacher/profile`):** clean contact updates, notification preferences & registration code toggle/rotation. |
| **Parent / Guardian** | `student` | `/parent/*` | **Home & Onboarding (`/parent/home`):** Teacher Registration Code lookup, Pre-K birthdate input with live age display, linked child status cards, teacher announcements.<br>**My Child (`/parent/my-child`):** child profile & parent birthdate correction (`parent_update_child_birthdate` with teacher notification).<br>**Activities & Resources (`/parent/activities`, `/parent/resources`):** weekly assigned topics, bilingual learning materials, private photo/video/PDF uploads, redo resubmissions.<br>**Progress (`/parent/progress`):** skill-by-skill history, topic % bars, teacher feedback, earned badges.<br>**Messages & Settings (`/parent/messages`, `/parent/settings`):** notifications, announcements, opt-in email verification, per-category toggles, Google account linking. |

---

## Tech Stack

- **Frontend:** React 18, Vite 5, Tailwind CSS 3, React Router DOM 6, TanStack React Query 5, Framer Motion, Lucide & Phosphor Icons, jsPDF + jspdf-autotable, Lottie (`@lottiefiles/dotlottie-react`, self-hosted WASM).
- **Backend / BaaS:** Supabase (PostgreSQL 17 with Row Level Security, RPC functions, triggers, Storage private buckets + signed URLs, Realtime, and Deno Edge Functions).
- **Email Delivery:** Database `email_outbox` + webhook/cron worker supporting **Brevo** or **Resend** (with opt-in verified emails and HMAC one-click unsubscribe).
- **Optional Report Microservice:** Python FastAPI service ([services/reports/](file:///C:/earlyLearningHub/EarlyLearn-Hub-2/services/reports/README.md)) using `python-docx` + optional LibreOffice PDF conversion for official `.docx`/`.pdf` municipal templates (`templates/reports/`) when `VITE_REPORT_SERVICE_URL` is configured.
- **Testing:** Vitest (unit tests), pytest (Python report service tests), Playwright (`playwright.config.js`, E2E browser & responsive tests), SQL/RLS scripts (`supabase/tests/`), Newman/Postman API suite (`tests/api/`), optional local Docker Supabase runner (`npm run test:local`).

---

## Architecture Overview

- **Server-Trusted Authorization:** Client role resolution ([src/lib/roles.js](file:///C:/earlyLearningHub/EarlyLearn-Hub-2/src/lib/roles.js)) reads **strictly** from Supabase JWT `app_metadata` (`admin`, `teacher`, `student`). Client-editable `user_metadata` and `localStorage` are never trusted for access control.
- **Database Security & RLS:** Every `public` table and `audit.logs` enforces RLS via cycle-free `SECURITY DEFINER` helpers with explicit `SET search_path`. Teachers cannot edit curricula or view other classes; parents cannot view other families' children or insert ratings/badges; non-admins cannot read `audit.logs` or `public.app_settings`.
- **Private Media Storage:** `teacher-materials`, `student-submissions`, and `teacher-proofs` buckets are private and served exclusively via short-lived signed URLs ([src/lib/mediaStorage.js](file:///C:/earlyLearningHub/EarlyLearn-Hub-2/src/lib/mediaStorage.js)), with scheme validation rejecting `javascript:` and unsafe URIs.
- **Edge Functions:** Privileged mutations (teacher registration/approval, admin invites, password resets, account suspension/deletion, parent creation, unauthenticated auth-attempt audit logging, email dispatch, and Brevo webhook ingestion) run in Deno Edge Functions using `SUPABASE_SERVICE_ROLE_KEY` and strict caller JWT / rate-limit / webhook secret verification.

---

## Folder Structure

```text
EarlyLearn-Hub-2/
├── docs/                           # Audits, setup guides, SAM manual (docs/sam/), changelog
├── public/                         # Static logos, SPA _redirects, fallback .docx report templates
├── scripts/                        # Contrast/palette checks, admin bootstrap, media/E2E cleanup
├── services/reports/               # Optional Python FastAPI report service (Dockerfile, pytest)
├── src/
│   ├── components/
│   │   ├── admin/                  # AdminAuditLogs, ReportsGeneration, EnrolleePopulation, ManageUsers...
│   │   ├── parent/                 # ParentAssignedActivitiesList, ParentProgressView
│   │   ├── teacher/                # TeacherAssignedCurriculumPanel, TeacherReportSheet, Submissions...
│   │   └── ui/                     # Button, Table, Badge, Modal, Loader, Toast, FormField, Skeleton
│   ├── hooks/                      # useRealtimeSync
│   ├── lib/                        # supabaseClient, auditLabels, auditService, reportSignatories,
│   │                               # reportRegistry, templateExport, tableNames, routes, roles, age...
│   └── pages/                      # Login, SignUp, AuthCallback, GoogleSetup, AdminInviteAccept,
│                                   # EmailAction, PrivacyNotice, Admin/Teacher/Student Dashboards
├── supabase/
│   ├── config.toml                 # Supabase local CLI configuration (Postgres 17)
│   ├── diagnostics/                # Read-only SQL diagnostics (audit_coverage.sql, schema_inventory.sql...)
│   ├── functions/                  # 13 Deno Edge Functions + _shared/emailProvider.ts
│   ├── migrations/                 # Ordered SQL migrations 001_... through 056_...
│   ├── pending/                    # Post-soak destructive/archive scripts (pending_01..pending_05)
│   ├── rollbacks/                  # Rollback SQL scripts (027, 047..056)
│   └── tests/                      # Rollback-safe SQL & RLS test suites
├── templates/reports/              # Master official MSWDO .docx templates for FastAPI generator
├── tests/
│   ├── api/                        # Newman Postman collection, sample env, TEST seed & cleanup scripts
│   ├── e2e/                        # Playwright E2E specs (delete_accounts, manage_users)
│   └── *.test.js                   # Vitest unit suites & responsive Playwright spec
└── playwright.config.js            # Playwright desktop & mobile test configuration
```

---

## Environment Variables (Names & Purpose Only)

> **Security:** Never commit `.env`, `.env.test`, `services/reports/.env`, `tests/api/newman.env.json`, or any real keys/secrets.

### Frontend (`Vite` — `.env` / Vercel)
| Variable | Purpose |
|---|---|
| `VITE_SUPABASE_URL` | Target Supabase project HTTPS URL. |
| `VITE_SUPABASE_ANON_KEY` | Supabase public `anon` key. |
| `VITE_REPORT_SERVICE_URL` | *(Optional)* Base URL for the Python FastAPI `.docx`/`.pdf` report microservice. |

### Python Report Service (`services/reports/.env`)
| Variable | Purpose |
|---|---|
| `SUPABASE_URL` | Target Supabase project HTTPS URL. |
| `SUPABASE_ANON_KEY` | Supabase public `anon` key (caller JWT passed per request). |
| `SUPABASE_JWT_SECRET` | Supabase JWT secret for signature verification. |
| `APP_ORIGIN` | Comma-separated allowed CORS origins (e.g., Vercel URL + `http://localhost:5173`). |
| `RATE_LIMIT_PER_MIN` | Per-IP/user request limit (default `60`). |

### Supabase Edge Function Secrets (`supabase secrets set`)
| Secret | Purpose |
|---|---|
| `SUPABASE_URL`, `SUPABASE_SERVICE_ROLE_KEY` | Provided automatically/configured for admin SDK calls inside Edge Functions. |
| `APP_ORIGIN` | Canonical deployed web origin used in email verification/invite links. |
| `EMAIL_NOTIFICATIONS_ENABLED` | Set `'true'` in production or `'false'` in TEST/staging to suppress outbound emails. |
| `EMAIL_PROVIDER`, `BREVO_API_KEY`, `RESEND_API_KEY` | Selects `brevo` or `resend` transactional email provider and API key. |
| `EMAIL_FROM`, `EMAIL_REPLY_TO`, `BREVO_LIST_ID` | Sender identity and optional Brevo contact list sync ID. |
| `EMAIL_SIGNING_SECRET` | HMAC key for one-click email unsubscribe links. |
| `EMAIL_WEBHOOK_SECRET`, `BREVO_WEBHOOK_SECRET` | Shared secrets authenticating `email_outbox` webhook and `brevo-webhook` calls. |

### Isolated TEST Environment (`.env.test` — Copy from `.env.test.example`)
| Variable | Purpose |
|---|---|
| `TEST_RUN_ALLOW` | Must equal `test`; aborts immediately if missing. |
| `TEST_SUPABASE_URL` | Dedicated **TEST** Supabase project URL (aborts if equal to `.env` `VITE_SUPABASE_URL`). |
| `TEST_SUPABASE_ANON_KEY` | TEST project anon key. |
| `TEST_SUPABASE_SERVICE_ROLE_KEY` | TEST project service-role key (used **only** by `tests/api/seed.js` and `cleanup.js`). |
| `EMAIL_NOTIFICATIONS_ENABLED` | Set `false` in TEST so outbox rows are verified without sending real mail. |

---

## Local Setup

```bash
npm install
cp .env.example .env
# Fill VITE_SUPABASE_URL and VITE_SUPABASE_ANON_KEY in .env
npm run dev
```

To run the optional Python Report Service locally, see [services/reports/README.md](file:///C:/earlyLearningHub/EarlyLearn-Hub-2/services/reports/README.md).

---

## Database Setup (Migration Order)

Apply migrations sequentially in **Supabase SQL Editor** or via `supabase db push` (`supabase/migrations/`). See [docs/APPLY_ORDER.md](file:///C:/earlyLearningHub/EarlyLearn-Hub-2/docs/APPLY_ORDER.md) for the full pre-flight backup, apply, and rollback checklist:
- **Do NOT run** legacy root [supabase_security_and_rls.sql](file:///C:/earlyLearningHub/EarlyLearn-Hub-2/supabase_security_and_rls.sql) — it is superseded by `001`–`056`.
- **Do NOT auto-run** `supabase/pending/` (`pending_01`–`pending_05`) — those are post-stabilization contract/archive scripts kept outside `supabase/migrations/` with explicit pre-check queries.

| Range | Purpose |
|---|---|
| `001` – `011` | Core locations (`barangays`, CDCs), profiles/teachers/parents/students/classes/enrollments, curricula/topics/assignments/materials/submissions/announcements, ECCD assessments, initial RLS, storage buckets, notifications, audit schema, dashboard views. |
| `012` – `026` | QA fixes, `admin_invites`, single `admin` role safeguards, teacher approval workflow, `curriculum_guide_assignments`, email outbox (`019`/`021`), cycle-free RLS recursion fix (`020`), registration codes & rate limits (`022`), canonical age brackets (`023`), cross-dashboard sync (`025`), notification triggers/retention (`026`). |
| `027` – `043` | Rename `cdcs` → `child_development_centers`, unified parent/teacher signup + Google OAuth `complete_google_signup` (`031`–`042`), and restored trigger email outbox enqueuing (`043`). |
| `044` | Full Curriculum-to-Progress flow (`topic_skills`, `topic_skill_ratings`, `submission_teacher_feedback`, `badge_definitions`, `student_badges`, progress views & RPCs). |
| `045` – `048` | Invite flow audit fixes (`045`), client fixes & targeted announcements/Pre-K birthdate validation (`046`), children-only summary views & unlinked legacy cleanup (`047`), and `submissions` schema/RLS/storage alignment (`048`). |
| `049` – `054` | Full 3NF normalization & non-destructive backfill: `categories` baseline & canonical `materials` columns (`049`), `timestamptz`/`set_updated_at()`/composite FKs/FK indexes (`050`), `eccd_domain_scores` + `mswd_topic_assignments` + `v_eccd_assessments_compat` + Realtime expansion (`051`), RLS/trigger/function hardening (`052`), and idempotent backfills (`053`–`054`). |
| `055` | Global `public.app_settings` (seeded `report_noted_by_name`), `get_report_signatories()`, audited `set_report_signatory()`, and DB-side `get_report_overview_counts()` (aggregate counts only, teacher class-scoped). |
| `056` | Normalization-proof append-only audit upgrade: extends `audit.logs`, adds `BEFORE UPDATE OR DELETE` immutability lock, `audit.sensitive_columns`, `audit.table_exclusions`, diff-only `audit.record_change()`, dynamic `audit.enable_all_tables()`, hardened 3-arg `public.log_event()`, and admin keyset RPCs (`get_audit_logs`, `get_audit_filter_options`, `check_audit_new_events`). |

After applying migrations, verify audit coverage with [supabase/diagnostics/audit_coverage.sql](file:///C:/earlyLearningHub/EarlyLearn-Hub-2/supabase/diagnostics/audit_coverage.sql) (Sections 1 & 2 should return 0 rows) and run `NOTIFY pgrst, 'reload schema';`. Rollback scripts for `047`–`056` live in `supabase/rollbacks/`.

---

## Edge Functions (`supabase/functions/`)

Deploy functions to Supabase (`npx supabase functions deploy <name>`) and set the required secrets above:
- `admin-invite` • `admin-account-action` • `admin-reset-password` • `delete-teacher` • `teacher-approval` • `teacher-register` • `create-parent` • `complete-password-change` • `log-auth-attempt` • `notification-email-preferences` • `send-notification-emails` • `brevo-webhook` • `create-admin` *(deprecated `410 Gone` tombstone)*

---

## Google Sign-In & Email Notifications Setup

- **Google OAuth Setup:** See [docs/GOOGLE_AUTH.md](file:///C:/earlyLearningHub/EarlyLearn-Hub-2/docs/GOOGLE_AUTH.md) for Google Cloud Console origins, `/auth/callback` redirect URI configuration, and `/auth/setup` account completion behavior.
- **Email Notifications Setup:** See [docs/EMAIL_NOTIFICATIONS.md](file:///C:/earlyLearningHub/EarlyLearn-Hub-2/docs/EMAIL_NOTIFICATIONS.md) for Brevo/Resend configuration, webhook headers (`x-webhook-secret`), opt-in user verification, and `EMAIL_NOTIFICATIONS_ENABLED`.

---

## Account States & Routing

| Account State | Behavior |
|---|---|
| **Needs Google Setup** (`app_metadata.role` missing) | Routed by `AuthCallback` / `ProtectedRoute` to `/auth/setup` (only Parent or Teacher selectable; Admin hidden and blocked). |
| **Teacher Pending** (`status = 'pending'`) | Blocked from `/teacher/*` with **Waiting for MSWDO Approval** notice. |
| **Teacher Rejected** (`status = 'rejected'`) | Shown rejection reason and MSWDO contact guidance. |
| **Suspended** (`profiles.is_active = false`) | Access denied; sessions revoked via `admin-account-action`. |
| **Forced Password Change** (`must_change_password = true`) | Intercepted by `ProtectedRoute` and redirected to `/login` temporary-password update flow (`complete-password-change`). |
| **Parent Pending / Approved** | Parents access `/parent/*` immediately after setup, see onboarding if no child is linked, and unlock class activities/progress once a teacher confirms the child link. |

---

## Testing

> **SAFETY:** Never run seed, cleanup, SQL tests, Playwright E2E, or Newman against production. Use a separate **TEST** Supabase project with `.env.test` (`TEST_RUN_ALLOW=test`, `EMAIL_NOTIFICATIONS_ENABLED=false`).

```bash
# 1. Pure-logic unit tests (Vitest)
npm test
npm run test:watch

# 2. Python report service unit tests (from services/reports/)
python -m pytest tests/test_reports.py -v

# 3. Palette & WCAG contrast token checks
npm run check:palette
node scripts/check-contrast-tokens.mjs

# 4. SQL & RLS verification (against TEST Supabase project; rolls back cleanly)
# See supabase/tests/README.md
psql "$TEST_SUPABASE_DB_URL" -v ON_ERROR_STOP=1 -f supabase/tests/01_rls_and_security.sql
psql "$TEST_SUPABASE_DB_URL" -v ON_ERROR_STOP=1 -f supabase/tests/02_progress_badges_and_age.sql

# 5A. Zero-Setup Local Supabase + Newman Suite (Recommended — No 2nd Cloud Project Needed!)
# Make sure Docker Desktop is running, then run one command:
npm run test:local
# What `test:local` does automatically:
#   1. Starts local Supabase in Docker (`http://127.0.0.1:54321`) and applies migrations 001..056
#   2. Auto-generates git-ignored `.env.test` & `supabase/.env` from local container keys
#   3. Runs Vitest -> seeds fake `NEWMAN_TEST` accounts -> runs Newman -> cleans up tagged rows

# 5B. Or run manually against a separate TEST Supabase project:
cp .env.test.example .env.test
# Fill .env.test with TEST Supabase URL, anon key, and TEST service role key
npm run test:seed
npm run test:api
npm run test:cleanup
# Or run all automated checks end-to-end:
npm run test:all

# 6. Playwright E2E / responsive tests (uses .env.test)
npx playwright test
```

For end-to-end browser verification, follow [docs/MANUAL_TEST_CHECKLIST.md](file:///C:/earlyLearningHub/EarlyLearn-Hub-2/docs/MANUAL_TEST_CHECKLIST.md).

---

## Deployment on Vercel

1. Set `VITE_SUPABASE_URL`, `VITE_SUPABASE_ANON_KEY`, and *(optional)* `VITE_REPORT_SERVICE_URL` in Vercel Environment Variables and run `npm run build` (`dist/`).
2. [vercel.json](file:///C:/earlyLearningHub/EarlyLearn-Hub-2/vercel.json) configures strict security headers (`CSP`, `X-Frame-Options: DENY`, `X-Content-Type-Options: nosniff`, `Referrer-Policy`, `Permissions-Policy`) and SPA rewrites (`/(.*) -> /index.html`), ensuring `/auth/callback`, `/privacy`, and nested routes load properly.
3. Add both production and preview domains to **Supabase → Authentication → URL Configuration (`Redirect URLs`)**, including `/auth/callback`, `/admin-invite`, and `/login`.
4. **Custom Domain Note:** Using an official municipal subdomain (e.g., `earlylearn.manolofortich.gov.ph`) instead of a generic `*.vercel.app` URL helps avoid automated Safe Browsing false positives (see [docs/SECURITY_AUDIT.md](file:///C:/earlyLearningHub/EarlyLearn-Hub-2/docs/SECURITY_AUDIT.md)).

---

## Troubleshooting

- **`redirect_uri_mismatch` (Google Sign-In):** Verify the Supabase callback URI (`https://<project-ref>.supabase.co/auth/v1/callback`) is registered in Google Cloud OAuth Client, and `${window.location.origin}/auth/callback` is listed under Supabase **Redirect URLs**.
- **`Could not embed because more than one relationship was found`:** When a table has multiple foreign keys to `profiles` (e.g., `teachers.id` and `teachers.approved_by`), specify `!fk_name` in PostgREST `.select()` or fetch profile names in a separate `.in('id', ids)` query.
- **`Could not find column / schema cache` after applying SQL:** Run `NOTIFY pgrst, 'reload schema';` in the Supabase SQL Editor (already included at the end of recent migrations).
- **Safe Browsing warning on `*.vercel.app`:** Follow the checklist in [docs/SECURITY_AUDIT.md](file:///C:/earlyLearningHub/EarlyLearn-Hub-2/docs/SECURITY_AUDIT.md) (headers, `/privacy` page, Google Search Console verification, custom municipal subdomain).

---

## Known Limitations & Open Decisions

See [docs/AUDIT_REPORT.md](file:///C:/earlyLearningHub/EarlyLearn-Hub-2/docs/AUDIT_REPORT.md) and [docs/ADMIN_REPORTS_AUDIT.md](file:///C:/earlyLearningHub/EarlyLearn-Hub-2/docs/ADMIN_REPORTS_AUDIT.md) for open engineering decisions, including:
- Executing `supabase/pending/` (`pending_01`–`pending_05`: legacy row/column/table drops and optional 365-day `audit.logs_archive` retention) only after the 7–14 day post-migration soak window.
- Confirming whether additional report template signatories (`Approved by` / `Prepared by` on `UPON-ENTRY-Nutritional-Status.docx`) should become configurable `app_settings` keys.
- Planning a major upgrade of `react-router-dom` (`6.x` → `7.x`) and dev dependencies (`vitest`, `vite`) to resolve `npm audit` advisories.
- Restricting Edge Function `Access-Control-Allow-Origin` from `*` to `APP_ORIGIN`.

---

## Documentation Index (`docs/`)

### Core Engineering, Normalization, Security & Testing
- [docs/CHANGELOG.md](file:///C:/earlyLearningHub/EarlyLearn-Hub-2/docs/CHANGELOG.md) — Unreleased & historical release changelog
- [docs/APPLY_ORDER.md](file:///C:/earlyLearningHub/EarlyLearn-Hub-2/docs/APPLY_ORDER.md) — Step-by-step backup, migration, Edge Function & deploy order
- [docs/ADMIN_REPORTS_AUDIT.md](file:///C:/earlyLearningHub/EarlyLearn-Hub-2/docs/ADMIN_REPORTS_AUDIT.md) — Reports Overview mode, DB signatories & normalization-proof audit log system
- [docs/NORMALIZATION_PLAN.md](file:///C:/earlyLearningHub/EarlyLearn-Hub-2/docs/NORMALIZATION_PLAN.md) & [docs/NORMALIZATION_REPORT.md](file:///C:/earlyLearningHub/EarlyLearn-Hub-2/docs/NORMALIZATION_REPORT.md) — 3NF Expand → Backfill → Switch → Pending Contract plan & verification
- [docs/DB_WEB_AUDIT.md](file:///C:/earlyLearningHub/EarlyLearn-Hub-2/docs/DB_WEB_AUDIT.md) — Cross-layer database and frontend alignment audit
- [docs/CLEANUP_APPLIED.md](file:///C:/earlyLearningHub/EarlyLearn-Hub-2/docs/CLEANUP_APPLIED.md) — Removed dead files, styles, and exports log
- [docs/AUDIT_REPORT.md](file:///C:/earlyLearningHub/EarlyLearn-Hub-2/docs/AUDIT_REPORT.md) — Full-repository audit & fix statuses
- [docs/SECURITY_AUDIT.md](file:///C:/earlyLearningHub/EarlyLearn-Hub-2/docs/SECURITY_AUDIT.md) — Safe Browsing, CSP, and dependency audit
- [docs/SCHEMA.md](file:///C:/earlyLearningHub/EarlyLearn-Hub-2/docs/SCHEMA.md) — Normalized 3NF database table & relationship overview
- [docs/TEST_PLAN.md](file:///C:/earlyLearningHub/EarlyLearn-Hub-2/docs/TEST_PLAN.md) — Complete role & backend function test matrix
- [docs/MANUAL_TEST_CHECKLIST.md](file:///C:/earlyLearningHub/EarlyLearn-Hub-2/docs/MANUAL_TEST_CHECKLIST.md) — Step-by-step browser QA checklist
- [docs/sam/README.md](file:///C:/earlyLearningHub/EarlyLearn-Hub-2/docs/sam/README.md) — System Administration and Maintenance Manual (`00`–`07`)

### Feature & Implementation Docs
- [docs/PROGRESS_FLOW.md](file:///C:/earlyLearningHub/EarlyLearn-Hub-2/docs/PROGRESS_FLOW.md) — Curriculum-to-Progress flow architecture & rules
- [docs/REPORT_TEMPLATES.md](file:///C:/earlyLearningHub/EarlyLearn-Hub-2/docs/REPORT_TEMPLATES.md) — Printable CSV/PDF/DOCX report templates & Overview mode
- [docs/CLIENT_FIXES_BATCH.md](file:///C:/earlyLearningHub/EarlyLearn-Hub-2/docs/CLIENT_FIXES_BATCH.md) — 8-item client fixes & age consistency batch
- [docs/INVITE_FLOWS_AUDIT.md](file:///C:/earlyLearningHub/EarlyLearn-Hub-2/docs/INVITE_FLOWS_AUDIT.md) — End-to-end invite & learner roster audit
- [docs/GOOGLE_AUTH.md](file:///C:/earlyLearningHub/EarlyLearn-Hub-2/docs/GOOGLE_AUTH.md) — Google OAuth setup & `/auth/setup` flow
- [docs/EMAIL_NOTIFICATIONS.md](file:///C:/earlyLearningHub/EarlyLearn-Hub-2/docs/EMAIL_NOTIFICATIONS.md) — Opt-in email outbox, Brevo/Resend & templates
- [docs/ADMIN_USERS_AND_ACCESS.md](file:///C:/earlyLearningHub/EarlyLearn-Hub-2/docs/ADMIN_USERS_AND_ACCESS.md) — Admin governance & role boundaries
- [docs/UNIFIED_SIGNUP.md](file:///C:/earlyLearningHub/EarlyLearn-Hub-2/docs/UNIFIED_SIGNUP.md) — Role-neutral signup & parent onboarding

### Historical Audits, Fixes & Verification Logs
- [docs/ADMIN_ROUND3.md](file:///C:/earlyLearningHub/EarlyLearn-Hub-2/docs/ADMIN_ROUND3.md) • [docs/AUDIT.md](file:///C:/earlyLearningHub/EarlyLearn-Hub-2/docs/AUDIT.md) • [docs/CLEANUP_REPORT.md](file:///C:/earlyLearningHub/EarlyLearn-Hub-2/docs/CLEANUP_REPORT.md) • [docs/DELETE_ACCOUNTS.md](file:///C:/earlyLearningHub/EarlyLearn-Hub-2/docs/DELETE_ACCOUNTS.md) • [docs/E2E_REPORT.md](file:///C:/earlyLearningHub/EarlyLearn-Hub-2/docs/E2E_REPORT.md) • [docs/FINAL_AUDIT.md](file:///C:/earlyLearningHub/EarlyLearn-Hub-2/docs/FINAL_AUDIT.md)
- [docs/FIX_CHILDREN_COUNT.md](file:///C:/earlyLearningHub/EarlyLearn-Hub-2/docs/FIX_CHILDREN_COUNT.md) • [docs/FIX_COUNTS_ROUTING.md](file:///C:/earlyLearningHub/EarlyLearn-Hub-2/docs/FIX_COUNTS_ROUTING.md) • [docs/FIX_NOTIFICATIONS.md](file:///C:/earlyLearningHub/EarlyLearn-Hub-2/docs/FIX_NOTIFICATIONS.md) • [docs/FIX_PARENT_CHILD_NAME.md](file:///C:/earlyLearningHub/EarlyLearn-Hub-2/docs/FIX_PARENT_CHILD_NAME.md) • [docs/FIX_QUERY_ERRORS.md](file:///C:/earlyLearningHub/EarlyLearn-Hub-2/docs/FIX_QUERY_ERRORS.md) • [docs/FIX_REGCODE_REPORTS.md](file:///C:/earlyLearningHub/EarlyLearn-Hub-2/docs/FIX_REGCODE_REPORTS.md)
- [docs/FIX_RENAME_LEFTOVERS.md](file:///C:/earlyLearningHub/EarlyLearn-Hub-2/docs/FIX_RENAME_LEFTOVERS.md) • [docs/FIX_SIGNUP.md](file:///C:/earlyLearningHub/EarlyLearn-Hub-2/docs/FIX_SIGNUP.md) • [docs/FIX_SUBMISSIONS_DISPLAY.md](file:///C:/earlyLearningHub/EarlyLearn-Hub-2/docs/FIX_SUBMISSIONS_DISPLAY.md) • [docs/FIX_SYNC.md](file:///C:/earlyLearningHub/EarlyLearn-Hub-2/docs/FIX_SYNC.md) • [docs/FIX_TEACHER_DASHBOARD.md](file:///C:/earlyLearningHub/EarlyLearn-Hub-2/docs/FIX_TEACHER_DASHBOARD.md) • [docs/FIX_WHITE_SCREEN_STORM.md](file:///C:/earlyLearningHub/EarlyLearn-Hub-2/docs/FIX_WHITE_SCREEN_STORM.md)
- [docs/HARDCODED_DATA_AUDIT.md](file:///C:/earlyLearningHub/EarlyLearn-Hub-2/docs/HARDCODED_DATA_AUDIT.md) • [docs/LOADER_REPLACE.md](file:///C:/earlyLearningHub/EarlyLearn-Hub-2/docs/LOADER_REPLACE.md) • [docs/LOGIN_FLIP.md](file:///C:/earlyLearningHub/EarlyLearn-Hub-2/docs/LOGIN_FLIP.md) • [docs/MANAGE_USERS_FIX.md](file:///C:/earlyLearningHub/EarlyLearn-Hub-2/docs/MANAGE_USERS_FIX.md) • [docs/MANUAL_CHECKS.md](file:///C:/earlyLearningHub/EarlyLearn-Hub-2/docs/MANUAL_CHECKS.md)
- [docs/PALETTE_REPORT.md](file:///C:/earlyLearningHub/EarlyLearn-Hub-2/docs/PALETTE_REPORT.md) • [docs/PARENT_DASHBOARD_EVAL.md](file:///C:/earlyLearningHub/EarlyLearn-Hub-2/docs/PARENT_DASHBOARD_EVAL.md) • [docs/PARENT_UI_POLISH.md](file:///C:/earlyLearningHub/EarlyLearn-Hub-2/docs/PARENT_UI_POLISH.md) • [docs/PASSWORD_RESET_EVAL.md](file:///C:/earlyLearningHub/EarlyLearn-Hub-2/docs/PASSWORD_RESET_EVAL.md) • [docs/POPUP_REPORT.md](file:///C:/earlyLearningHub/EarlyLearn-Hub-2/docs/POPUP_REPORT.md)
- [docs/QA_FEEDBACK_STATUS.md](file:///C:/earlyLearningHub/EarlyLearn-Hub-2/docs/QA_FEEDBACK_STATUS.md) • [docs/QA_REPORT.md](file:///C:/earlyLearningHub/EarlyLearn-Hub-2/docs/QA_REPORT.md) • [docs/QA_ROUND2_STATUS.md](file:///C:/earlyLearningHub/EarlyLearn-Hub-2/docs/QA_ROUND2_STATUS.md) • [docs/RENAME_CDCS.md](file:///C:/earlyLearningHub/EarlyLearn-Hub-2/docs/RENAME_CDCS.md) • [docs/REQUIREMENTS_STATUS.md](file:///C:/earlyLearningHub/EarlyLearn-Hub-2/docs/REQUIREMENTS_STATUS.md)
- [docs/RESPONSIVE_REPORT.md](file:///C:/earlyLearningHub/EarlyLearn-Hub-2/docs/RESPONSIVE_REPORT.md) • [docs/RLS_RECURSION_FIX.md](file:///C:/earlyLearningHub/EarlyLearn-Hub-2/docs/RLS_RECURSION_FIX.md) • [docs/UI_REDUNDANCY_AUDIT.md](file:///C:/earlyLearningHub/EarlyLearn-Hub-2/docs/UI_REDUNDANCY_AUDIT.md) • [docs/USE_CASE_STATUS.md](file:///C:/earlyLearningHub/EarlyLearn-Hub-2/docs/USE_CASE_STATUS.md)
- [docs/VERIFY_ADMIN.md](file:///C:/earlyLearningHub/EarlyLearn-Hub-2/docs/VERIFY_ADMIN.md) • [docs/VERIFY_PARENT.md](file:///C:/earlyLearningHub/EarlyLearn-Hub-2/docs/VERIFY_PARENT.md) • [docs/VERIFY_SHARED.md](file:///C:/earlyLearningHub/EarlyLearn-Hub-2/docs/VERIFY_SHARED.md) • [docs/VERIFY_TEACHER.md](file:///C:/earlyLearningHub/EarlyLearn-Hub-2/docs/VERIFY_TEACHER.md)
