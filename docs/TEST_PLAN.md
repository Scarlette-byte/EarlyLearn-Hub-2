# EarlyLearn Hub — Function Inventory & Test Plan

This document catalogs every user-facing feature and backend primitive (RPCs, Edge Functions, triggers, views, and scheduled jobs) in EarlyLearn Hub, organized by role, along with expected behavior, authorization boundaries, and test coverage mapping.

---

## Legend — Test Layers
- **Unit (Vitest):** Deterministic JS pure-logic & schema/route matrix tests (`npm test`).
- **SQL / RLS:** Direct Postgres SQL assertions against a **TEST** Supabase project (`supabase/tests/*.sql`).
- **API (Newman):** Automated HTTP/REST/Auth/RPC/Edge Function suite (`npm run test:api`, **TEST** project only).
- **Manual UI:** Browser checklist (`docs/MANUAL_TEST_CHECKLIST.md`).

---

## 1. Authentication & Account Lifecycle (`Auth`)

| Function / Flow | Location | Expected Behavior | Allowed Callers | Blocked Callers | How Tested |
|---|---|---|---|---|---|
| **Manual email login** | `src/pages/Login.jsx`, Supabase Auth `signInWithPassword` | Signs in verified user; checks `profiles.is_active`, teacher status, and `must_change_password`; routes by `app_metadata.role` (`?next=` allowlisted). | Any valid active account | Suspended (`is_active=false`), invalid credentials (neutral error text) | API (Newman), Manual UI |
| **Mobile phone / Teacher ID login** | `src/lib/supabaseClient.js` (`normalizeAuthIdentifier`), `Login.jsx` | Maps `09...` / `+639...` -> `09...@earlylearn.ph` and `TCH-...` -> `tch-...@earlylearn.ph` cleanly before password auth. | Parent (mobile) or Teacher (`TCH-*` / mobile) | Malformed credentials (neutral error text) | Unit (Vitest), Manual UI |
| **Google OAuth sign-in / sign-up** | `src/components/GoogleAuthButton.jsx`, `src/pages/AuthCallback.jsx` | Redirects to `${origin}/auth/callback`; existing accounts route to dashboard/pending/rejected; new Google users go to `/auth/setup` with zero role. | Public (Google OAuth) | Any attempt to become `admin` via Google | Manual UI, API (Newman) |
| **Google first-time setup** | `src/pages/GoogleSetup.jsx`, `public.complete_google_signup` | Assigns `parent` (`student`) or `teacher` (`pending`) `app_metadata.role`; saves clean contact/CDC; never allows `admin`. | Authenticated user with no existing role | Existing roled users (returns `already_setup`), `admin` or unknown role (`RAISE EXCEPTION`) | API (Newman), Manual UI |
| **Pending / Rejected / Suspended screens** | `src/components/ProtectedRoute.jsx`, `Login.jsx`, `GoogleSetup.jsx` | Pending teachers see Waiting for MSWDO Approval; rejected teachers see reason + contact info; pending/rejected parents see inline gate or onboarding status; inactive (`is_active=false`) denied. | Unapproved/suspended authenticated user | Must NOT access dashboard data queries | API (Newman), SQL/RLS, Manual UI |
| **Sign out** | `src/components/DashboardLayout.jsx`, `StudentDashboard.jsx` | Calls `supabase.auth.signOut()`, clears active session & local dashboard caches, redirects to `/login`. | Authenticated user | N/A | Manual UI |
| **Forgot / Reset Password** | `src/pages/Login.jsx` (`resetPasswordForEmail`) | Sends password reset link for real emails (`role-neutral` messaging); synthetic `@earlylearn.ph` accounts instructed to contact Teacher/MSWDO/Admin. | Public (real email accounts) | N/A (rate-limited by Supabase Auth) | Manual UI |
| **Forced password change** | `Login.jsx`, `ProtectedRoute.jsx`, `complete-password-change` Edge Function | Accounts with `must_change_password = true` (temporary passwords) cannot enter dashboard until updating password; clears `app_metadata.must_change_password` server-side. | Authenticated user with valid session | Unauthenticated (`401`) | API (Newman), Manual UI |
| **Connect Google** | `StudentDashboard.jsx`, `TeacherDashboard.jsx` (`linkIdentity` / Google auth settings) | Links Google identity to existing email/phone account without overwriting server-trusted `app_metadata.role`. | Authenticated Parent or Teacher | Unauthenticated (`401`) | Manual UI |

