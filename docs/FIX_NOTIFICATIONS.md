# Fix Report: Notifications Across Admin, Teacher & Parent Dashboards

## 1. Per-Role Audit & Root Causes

| Role | What Appeared Today | Root Causes Found |
| --- | --- | --- |
| **Admin** | Only saw notifications if manually inserted; no alerts for new teacher applications or generated reports. | Missing DB triggers on `profiles` (teacher applications) and `generated_reports` (`008_notifications_and_triggers.sql`). |
| **Teacher** | Only saw `submission_received` with legacy `/teacher-dashboard` link; no alerts for pending parent registrations or curriculum guide assignments. | Missing DB triggers on `students` (pending approval) and `curriculum_guide_assignments`; legacy route links in `008`. |
| **Parent** | Only saw submission status updates, student approval/rejection, and ECCD published; no alerts for new topics, activities, materials, announcements, or enrollment changes. | Missing DB triggers on `assignments`, `materials`, `announcements`, `enrollments`, and `profiles` status/suspension. |
| **Bell UI (All Roles)** | Flat list capped at 20 items, badge count only counted within those 20 items, no timestamps, no icons, no Today/Earlier grouping, no loading skeleton, no toast, mobile `w-80` overflow. | `NotificationBell.jsx` computed `unreadCount` from `items.filter(...)`, lacked `head: true` count query, lacked grouping/icons/timestamps/skeleton/toast. |

---

## 2. Fixes Applied

### Database Triggers, Scoping & Retention (`supabase/migrations/026_notifications_triggers_and_retention.sql`)
- **Active Class Scoping (`get_active_class_parent_ids`):** Only notifies parents of learners with `enrollments.status = 'active'` and `students.approval_status = 'approved'`, excluding withdrawn/inactive learners.
- **Complete Event Triggers (DB-side, `SECURITY DEFINER`):**
  - `assignments` INSERT -> active enrolled parents (`topic_posted` / `activity_posted` -> `/parent/activities`)
  - `materials` INSERT -> active enrolled parents (`material_uploaded` -> `/parent/resources`)
  - `announcements` INSERT -> active enrolled parents scoped by `class_id` / `cdc_id` (`announcement_posted` -> `/parent/messages`)
  - `submissions` INSERT/UPDATE -> teacher on submit (`/teacher/submissions`), parent on review/return/rate (`/parent/activities`)
  - `students` INSERT (`pending`) -> class teacher(s) (`parent_pending_approval` -> `/teacher/learners`)
  - `profiles` UPDATE (`approval_status` / `is_active`) -> the user (`account_approved`, `account_rejected`, `account_suspended`)
  - `profiles` INSERT (`role = 'teacher'`, `pending`) -> active admins (`teacher_application` -> `/admin/users/teachers`)
  - `curriculum_guide_assignments` INSERT -> assigned teacher (`curriculum_assigned` -> `/teacher/assigned-topics`)
  - `enrollments` INSERT/UPDATE -> parent (`learner_added`, `learner_removed` -> `/parent/my-child`)
  - `generated_reports` INSERT -> active admins (`report_generated` -> `/admin/reports`)
- **Housekeeping:**
  - `idx_notifications_user_read_created` on `(user_id, read_at, created_at DESC)`.
  - Own-row RLS (`user_id = auth.uid()`).
  - `notifications_archive` table + `archive_old_notifications(90)` function for 90-day retention.

### Notification Bell UI (`src/components/NotificationBell.jsx`)
- **Live Unread Count:** Queries exact unread count (`count: 'exact', head: true`) and updates live on Realtime `INSERT` and `markRead` / `markAllRead`.
- **Today / Earlier Grouping:** Splits items into `Today` and `Earlier` sections.
- **Plain Friendly Wording & Timestamps:** Displays relative timestamps (`Just now`, `5 minutes ago`, `Yesterday`, etc.) and distinct icons per type via `<Icon />`.
- **Loading Skeleton & Mobile Fit:** Shows pulse skeleton while loading; uses `w-[min(22rem,calc(100vw-1.5rem))]` to prevent mobile overflow.
- **Unobtrusive Toast:** Shows a small clickable toast in the bottom-right only when a new notification arrives while the bell panel is closed.
- **Exact Route Click-Through:** Maps every notification type to its new URL route.

---

## 3. How I Can Check It Myself

1. **Parent Bell (Activities, Materials, Announcements, Enrollment):**
   - **Role:** Teacher -> post a new activity or material in a class.
   - **Role:** Parent (enrolled in that class) -> click the **Bell** icon in the top bar.
   - **Expected:** Unread badge increments live; panel shows **Today** with the activity/material title, teacher/class name, relative timestamp, and clicking it marks it read and navigates to `/parent/activities` or `/parent/resources`.
2. **Teacher Bell (Submissions, Pending Parent, Curriculum Guide):**
   - **Role:** Parent -> submit an activity.
   - **Role:** Teacher -> check the **Bell** icon.
   - **Expected:** Unobtrusive toast appears if closed; clicking the item marks it read and opens `/teacher/submissions`.
3. **Admin Bell (Teacher Application, Generated Reports):**
   - **Role:** Admin -> generate a report in **Reports** (`/admin/reports`).
   - **Expected:** Bell receives `Report Generated` notification and clicking it navigates to `/admin/reports`.
4. **Read State Persistence & Mark All as Read:**
   - **Role:** Any -> click **Mark all as read**, then refresh the page.
   - **Expected:** Badge resets to `0` and stays `0` after refresh.
