# Email Notifications (Brevo Platform & In-App Audit)

## 1. Notification Audit (Before → After)

`public.notifications` and `src/components/NotificationBell.jsx` (with Supabase Realtime) existed previously, while class/material/announcement/pending-student triggers and email delivery were missing.

| Event | In-App Now? (Before) | Email Now? (Before) | Who Should Receive It | Action Taken |
| --- | --- | --- | --- | --- |
| Teacher posts topic/lecture/activity (`assignments` INSERT) | No | No | Parents/guardians of learners **actively enrolled** in that class (`enrollments.status = 'active'` and `students.approval_status = 'approved'`) | Added `trg_notify_assignment_created` (`019_email_notifications.sql`) -> in-app + `email_outbox` (`priority = 50`). |
| Teacher uploads learning material (`materials` INSERT/UPDATE `is_published=true`) | No | No | Parents/guardians of actively enrolled learners in that class (or teacher's active classes if `class_id` is null) | Added `trg_notify_material_published` (`019_email_notifications.sql`) -> in-app + `email_outbox` (`priority = 50`). |
| Teacher or MSWDO posts announcement (`announcements` INSERT) | No | No | Class: active parents in class. CDC/Municipal: approved teachers + active parents in scope | Added `trg_notify_announcement_posted` (`019_email_notifications.sql`) -> in-app + `email_outbox` (`priority = 10`, highest priority). |
| Submission reviewed / returned / rated (`submissions` UPDATE) | Yes | No | Linked parents/guardians of that student | Updated `trg_notify_submission` -> privacy-safe `email_outbox` (`priority = 20`; omits child full name, score, ratings, feedback). |
| Submission received (`submissions` INSERT) | Yes | No | Class teacher | Kept in-app only. |
| Enrollment approved / rejected (`students` UPDATE) | Yes | No | Linked parents/guardians | Updated `trg_notify_student_approval` -> privacy-safe `email_outbox` (`priority = 20`). |
| New parent awaiting approval (`students` INSERT `pending`) | No | No | Approved teachers in that CDC | Updated `trg_notify_student_approval` (`AFTER INSERT OR UPDATE`) -> in-app + `email_outbox` (`priority = 20`). |
| Teacher approval / rejection / suspension / reactivation | Yes | No | Target teacher | Added `enqueue_notification_email` RPC in `teacher-approval` (`priority = 20`). |
| New teacher application | Yes | No | Active MSWDO Admins | Added `enqueue_notification_email` RPC in `teacher-register` (`priority = 20`). |
| Curriculum guide assigned / ECCD report published | Yes | No | Assigned teacher / Parent | Kept in-app (sensitive ECCD data stays behind login). |

---

## 2. Brevo Templates & Provider Architecture

- **Provider Module (`supabase/functions/_shared/emailProvider.ts`):** Defaults to **Brevo** (`EMAIL_PROVIDER=brevo`) via `https://api.brevo.com/v3/smtp/email` using `templateId` + `params` (falling back to inline responsive HTML/text if a template ID is unset).
- **Templates to paste into Brevo** (located in `docs/email-templates/`):
  1. `docs/email-templates/class-update.html` & `.txt` → map ID to `BREVO_TEMPLATE_CLASS_UPDATE`
  2. `docs/email-templates/announcement.html` & `.txt` → map ID to `BREVO_TEMPLATE_ANNOUNCEMENT`
  3. `docs/email-templates/submission-or-approval.html` & `.txt` → map ID to `BREVO_TEMPLATE_SUBMISSION_APPROVAL`
  4. `docs/email-templates/verify-email.html` & `.txt` → map ID to `BREVO_TEMPLATE_VERIFY_EMAIL`
- **Contacts Sync (`BREVO_LIST_ID`):**
  - Only users with a **verified** non-`@earlylearn.ph` email and active notifications are synced to Brevo (`FIRSTNAME`, `ROLE`, `CLASS_OR_CDC` only — never children's names or health data).
  - Unsubscribing, disabling email, changing email, or archiving/deleting an account (`delete-teacher`) removes or blacklists the contact in Brevo.
- **Bounces & Unsubscribes (`supabase/functions/brevo-webhook/index.ts`):**
  - Verified with `BREVO_WEBHOOK_SECRET`. Handles `unsubscribed`, `hard_bounce`, `blocked`, and `spam`, updates `user_notification_settings.delivery_status` (shown in Profile), skips queued items, and stops sending.

---

## 3. Daily Cap (300/Day Free Plan) & Volume Estimate

- **Daily Cap & Priority (`EMAIL_DAILY_CAP=250` default):** Leaves a 50-email buffer under Brevo's 300/day free limit. `send-notification-emails` prioritizes **announcements (`10`)** and **submissions/approvals (`20`)** before **routine topic/material posts (`50`)**, batches multiple items per class/category within 15 minutes into one digest, and defers excess emails to the next UTC day (`Admin → Email Log` shows `Today vs Cap` and a `Daily cap reached` notice).
- **Volume Estimate:**
  $$\text{Daily Emails} \approx N_{\text{classes}} \times P_{\text{verified parents/class}} \times D_{\text{digests/day}}$$
  - With **10 active classes × 15 verified parents × 1–2 digests/day = 150–300 emails/day** (fits within Brevo Free `300/day` alongside `EMAIL_DAILY_CAP=250`).
  - **When Free Stops Being Enough:** Across all **62 CDCs** (3,041 learners), once verified parent adoption exceeds **~250 active verified parents** (or during municipal-wide MSWDO announcements to all CDCs at once), daily volume exceeds `300/day` and you should upgrade to **Brevo Starter**.
- **Supabase Built-In Mailer:** Supabase's default mailer is strictly rate-limited (~2–4 auth emails/hour) and cannot deliver class notifications.

---

## 4. Data Privacy Act (RA 10173) & DPA Note

- **Third-Party Processor:** Verified notification emails are delivered through **Brevo** (Personal Information Processor). Only the user's verified notification email address, first name, role, and class/CDC name are shared with Brevo — never child names, evaluation scores, feedback text, file contents, or health data.
- **Compliance Action:** MSWDO Manolo Fortich should execute Brevo's standard Data Processing Agreement (DPA) in Brevo Account Settings, keep `user_notification_settings` private under RLS (own row + admin read only), and retain the one-click unsubscribe link in every email.

---

## 5. Unused Provider Code (Kept for Your Decision)

To avoid breaking fallback options prematurely, the existing **Resend** and **SMTP (`nodemailer`)** branches in `supabase/functions/_shared/emailProvider.ts` (and optional Resend fallback in `supabase/functions/admin-invite/index.ts`) were kept switchable behind `EMAIL_PROVIDER`. If you want only Brevo, those branches can be deleted cleanly after Brevo is verified in production.

---

## 6. Manual Setup Steps (in Order)

1. **Create & Verify Brevo Account:** Sign up at Brevo, complete account activation/SMS verification, and enable Transactional Emails.
2. **Authenticate Sending Domain (SPF / DKIM / DMARC):**
   - In Brevo → **Senders, Domains & Dedicated IPs → Domains**, add your domain (or subdomain e.g. `mail.manolofortich.gov.ph`).
   - Copy the **SPF**, **DKIM** (2 `TXT`/`CNAME` records), and **DMARC** (`_dmarc` `TXT`) records Brevo gives you.
   - *If the domain is managed by the municipal IT office:* send those exact DNS records to the Manolo Fortich IT administrator to add to the municipal DNS zone, then click **Authenticate** in Brevo.
3. **Create Brevo API Key, Contact List & Templates:**
   - Generate a **Brevo API v3 key** (`BREVO_API_KEY`).
   - Create one Contact List (e.g. `EarlyLearn Hub Verified Users`) and note its numeric **`BREVO_LIST_ID`**.
   - Create custom contact attributes `FIRSTNAME`, `ROLE`, `CLASS_OR_CDC` in Brevo Contacts → Settings.
   - Create 4 transactional templates by pasting the HTML & plain-text files from `docs/email-templates/` and note their numeric Template IDs.
4. **Apply SQL Migrations** in Supabase SQL Editor:
   - `supabase/migrations/019_email_notifications.sql`
   - `supabase/migrations/020_rls_recursion_fix.sql`
   - `supabase/migrations/021_brevo_email_integration.sql`
5. **Deploy Edge Functions:**
   ```powershell
   supabase functions deploy notification-email-preferences send-notification-emails brevo-webhook delete-teacher teacher-approval teacher-register
   ```
6. **Set Edge Function Secrets:**
   ```powershell
   supabase secrets set `
     EMAIL_NOTIFICATIONS_ENABLED=true `
     EMAIL_PROVIDER=brevo `
     BREVO_API_KEY="xkeysib-REPLACE_ME" `
     BREVO_SENDER_EMAIL="noreply@YOUR_VERIFIED_DOMAIN" `
     BREVO_SENDER_NAME="EarlyLearn Hub - MSWDO Manolo Fortich" `
     BREVO_LIST_ID="1" `
     BREVO_TEMPLATE_CLASS_UPDATE="1" `
     BREVO_TEMPLATE_ANNOUNCEMENT="2" `
     BREVO_TEMPLATE_SUBMISSION_APPROVAL="3" `
     BREVO_TEMPLATE_VERIFY_EMAIL="4" `
     BREVO_WEBHOOK_SECRET="REPLACE_WITH_RANDOM_SECRET" `
     EMAIL_DAILY_CAP="250" `
     EMAIL_REPLY_TO="mswdo@manolofortich.gov.ph" `
     EMAIL_SIGNING_SECRET="REPLACE_WITH_32_CHAR_RANDOM_SECRET" `
     EMAIL_WEBHOOK_SECRET="REPLACE_WITH_DB_WEBHOOK_SECRET" `
     APP_ORIGIN="https://your-app-url.vercel.app"
   ```
7. **Create Supabase Database Webhook & Retry/Digest Schedule:**
   - Database Webhook on `public.email_outbox` `INSERT` → POST `https://<project-ref>.supabase.co/functions/v1/send-notification-emails` with header `x-webhook-secret: <EMAIL_WEBHOOK_SECRET>`.
   - Scheduled cron (every 5 minutes) calling `send-notification-emails` for retries and next-day cap resumption.
8. **Configure Brevo Webhook:**
   - In Brevo → **Transactional → Settings → Webhooks**, add `https://<project-ref>.supabase.co/functions/v1/brevo-webhook?secret=<BREVO_WEBHOOK_SECRET>` subscribed to **Unsubscribed**, **Hard bounce**, **Blocked**, and **Spam**.
9. **Emergency Kill Switch (Turn Everything Off):**
   ```powershell
   supabase secrets set EMAIL_NOTIFICATIONS_ENABLED=false
   ```

---

## 7. How I Can Check It Myself

1. **Parent with Verified Email:** Log in as Parent A, click **Email Alerts**, save a real email, click the verification link, and verify Brevo Contacts now lists Parent A (`FIRSTNAME`, `ROLE`, `CLASS_OR_CDC`).
2. **Parent without Verified Email:** Log in as Parent B in the same class with no verified email.
3. **Post Topic as Teacher:** Log in as the class teacher and post a topic/activity or announcement.
   - **Parent A:** receives both the in-app bell notification and the Brevo email (check Inbox and Spam folder; confirm generic content with no child name/scores).
   - **Parent B:** receives only the in-app bell notification.
4. **Test Unsubscribe:** Click **Unsubscribe** in Parent A's email (without logging in), confirm the Profile now shows `Email delivery paused (unsubscribed)` / preferences off, and confirm the contact is blacklisted/removed in Brevo.
5. **Check Admin Email Log:** Log in as Admin → **Email Log** and verify `Today vs Cap` counter, `Sent` / `Unsubscribed` / `Bounced` counts, and masked recipient addresses.

### What Could Not Be Checked in Sandbox
- Live Brevo API calls, template rendering in real email clients, webhook delivery, and `npm run build` (blocked by Vite config `EPERM` in Windows sandbox).

---

## 8. Migration 043 & Resend Free-Tier Quick Setup

- **Why Migration 043 Was Added ([043_restore_email_enqueue_in_triggers.sql](file:///C:/earlyLearningHub/EarlyLearn-Hub-2/supabase/migrations/043_restore_email_enqueue_in_triggers.sql)):**
  - Migration 026 replaced several notification triggers (`trg_notify_assignment_created`, `trg_notify_material_created`, `trg_notify_announcement_created`) without calling `enqueue_notification_email`.
  - Migration 043 restores best-effort `enqueue_notification_email` calls across assignments, materials, announcements, child link confirmation/rejection (`trg_notify_student_link_decision`), and teacher applications (`trg_notify_teacher_application`), and wraps `enqueue_notification_email` in `EXCEPTION WHEN OTHERS` so email queue errors never block in-app notifications or primary actions.

- **Using Resend (Free Tier — 3,000 emails/month, 100/day):**
  1. Create a free account at `resend.com`, add & verify your sending domain (or use Resend's onboarding sender for testing to your own verified address), and generate an API key (`re_...`).
  2. Set Supabase Edge Function secrets:
     ```powershell
     supabase secrets set `
       EMAIL_NOTIFICATIONS_ENABLED=true `
       EMAIL_PROVIDER=resend `
       RESEND_API_KEY="re_REPLACE_ME" `
       EMAIL_FROM="EarlyLearn Hub <noreply@YOUR_VERIFIED_DOMAIN>" `
       EMAIL_SIGNING_SECRET="REPLACE_WITH_32_CHAR_RANDOM_SECRET" `
       EMAIL_WEBHOOK_SECRET="REPLACE_WITH_DB_WEBHOOK_SECRET" `
       APP_ORIGIN="https://your-app-url.vercel.app"
     ```
  3. Deploy `send-notification-emails` and `notification-email-preferences` (`supabase functions deploy send-notification-emails notification-email-preferences teacher-approval`), and ensure the `email_outbox` `INSERT` Database Webhook points to `send-notification-emails`.