---

## 2. Administrator Functions (`Admin` / MSWDO)

| Function / Flow | Location | Expected Behavior | Allowed Callers | Blocked Callers | How Tested |
|---|---|---|---|---|---|
| **Invite Admin (issue / list / resend / revoke)** | `AdminManageUsers.jsx`, `admin-invite` Edge Function | Generates unguessable SHA-256 hashed single-use token (expiring); queues opt-in/transactional invite; admins listed cleanly. | Active `admin` | Teacher, Parent, Anon (`401`/`403`) | API (Newman), SQL/RLS, Manual UI |
| **Accept Admin Invite** | `src/pages/AdminInviteAccept.jsx`, `admin-invite` (`action: 'accept'`) | Validates unexpired unused token + matching email; rejects Google-signed-in users by default; sets `app_metadata.role = 'admin'`. | Email/password user matching invited email + valid token | Google OAuth user (`403`), mismatched email, expired/used/revoked token | API (Newman), Manual UI |
| **Manage Users — Teacher Approve / Reject / Suspend / Reactivate** | `AdminManageUsers.jsx`, `teacher-approval`, `admin-account-action`, `delete-teacher` | Approves pending teachers (generates registration code + default class), rejects with reason, suspends/reactivates (`is_active`), or archives/permanently deletes non-admin accounts. Prevents self-suspend or removing last admin. | Active `admin` | Teacher, Parent, Anon (`401`/`403`); cannot target self or last active admin | API (Newman), Manual UI |
| **Reset Password (Admin scope)** | `AdminManageUsers.jsx`, `admin-reset-password` Edge Function | Generates server-side CSPRNG temp password (`must_change_password: true`, 60-min expiry), revokes target sessions, logs audit event. | Active `admin` targeting **teacher** or **parent** | Teacher, Parent, Anon (`403`); target `admin` or `self` (`403`); Google-only without password (`400`/`403`) | API (Newman), Manual UI |
| **Manage Users Sign-In Badges** | `AdminManageUsers.jsx` | Shows auth provider / status / code badges cleanly without mixing parents into learner tables. | Active `admin` | Teacher, Parent | Manual UI |
| **Curriculum Guides, Topics & Skills** | `CurriculumGuides.jsx`, `CurriculumTopicsSkillsModal.jsx`, `curriculumService.js`, `progressFlowService.js` | Create/edit/soft-delete guides (`file_path` optional; PDF/DOCX `<=20 MB`), manage Quarters -> Themes -> Weeks -> Topics and `topic_skills` + DepEd ECCD references; `admin_remove_or_archive_topic_skill` deletes unused skills or archives rated skills. | Active `admin` | Teacher, Parent (`RLS` / `403`) | API (Newman), SQL/RLS, Manual UI |
| **Assign Guide / Quarter to Teachers** | `CurriculumGuides.jsx` (`curriculum_guide_assignments`) | Assign to All Approved Teachers, Specific Teacher, CDC, or Class; triggers multi-target `trg_notify_curriculum_assigned` (in-app + opt-in email). | Active `admin` | Teacher, Parent (`403`) | API (Newman), SQL/RLS, Manual UI |
| **Day Care Centers Monitoring** | `DaycareCenterMonitoring.jsx`, `cdcService.js` | View/update `child_development_centers` and center permit metadata. | Active `admin` | Teacher/Parent writes blocked | Manual UI |
| **Enrollment & Progress Reports** | `ReportsGeneration.jsx`, `reportRegistry.js`, `MswdOverview.jsx` | Deduplicated strictly by `student.id` (children only, excluding rejected); computes age from `birthdate`; exports CSV/PDF/DOCX templates; shows municipal `get_admin_progress_summary()`. | Active `admin` | Parent, cross-teacher data blocked | Unit (Vitest), API (Newman), Manual UI |
| **Registered Children & Needs Review Ages** | `EnrolleePopulation.jsx`, `ChildRecordsManagement.jsx` | Lists children with canonical `computeChildAge` labels, highlights missing/invalid/out-of-PreK birthdates with **Needs Review** badge & filter toggle, and allows correction (`update_learner_and_guardian`). | Active `admin` | Parent, other-class Teacher | Unit (Vitest), Manual UI |
| **Email Outbox Log & Audit Logs** | `AdminEmailLog.jsx`, `audit.logs`, `email_outbox` | Admin-only read access to `audit.logs` and masked `email_outbox` status; never exposes child PII or tokens. | Active `admin` | Teacher, Parent, Anon (`403` / empty RLS) | API (Newman), SQL/RLS, Manual UI |
| **Notifications & Email Settings** | `NotificationBell.jsx`, `NotificationEmailSettings.jsx` | View/mark own notifications read; opt-in verified notification email + category toggles (`notification-email-preferences`). | Authenticated user (own rows) | Cross-user notification reads/writes | API (Newman), Manual UI |

