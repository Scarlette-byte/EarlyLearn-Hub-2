# EarlyLearn Hub — Normalized 3NF Schema (`001`–`054`)

This document describes the normalized PostgreSQL/Supabase schema implemented across `supabase/migrations/001` through `054`. Packed string hacks (`||CODE:`, `||META:`, `[TEACHER_PROFILE_SYNC]`, `[MSWD_ASSIGNMENT]`, `[TEACHER_ANNOUNCEMENT]`) are replaced by typed columns, normalized child tables, foreign keys, and compatibility views (`v_eccd_assessments_compat`, `v_cdc_enrollment_counts`, `v_*_dashboard_summary`).

## Entity Relationship Overview

```mermaid
erDiagram
  barangays ||--o{ child_development_centers : "locates"
  barangays ||--o{ students : "home_barangay"

  profiles ||--o| teachers : "is"
  profiles ||--o| parents : "is"
  profiles ||--o| user_notification_settings : "configures"
  profiles ||--o{ notifications : "receives"
  profiles ||--o{ email_outbox : "queues"
  profiles ||--o{ generated_reports : "exports"

  child_development_centers ||--o{ teachers : "staffs"
  child_development_centers ||--o{ classes : "hosts"
  child_development_centers ||--o{ students : "enrolls_at"
  child_development_centers ||--o{ cdc_monitoring_reports : "monitored_by"

  parents ||--o{ student_parents : "links"
  students ||--o{ student_parents : "links"
  classes ||--o{ enrollments : "contains"
  students ||--o{ enrollments : "enrolls"

  curricula ||--o{ topics : "organizes"
  curricula ||--o{ curriculum_guide_assignments : "assigns"
  topics ||--o{ topic_skills : "defines"
  topics ||--o{ assignments : "contains"
  classes ||--o{ assignments : "assigned_to"
  teachers ||--o{ mswd_topic_assignments : "receives_mswd_task"
  mswd_topic_assignments ||--o{ mswd_topic_assignment_items : "tracks_item"

  categories ||--o{ materials : "categorizes"
  teachers ||--o{ materials : "uploads"
  classes ||--o{ materials : "scopes"
  topics ||--o{ materials : "supports"

  assignments ||--o{ submissions : "receives"
  students ||--o{ submissions : "submits"
  submissions ||--o{ submission_files : "attaches"
  submissions ||--o{ submission_teacher_feedback : "receives_feedback"
  submissions ||--o{ topic_skill_ratings : "rated_by"
  topic_skills ||--o{ topic_skill_ratings : "evaluated_for"
  badge_definitions ||--o{ student_badges : "defines_milestone"
  students ||--o{ student_badges : "earns"

  child_development_centers ||--o{ announcements : "targets_cdc"
  classes ||--o{ announcements : "targets_class"
  students ||--o{ announcements : "targets_student"

  students ||--o{ eccd_assessments : "evaluated_in"
  eccd_assessments ||--o{ eccd_domain_scores : "scores_domain"
  parents ||--o{ consents : "grants"
  students ||--o{ consents : "subject_of"
```

## Core & Normalized Tables (`001`–`054`)

