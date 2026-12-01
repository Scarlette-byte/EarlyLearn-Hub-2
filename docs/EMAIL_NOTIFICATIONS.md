# Email Notifications & In-App Notification Audit

## 1. Notification Audit (Before → After)

`public.notifications` and `src/components/NotificationBell.jsx` (with Supabase Realtime) already existed, but several teacher/admin events lacked in-app triggers and **no** class/account notification emails were wired up.

| Event | In-App Now? (Before) | Email Now? (Before) | Who Should Receive It | Action Taken |
| --- | --- | --- | --- | --- |
| Teacher posts a topic / lecture / activity (`assignments` INSERT) | No | No | Parents/guardians of learners **actively enrolled** in that class (`enrollments.status = 'active'` and `students.approval_status = 'approved'`) | Added `trg_notify_assignment_created` (`019_email_notifications.sql`) to insert in-app notification + `enqueue_notification_email` in the same transaction. |
| Teacher uploads learning material (`materials` INSERT/UPDATE `is_published=true`) | No | No | Parents/guardians of actively enrolled learners in that class (or teacher's active classes if `class_id` is null) | Added `trg_notify_material_published` (`019_email_notifications.sql`) for both in-app + `email_outbox` enqueue (skipping internal `[...]` metadata rows). |
| Teacher or MSWDO posts an announcement (`announcements` INSERT) | No | No | Class announcement: active parents in that class. CDC/Municipal MSWDO announcement: approved teachers + active parents in scope | Added `trg_notify_announcement_posted` (`019_email_notifications.sql`) for both in-app + `email_outbox` enqueue. |
| Submission reviewed / returned / rated (`submissions` UPDATE) | Yes (`trg_notify_submission`) | No | Linked parents/guardians of that student | Updated `trg_notify_submission` to enqueue privacy-safe email (omitting child's full name, scores, ratings, and feedback text). |
| Submission received (`submissions` INSERT) | Yes (`trg_notify_submission`) | No | Class teacher | Kept in-app only (no email noise for every single student upload). |
| Enrollment approved / rejected (`students` UPDATE) | Yes (`trg_notify_student_approval`) | No | Linked parents/guardians | Updated `trg_notify_student_approval` to enqueue privacy-safe email (omitting child's full name). |
| New parent awaiting approval (`students` INSERT `pending`) | No | No | Approved teachers in that CDC | Updated `trg_notify_student_approval` (`AFTER INSERT OR UPDATE`) to notify CDC teachers in-app + via email. |
| Teacher approval / rejection / suspension / reactivation | Yes (`teacher-approval`) | No | Target teacher | Added `enqueue_notification_email` RPC call in `supabase/functions/teacher-approval/index.ts`. |
| New teacher application | Yes (`teacher-register`) | No | Active MSWDO Admins | Added `enqueue_notification_email` RPC call in `supabase/functions/teacher-register/index.ts`. |
| Curriculum guide assigned (`curriculumService.js`) | Yes | No | Assigned teacher(s) | Kept in-app (`create_notification`) so guide uploads don't spam until teachers/topics are posted. |
| ECCD report published (`eccd_reports` INSERT) | Yes (`trg_notify_eccd_published`) | No | Linked parents/guardians | Kept in-app (sensitive developmental details stay behind login). |

---

## 2. Architecture & Anti-Spam Design

- **Transactional Outbox (`public.email_outbox`):** Every DB trigger and Edge Function enqueues email rows via `public.enqueue_notification_email(...)` in the same transaction as `public.notifications`.
- **Recipient Verification & `@earlylearn.ph` Guard:**
  - Synthetic phone-based addresses (`*@earlylearn.ph`) are **never** emailed (`CHECK` constraint + SQL + Edge Function guard).
  - Parents and teachers add an optional **Notification Email** in their Profile (`NotificationEmailSettings.jsx`) and must click a 24-hour verification link (`/email-action?mode=verify&token=...`) before any email is queued. Without a verified email, they receive in-app bell notifications only.
- **15-Minute Digest Batching & Rate Limits:**
  - `enqueue_notification_email` groups events into 15-minute buckets (`digest_window_key = user_id:class_id:category:floor(epoch/900)`).
  - `send-notification-emails` sends one combined digest email per bucket when a teacher posts multiple items in a short window, and enforces per-recipient (`10/hr`) and per-class (`200/hr`) caps.
- **Retries & Dead-Letter:** Failed deliveries back off exponentially (`2^attempts * 60s`) up to `max_attempts = 5`, then move to `dead_letter`. All sends and failures are logged to `audit.logs` and visible in **Admin → Email Log** (masked email + status + error reason only; zero message bodies or child PII).
- **One-Click Unsubscribe (No Login Required):** Every email carries an HMAC-SHA256 signed link (`/email-action?mode=unsubscribe&token=...`) and `List-Unsubscribe` header.
- **Why not Supabase's built-in mailer?** Supabase's default built-in SMTP is strictly rate-limited (typically ~2–4 auth emails/hour on free projects) and intended only for Auth flows (`signup`/`recovery`). Use **Resend** (`RESEND_API_KEY`), **Brevo** (`BREVO_API_KEY`), or a custom **SMTP** server (`SMTP_HOST`, `SMTP_PORT`, `SMTP_USER`, `SMTP_PASS`).

---

## 3. Manual Setup Steps (in Order)

1. **Apply SQL migration** in Supabase SQL Editor (or `supabase db push`):
   - `supabase/migrations/019_email_notifications.sql`
2. **Deploy Edge Functions:**
   ```powershell
   supabase functions deploy notification-email-preferences send-notification-emails teacher-approval teacher-register
   ```
3. **Set Edge Function secrets** (pick **one** provider: Resend, Brevo, or SMTP):
   ```powershell
   supabase secrets set `
     EMAIL_NOTIFICATIONS_ENABLED=true `
     EMAIL_PROVIDER=resend `
     RESEND_API_KEY=re_xxxxxxxxx `
     EMAIL_FROM="EarlyLearn Hub - MSWDO Manolo Fortich <noreply@yourdomain.gov.ph>" `
     EMAIL_REPLY_TO="mswdo@manolofortich.gov.ph" `
     EMAIL_SIGNING_SECRET="<random-32+-char-secret>" `
     EMAIL_WEBHOOK_SECRET="<random-webhook-secret>" `
     APP_ORIGIN="https://your-app-url.vercel.app"
   ```
   - *(If using Brevo instead: `EMAIL_PROVIDER=brevo`, `BREVO_API_KEY=...`)*
   - *(If using SMTP instead: `EMAIL_PROVIDER=smtp`, `SMTP_HOST=...`, `SMTP_PORT=587`, `SMTP_USER=...`, `SMTP_PASS=...`)*
4. **Create Database Webhook or Cron Schedule:**
   - **Database Webhook (recommended for near-instant delivery):** In Supabase Dashboard → **Database → Webhooks → Create**, trigger on `public.email_outbox` `INSERT` → HTTP POST to `https://<project-ref>.supabase.co/functions/v1/send-notification-emails` with header `x-webhook-secret: <EMAIL_WEBHOOK_SECRET>`.
   - **And/Or Scheduled Cron** (e.g. every 5 minutes via `pg_cron` / GitHub Actions) calling `send-notification-emails` so retries & 15-minute deferred batches are processed automatically.
5. **Configure Domain DNS (SPF & DKIM):**
   - In your domain DNS (e.g. `manolofortich.gov.ph` or your sending subdomain like `mail.manolofortich.gov.ph`), add the **SPF** `TXT` record and **DKIM** `CNAME`/`TXT` records provided by Resend, Brevo, or your SMTP host, plus a **DMARC** `TXT` record (`_dmarc`: `v=DMARC1; p=none;`).
6. **Emergency Kill Switch (How to turn it all off):**
   ```powershell
   supabase secrets set EMAIL_NOTIFICATIONS_ENABLED=false
   ```
   All in-app bell notifications keep working, while email sending stops immediately.

---

## 4. How I Can Check It Myself

1. **Parent with Verified Email:** Log in as a parent, click **Email Alerts** in the header, enter a real email (not `@earlylearn.ph`), click **Save & Send Verification**, and open the verification link (from inbox or the fallback link if SMTP isn't configured yet). Verify status changes to **Verified**.
2. **Parent without Verified Email:** Log in as a second parent in the same class who has no verified email.
3. **Trigger Teacher Event:** Log in as that class's teacher and post a new topic/assignment, upload a material, or post a class announcement.
4. **Verify Delivery:**
   - Verified parent sees **both** the in-app bell notification and the email in their inbox (with class/teacher name, item title, "Open in EarlyLearn Hub" button, **no** child full name/scores/health data, and working **Unsubscribe** link).
   - Unverified parent sees **only** the in-app bell notification.
5. **Test Unsubscribe Without Login:** Open the email's unsubscribe link in a private/incognito window (logged out) and confirm it disables email alerts cleanly.
6. **Admin Email Log:** Log in as Admin, open **Email Log**, and verify queued/sent/failed counts and masked recipient addresses appear (no bodies or PII).

### What Could Not Be Checked in Sandbox
- Live SMTP/Resend/Brevo email delivery and inbox rendering, live Supabase trigger execution, and `npm run build` (blocked by Vite config timestamp `EPERM` in the Windows sandbox) could not be run here and should be verified after deploying the migration and Edge Functions.