---

## 3. Teacher / Child Development Worker Functions (`Teacher`)

| Function / Flow | Location | Expected Behavior | Allowed Callers | Blocked Callers | How Tested |
|---|---|---|---|---|---|
| **Teacher Dashboard Overview** | `TeacherDashboard.jsx`, `v_teacher_dashboard_summary` | Displays class learner count, pending link requests, pending submissions, assigned curriculum summary, and own CDC info. | Approved active `teacher` | Unapproved teacher, Parent, Anon | Manual UI |
| **My Learners (Children Only Roster)** | `TeacherDashboard.jsx`, `learnersService.js` (`getTeacherClassRoster`) | Shows active enrolled children (`students`) only; never shows parents as learner rows; displays clean phone (`No contact number` when absent), accurate derived status, computed age (`src/lib/age.js`), sticky first column, and `Actions` menu (no Reset Password). | Approved active `teacher` (own class/unassigned CDC) | Other teachers (`RLS`), Parents (`RLS`) | SQL/RLS, API (Newman), Manual UI |
| **Pending Link Requests (Confirm / Reject)** | `TeacherDashboard.jsx`, `teacher_review_child_link` | Lists pending parent-submitted child link requests for teacher's class; approves (`approval_status='approved'`) or rejects with optional reason (`enrollments.status='dropped'`). | Approved active `teacher` owning the child's class | Wrong teacher (`Forbidden`), Parent (`Forbidden`) | API (Newman), SQL/RLS, Manual UI |
| **Learner Details & Create Parent Modal** | `TeacherDashboard.jsx`, `create-parent` Edge Function | View/edit child & guardian details (`update_learner_and_guardian`); create parent + child with required `birthdate` (3–4y11m) + CSPRNG temp password (24h, `must_change_password: true`). | Approved active `teacher` / `admin` | Parent (`403`), Unapproved teacher (`403`), wrong-class teacher | API (Newman), Manual UI |
| **Curriculum Guide (Read-Only) & Assign Topic to Class** | `TeacherAssignedCurriculumPanel.jsx`, `assign_topic_to_class` | Views only assigned non-deleted guides (optional signed file download, zero edit/delete controls); assigns 1 topic/activity per week to own class (`assignments`). | Approved teacher assigned to guide | Unassigned teacher (RLS hides guide), Teacher editing `curricula`/`topics`/`topic_skills`, Parent assigning | API (Newman), SQL/RLS, Manual UI |
| **Materials Upload** | `TeacherUploadModal.jsx`, `TeacherDashboard.jsx` | Uploads learning materials to private `teacher-materials` bucket with signed URL resolution. | Approved active `teacher` / `admin` | Parent upload (`RLS`), unsafe `javascript:` URLs blocked | Unit (Vitest), Manual UI |
| **Submissions Review, Skill Rating & Redo** | `TeacherSubmissionsCheckingPanel.jsx`, `review_submission_and_rate`, `ask_submission_redo` | Views child's private submission media via signed URL; rates topic skills (`not_yet`, `emerging`, `developing`, `mastered`), adds comment -> status `'checked'`, evaluates server-side badges; or requests redo (`'redo_requested'`, reason). | Approved active `teacher` owning the assignment's class | Other teachers (`Forbidden`), Parents (`Forbidden`) | API (Newman), SQL/RLS, Manual UI |
| **Class & Student-Targeted Announcements** | `TeacherDashboard.jsx` (`announcements`), `trg_notify_announcement_created` | Posts to Whole Class (`target_type='class'`) or Specific Child (`target_type='student'`, `target_student_id`); personal announcements notify/email only that child's confirmed `student_parents`. | Approved active `teacher` (`author_id = auth.uid()`, owns class & enrolled child) | Cross-class teacher, Parent insert (`RLS`) | API (Newman), SQL/RLS, Manual UI |
| **Teacher Reports & Class Progress** | `TeacherReportSheet.jsx`, `TeacherChildDevelopment.jsx`, `get_teacher_class_progress_summary` | ECCD assessments (`BOSY`/`MOSY`/`EOSY`), age computation via `src/lib/age.js`, and class topic progress overview. | Approved active `teacher` | Parents (`Forbidden`), cross-class teachers | API (Newman), Manual UI |
| **Teacher Profile & Registration Code Controls** | `TeacherDashboard.jsx`, `set_teacher_registration_code_state` | Updates clean profile (`contact_number` without `\|\|CODE:`), regenerates or toggles teacher registration code active/disabled (`registration_code_active`). | Approved active `teacher` (own row) or `admin` | Other teachers, Parents (`Forbidden`) | API (Newman), Manual UI |

