# Verification Notes & Live Screenshot Checklist (`docs/sam/TO_CONFIRM.md`)

All cover-page identification (**ScaDexLang**: Scarlette Mancawan, Dexter Dimatao, Evelyn Saldivar; Instructor: **Jhonrey Cañete**) and codebase procedures are complete in the consolidated PDF. The remaining operational items below require live cloud dashboard access or capturing the **12 system screenshots** before final submission:

---

## 1. Host Institution Contact Verification
1. **Host Institution Contact Representative:** Confirm that `mswdo@manolofortich.gov.ph` (displayed in `src/components/AppIdentityFooter.jsx` and `docs/SECURITY_AUDIT.md`) remains the designated MSWDO IT/operations contact email.

## 2. Hosting Plans, Regions & Backup Capabilities
4. **Supabase Plan Tier (Free vs. Pro / Team) & AWS Region:** Confirm the active Supabase plan and region (`ap-southeast-1` Singapore or other). **Critical for Section 5 (Backup & Recovery):** Supabase automated daily backups (7-day retention on Pro) and Point-in-Time Recovery (PITR) depend on the paid Pro tier or above; on Free tier, only manual `pg_dump` / CLI logical backups exist.
5. **Vercel Plan Tier & Build Settings:** Confirm Vercel Hobby vs. Pro plan, linked Git branch (`main` vs. feature branch), Node.js runtime version selected in Vercel **Project Settings → Build & Deployment**, and whether a custom municipal domain (e.g., `earlylearn.manolofortich.gov.ph`) has been configured or if deployment remains on `<VERCEL_DOMAIN>.vercel.app`.
6. **Python Report Service (`services/reports`) Deployment Target:** Confirm whether `services/reports` is currently deployed to a container host (Render / Railway / Fly.io), running locally on port `8001` only during demos, or not yet hosted for production (`.env.example` lists `http://localhost:8001`).
7. **Dedicated Staging Environment:** Confirm whether a separate Supabase staging project and Vercel preview branch exist alongside the local test stack (`supabase/.env` / `.env.test`).

## 3. Runtime Versions, Client Specs & Integrations
8. **Production Node.js & npm Versions:** No `.nvmrc`, `.node-version`, or `engines` field exists in `package.json`. Confirm the exact Node.js LTS version (e.g., Node 20 LTS or 22 LTS) installed on the team's build machines and configured in Vercel.
9. **Minimum Supported Browser Matrix:** No `browserslist` exists in `package.json` or `index.html`. Confirm the browser baseline tested by the group (e.g., Chrome/Edge, Safari, Android Chrome).
10. **Pending SQL Migrations Applied in Production:** Confirm which migrations from `044`–`048` have been executed in the live Supabase SQL Editor (notably `044_curriculum_to_progress_flow.sql`, `045_invite_flows_and_learners_audit_fixes.sql`, `046_client_fixes_batch.sql`, `047_fix_children_count_and_remove_unlinked_students.sql`, `048_fix_submissions_schema_rls_and_storage.sql`), plus whether `merge_and_soft_delete_duplicate_cdcs.sql` was completed across all environments.
11. **Deployed Edge Functions Currency:** Confirm that the latest modified Edge Functions (`admin-invite`, `delete-teacher`, `send-notification-emails`, `notification-email-preferences`, `brevo-webhook`, `admin-reset-password`) have all been deployed with `npx supabase functions deploy`.
12. **Brevo Domain Authentication & Custom Templates:** Confirm whether a verified municipal sending domain (SPF/DKIM/DMARC) or single verified sender address is configured in Brevo (`EMAIL_FROM`), whether `BREVO_TEMPLATE_*` IDs and `BREVO_LIST_ID` are populated or falling back to inline HTML templates, whether `EMAIL_DAILY_CAP=250` (Brevo Free `300/day`) is sufficient or upgraded to Brevo Starter, and whether the Brevo Data Processing Agreement (DPA) has been signed by MSWDO.
13. **Google OAuth Production Publishing Status:** Confirm whether the Google Cloud OAuth Consent Screen is still in **Testing** mode (limited test users) or **Published** for all Gmail accounts, and confirm that the custom domain / production callback URI is registered.
14. **Supabase Auth Email Confirmations & Captcha:** Confirm whether `Confirm email` in Supabase **Authentication → Providers → Email** is enabled or disabled in production (note `supabase/config.toml` has `enable_confirmations = false` for local dev), and confirm whether Cloudflare Turnstile or hCaptcha is enabled in production (disabled/commented in `config.toml`).
15. **Scheduled Retries / Retention Cron Jobs:** Confirm whether a 5-minute cron for `send-notification-emails` and a periodic job for `archive_old_notifications(90)` have been configured (e.g., via Supabase `pg_cron` or external scheduler).

## 4. Screenshots & Visual Evidence
14. **11 Remaining Live Application & Dashboard Screenshots:** Capture and insert `Figure 5` through `Figure 15` per `docs/sam/screenshots-checklist.md` (`Figure 4` Login Screen is now inserted, and diagrams `Figure 1`, `Figure 2`, `Figure 3`, and `Figure 16` are already embedded automatically).