| Table | Purpose | Key Columns & Constraints |
|---|---|---|
| `barangays` | Canonical municipality barangays | `id`, `name` (unique), `municipality`, `province` |
| `child_development_centers` | Child Development Centers & Learning Centers | `id`, `barangay_id` (FK -> `barangays`), `name`, `center_type`, `status` (`active` \| `inactive` \| `pending`), `deleted_at` |
| `profiles` | Base user profile (1:1 with `auth.users`) | `id` (PK/FK `auth.users`), `email`, `full_name`, `phone_number`, `role` (`admin` \| `teacher` \| `student`), `must_change_password`, `created_at` (`timestamptz`), `updated_at` (`timestamptz`) |
| `teachers` | Teacher-specific attributes | `id` (PK/FK `profiles`), `teacher_code`, `registration_code`, `registration_code_active`, `cdc_id` (FK), `status` (`pending` \| `approved` \| `rejected` \| `suspended` \| `archived`), `is_active`, `approved_by` (FK) |
| `parents` | Parent/guardian attributes | `id` (PK/FK `profiles`), `occupation`, `address`, `preferred_contact` |
| `students` | Learner records | `id`, `lrn` (optional unique), `first_name`, `middle_name`, `last_name`, `birthdate`, `sex`, `barangay_id` (FK), `cdc_id` (FK), `approval_status`, `approved_by` (FK), `approved_at` |
| `student_parents` | M:N link between students and parents | `student_id` (FK), `parent_id` (FK), `relationship`, `is_primary_contact` |
| `classes` | Classrooms/sections | `id`, `cdc_id` (FK), `teacher_id` (FK `teachers`), `name`, `level` (`Pre-K1` \| `Pre-K2` \| `Kindergarten`), `school_year`, `is_active` |
| `enrollments` | Student enrollment in a class | `id`, `student_id` (FK), `class_id` (FK), `enrolled_at`, `status` (`active` \| `transferred` \| `completed` \| `dropped`), `withdrawn_by` (FK) |
| `categories` | Material & bilingual flashcard categories (`049`) | `id`, `name`, `icon` (`^[a-z0-9_-]+$`), `created_at` (`timestamptz`) |
| `curricula` | Curriculum frameworks | `id`, `title`, `level`, `school_year`, `description`, `created_by` (FK `profiles`), `deleted_at` |
| `curriculum_guide_assignments` | Guide assignments per teacher/CDC/class | `id`, `curriculum_id` (FK), `teacher_id` (FK), `cdc_id` (FK), `class_id` (FK), `assigned_by` (FK) |
| `mswd_topic_assignments` | MSWD admin multi-row topic tasks per teacher (`051`) | `id`, `curriculum_id` (FK), `teacher_id` (FK), `assigned_by` (FK), `title`, `quarter`, `week_label`, `status` (`assigned` \| `in_progress` \| `completed` \| `cancelled`) |
| `mswd_topic_assignment_items` | Per-topic completion status inside MSWD tasks (`051`) | `id`, `task_id` (FK -> `mswd_topic_assignments`), `topic_id` (FK), `topic_label`, `is_done`, `completed_at`, `sort_order` |
| `topics` | Curriculum units/topics | `id`, `curriculum_id` (FK), `title`, `quarter`, `sort_order`, `UNIQUE (id, curriculum_id)` |
| `topic_skills` | Observable ECCD skills per topic | `id`, `topic_id` (FK), `label`, `sort_order`, `is_active`, `UNIQUE (id, topic_id)` (`050`) |
| `assignments` | Class learning tasks/activities | `id`, `topic_id` (FK), `class_id` (FK), `teacher_id` (FK), `material_id` (FK), `title`, `instructions`, `due_at` |
| `materials` | Learning resources (`049` canonicalized) | `id`, `category_id` (FK), `class_id` (FK), `topic_id` (FK), `teacher_id` (FK), `created_by` (FK), `title`, `description`, `type`, `file_url`, `mime_type`, `file_size_bytes`, `metadata` (`jsonb`), `age_range` (`3-4` \| `5-6`), `status`, `is_published`, `deleted_at`, `created_at`/`updated_at` (`timestamptz`) |
| `submissions` | Student assignment submissions | `id`, `assignment_id` (FK), `student_id` (FK), `submitted_by` (FK), `checked_by` (FK), `reviewed_by` (FK), `superseded_by` (FK), `notes`, `status`, `rating`, `score`, `feedback`, `is_current`, `attempt_number`, `submitted_at`, `reviewed_at` |
| `submission_files` | Files attached to a submission | `id`, `submission_id` (FK), `file_url`, `file_name`, `mime_type`, `file_size_bytes` |
| `submission_teacher_feedback` | Teacher feedback audit log on submissions | `id`, `submission_id` (FK), `student_id` (FK), `assignment_id` (FK), `teacher_id` (FK), `kind`, `comment`, `idempotency_key` |
| `topic_skill_ratings` | Skill progress ratings per submission/student | `id`, `submission_id` (FK), `student_id` (FK), `topic_id`, `skill_id` (composite FK `(skill_id, topic_id) -> topic_skills(id, topic_id)` in `050`), `rating`, `rated_by` (FK) |
| `badge_definitions` / `student_badges` | Milestone badge definitions & awards | `badge_definitions(code PK, title, criteria)`; `student_badges(id, student_id FK, topic_id FK, submission_id FK, badge_code FK)` |
| `announcements` | School/class/student announcements | `id`, `cdc_id` (FK), `class_id` (FK), `target_student_id` (FK), `author_id` (FK), `target_type`, `title`, `body`, `published_at` |
| `eccd_assessments` | ECCD checklist evaluation headers | `id`, `student_id` (FK), `class_id` (FK), `assessor_id` (FK `teachers`), `assessment_period` (`BOSY` \| `MOSY` \| `EOSY`), `assessed_at`, `raw_total`, `scaled_score`, `interpretation`, `remarks` |
| `eccd_domain_scores` | 1NF/3NF normalized ECCD domain ratings (`051`) | `id`, `assessment_id` (FK -> `eccd_assessments`), `domain_code`, `status_label`, `raw_score`, `scaled_score`, `remarks`, `UNIQUE (assessment_id, domain_code)` |
| `consents` | Parent/guardian consent records | `id`, `student_id` (FK), `parent_id` (FK), `consent_type`, `granted`, `granted_at`, `revoked_at` |
| `notifications` / `notifications_archive` | In-app notifications & archive | `notifications(id, user_id FK, title, message, link, read_at)`; `notifications_archive` (`archived_from_user_id` FK added in `050`) |
| `user_notification_settings` / `email_outbox` | Email preferences & outbound queue | `user_notification_settings(user_id PK/FK, notification_email, email_verified_at, unsubscribed_at)`; `email_outbox(id, user_id FK, recipient_email_masked, event_type, status)` |
| `app_settings` | Admin-configurable global app & report settings (`055`) | `key` (PK), `value` (`report_noted_by_name` seeded), `updated_by` (FK -> `profiles`); Admin all via RLS; narrow read via `get_report_signatories()` |
| `admin_invites` / `registration_code_attempts` / `cdc_monitoring_reports` / `generated_reports` / `audit.logs` | Admin invites, brute-force throttle, monitoring snapshots, report history & append-only audit logs | Indexed FKs added in `050`; RLS & RPC grants hardened in `052`; `audit.logs` extended in `056` (`occurred_at`, `actor_id`, `source`, `action`, `record_id`, `entity_label`, `changed_fields`, `request_context`, `status`) with `audit.sensitive_columns`, `audit.table_exclusions`, `audit.enable_all_tables()`, and `get_audit_logs()` RPC |