---

## 4. Parent / Guardian Functions (`Parent` / DB role `'student'`)

| Function / Flow | Location | Expected Behavior | Allowed Callers | Blocked Callers | How Tested |
|---|---|---|---|---|---|
| **Parent Onboarding & Add Child (Teacher Code + Birthdate)** | `ParentOnboarding.jsx`, `verify_teacher_registration_code`, `link_parent_children_with_code` | Verifies active teacher registration code (rate-limited 15 / 10 min); requires child full name + valid Pre-K birthdate (3y0m–4y11m) with live age readout; creates pending child + link + enrollment; notifies teacher. | Authenticated Parent (`student` role) | Disabled/invalid code (`invalid`), rate-limited (`rate_limited`), out-of-range/future birthdate (`RAISE EXCEPTION`), direct table `INSERT` (`RLS` blocked) | API (Newman), SQL/RLS, Manual UI |
| **Edit / Add Child Birthdate** | `StudentDashboard.jsx` (`My Child`), `parent_update_child_birthdate` | Updates birthdate for linked child (3y0m–4y11m bounds), logs `child_birthdate_corrected`, notifies class teacher. | Confirmed parent of that child | Unlinked parent (`Forbidden`), future/invalid/out-of-range date | API (Newman), Manual UI |
| **Parent Home Dashboard** | `StudentDashboard.jsx` | Shows active/pending children with computed age, assigned activities summary, personal/class announcements, and pending gate notice if unapproved. | Authenticated Parent | Direct read of other families' children (`RLS`) | SQL/RLS, Manual UI |
| **Activities & Private Submissions (including Redo)** | `ParentAssignedActivitiesList.jsx`, `submit_child_activity` | Views class assignments for confirmed child; uploads photo/video/PDF (`<=25 MB` video/doc, `<=10 MB` image) to private `student-submissions`; resubmits cleanly on `redo_requested` incrementing `attempt_number`. | Confirmed parent of active enrolled child | Unconfirmed/pending parent, parent of unlinked child (`Forbidden`) | API (Newman), SQL/RLS, Manual UI |
| **Parent Progress Tab & Badges** | `ParentProgressView.jsx`, `get_child_progress_overview`, `v_child_topic_progress` | Shows server-computed topic percentage (`avg(score)/3 * 100`), level label, skill history, teacher comments, and earned `student_badges`. | Confirmed parent of child (`teacher`/`admin` also allowed) | Direct client `INSERT`/`UPDATE` on `topic_skill_ratings`, `submission_teacher_feedback`, `student_badges` (`RLS` blocked); wrong parent (`Forbidden`) | Unit (Vitest), API (Newman), SQL/RLS, Manual UI |
| **Announcements Feed** | `StudentDashboard.jsx`, `announcements_parent_select` | Shows class announcements for enrolled class plus personal announcements targeted to their own child (`Personal Update for <Child>`). | Parent of enrolled/targeted child | Parents of other children (`RLS` hides other `student` targeted posts) | API (Newman), SQL/RLS, Manual UI |
| **Notifications & Opt-In Email Settings** | `NotificationBell.jsx`, `NotificationEmailSettings.jsx`, `EmailAction.jsx` | Toggle category preferences (`class_updates`, `announcements`, `submissions_and_approvals`), verify non-synthetic email via 24h token, or 1-click HMAC unsubscribe without logging in. | Authenticated user (prefs), Public valid HMAC/verification token | Invalid/expired verification or HMAC token (`400`/`403`) | API (Newman), Manual UI |

---

## 5. Backend Functions, Edge Functions, Triggers, Views & Scheduled Jobs

### Database RPCs (`public.*`)
| Object | Access | Purpose / Test Coverage |
|---|---|---|
| `current_app_role()`, `is_admin()`, `is_admin_or_superadmin()`, `is_approved_teacher()`, `current_teacher_cdc_id()`, `is_class_teacher_owner()`, `is_teacher_assigned_curriculum()`, `is_teacher_of_student_or_cdc()`, `confirmed_student_ids_for_parent()`, `confirmed_class_ids_for_parent()`, `is_confirmed_parent_of_student()` | `authenticated` (RLS helpers) | Tested via SQL/RLS suite (`supabase/tests/`) and Newman cross-role denials. |
| `list_public_cdcs()` | `anon`, `authenticated` | Public dropdown data for sign-up / Google setup. Tested in Newman Auth/Parent & Teacher SignUp. |
| `normalize_registration_code()`, `generate_teacher_reg_code()`, `verify_teacher_registration_code()` | `anon`/`authenticated` (rate-limited 15 / 10 min) | Tested in Newman (valid, invalid, disabled, rate limit) and SQL tests. |
| `link_parent_children_with_code()`, `cancel_pending_child_link()`, `teacher_review_child_link()` | `authenticated` | Tested in Newman (Parent + Teacher flows & wrong-teacher denial) and SQL tests. |
| `complete_google_signup()` | `authenticated` | Tested in Newman (`admin` & unknown role rejected) and SQL tests. |
| `compute_child_age_months()`, `compute_eccd_age_bracket()`, `parent_update_child_birthdate()` | `authenticated` / `anon` (pure helpers) | Tested in SQL tests (`supabase/tests/`) matching `src/lib/age.js` + `src/lib/ageBrackets.js` Vitest assertions. |
| `assign_topic_to_class()`, `admin_remove_or_archive_topic_skill()`, `submit_child_activity()`, `review_submission_and_rate()`, `ask_submission_redo()` | `authenticated` | Tested end-to-end in Newman (Admin, Teacher, Parent, Cross-Role Denial). |
| `get_child_progress_overview()`, `get_teacher_class_progress_summary()`, `get_admin_progress_summary()` | `authenticated` | Tested in Newman (`Admin`, `Teacher`, `Parent` + wrong-parent denial). |
| `update_learner_and_guardian()`, `set_teacher_registration_code_state()`, `sync_parent_signup_to_normalized()`, `log_event()`, `create_notification()`, `enqueue_notification_email()`, `archive_old_notifications()` | `authenticated` / `SECURITY DEFINER` (`service_role` for retention) | `set_teacher_registration_code_state` tested in Newman; trigger-driven `create_notification`/`enqueue_notification_email` verified indirectly via notifications/outbox isolation. |