## Compatibility Views (`051`)

- `v_eccd_assessments_compat`: Reconstructs legacy `domain_scores` JSONB object from `eccd_domain_scores` alongside `eccd_assessments` rows so existing readers and report exports remain seamless.
- `v_cdc_enrollment_counts`, `v_admin_dashboard_summary`, `v_teacher_dashboard_summary`, `v_student_dashboard_summary`: Join canonical `barangays` & `profiles` with `deleted_at IS NULL` and `!is_legacy_material_hack_title(title)` filters.

## RLS Policy Rule & Cycle-Free Helpers (`020` / `052`)

A policy on Table A must **never** directly query Table B if any policy on Table B queries Table A (directly or transitively). Always route cross-table membership checks through `STABLE SECURITY DEFINER` helpers (`SET search_path = ''`, schema-qualified `public.*` names, `(select auth.uid())`, `EXECUTE` granted only to `authenticated`):

- `is_admin()`, `is_admin_or_superadmin()`, `is_approved_teacher()`, `current_teacher_cdc_id()`
- `is_teacher_of_class(class_id)`, `class_ids_for_teacher()`, `is_teacher_of_student(student_id)`
- `is_parent_of_student(student_id)`, `student_ids_for_parent()`, `class_ids_for_parent()`, `is_parent_of_cdc(cdc_id)`
- `is_teacher_assigned_curriculum(curriculum_id)`, `can_teacher_read_curriculum_file(file_path)`
- Trigger-based privilege escalation guard: `guard_teacher_sensitive_columns()` (`052`) prevents non-admin self-updates on `teachers` from mutating `status`, `approved_by`, `approved_at`, `is_active`, or `registration_code` outside server RPCs.