### Edge Functions (`supabase/functions/*`)
| Function | Auth Requirement | Verification Method |
|---|---|---|
| `admin-invite` | Active `admin` JWT (`issue`/`list`/`resend`/`revoke`); `token` + matching email (`accept`, rejects Google OAuth) | Newman Admin + Auth/Denial suites |
| `admin-account-action` | Active `admin` JWT (`deactivate`/`reactivate`; blocks self/last admin) | Newman Admin + Cross-role denial |
| `admin-reset-password` | Active `admin` JWT (`teacher`/`parent` only; blocks `admin`/`self`, requires reason `>=5` chars) | Newman Admin + Cross-role denial |
| `delete-teacher` | Active `admin` JWT (`archive` or `permanent` with `confirmName`; blocks self/admin) | Newman Cross-role denial + code review |
| `teacher-approval` | Active `admin` JWT (`approved`/`rejected`) | Newman Admin + Cross-role denial |
| `teacher-register` | Public rate-limited (`5/hr/IP`); creates `pending` teacher (`app_metadata` server-assigned) | Newman Cross-role/validation checks + Manual UI |
| `create-parent` | Active `admin` or approved `teacher` JWT (rate-limited `20/hr`, validates Pre-K `birthdate`, 24h CSPRNG temp password) | Newman Teacher/Admin + Cross-role denial (`parent` -> `403`) |
| `complete-password-change` | Authenticated JWT (`401` if missing) | Newman Auth + Cross-role denial (`401` unauth) |
| `notification-email-preferences` | Authenticated JWT (`set_email`, `update_prefs`), or valid token (`verify`, `unsubscribe`) | Newman Parent + invalid token denial (`400`/`401`) |
| `send-notification-emails` | `x-webhook-secret` OR `service_role` OR active `admin` JWT; respects `EMAIL_NOTIFICATIONS_ENABLED=false` | Newman (`401`/`403` denial + `self_check` with admin JWT) |
| `brevo-webhook` | `BREVO_WEBHOOK_SECRET` via `x-brevo-secret`, `Bearer`, or `?secret=` | Newman (`401` missing/invalid secret) |
| `create-admin` | Always returns `410 Gone` | Newman denial check (`410`) |

### Database Triggers, Views & Scheduled Jobs
- **Triggers:** `trg_guard_profile_sensitive_columns`, `trg_guard_admin_self_and_last_admin`, `trg_sync_non_admin_role_claim`, `trg_guard_notification_settings`, `trg_notify_curriculum_assigned`, `trg_sync_announcements_legacy_columns`, `trg_notify_announcement_created`, `trg_notify_teachers_announcement`, `trg_notify_assignment_created`, `trg_notify_material_created`, `trg_notify_submission`, `trg_notify_parent_pending_approval`, `trg_notify_student_link_decision`, `trg_notify_teacher_application`, `trg_notify_enrollment_change`, `trg_eccd_assessments_updated_at`, `audit.trg_audit_*`. *(Legacy conflicting `019` trigger `trg_notify_announcement_posted` dropped in `046`.)*
- **Views (`security_invoker = true`):** `v_admin_dashboard_summary`, `v_teacher_dashboard_summary`, `v_student_dashboard_summary`, `v_cdc_enrollment_counts`, `v_child_skill_latest`, `v_child_topic_progress`.
- **Scheduled Jobs / Webhooks:** Supabase Database Webhook on `email_outbox` `INSERT` -> `send-notification-emails`; optional 5-minute cron invoking `send-notification-emails` for retries/cap resumption; optional periodic `archive_old_notifications(90)`.
