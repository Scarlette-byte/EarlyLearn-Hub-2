# Section 5: Backup and Recovery

## 5.1 Assets Requiring Backup `[IMPLEMENTED]` / `[DOCUMENTED, NOT TESTED]`

Because EarlyLearn Hub stores minor learners' personal records, parent guardian contacts, ECCD evaluations, and uploaded photos/videos, disaster preparedness covers **data, files, configuration, and account recovery**:

| Asset Category | Contents | Authoritative Source | Current Protection Status |
|---|---|---|---|
| **PostgreSQL Schema & Data** | `public.*` (`28+` normalized tables including `students`, `enrollments`, `eccd_assessments`, `submissions`, `teachers`, `child_development_centers`, `email_outbox`) + `audit.logs` + `auth.users` / `auth.identities` | Supabase PostgreSQL 17 (`<SUPABASE_PROJECT_REF>`) | Schema versioned in `supabase/migrations/001–048`; automated DB backups / PITR depend on active Supabase plan tier (Pro+ for daily/PITR; CLI `pg_dump` on Free tier). |
| **Private Storage Objects** | Learner submission files (`student-submissions`), curriculum guides & teacher materials (`teacher-materials`), teacher appointment proofs (`teacher-proofs`) | Supabase Storage S3-backed buckets | Not automatically included in `pg_dump`; requires separate Storage object sync. |
| **Application Code, Migrations & Functions** | `src/`, `supabase/migrations/`, `supabase/rollbacks/`, `supabase/functions/`, `services/reports/` | Git Repository + Git Remote | Versioned in Git (`Implemented`). |
| **Official Templates** | Official MSWDO Word templates (`CHILD-DEVELOPMENT-CENTER-MONITORING-REPORT.docx`, `COMMUNITY-MAPPING-2.0.docx`, `UPON-ENTRY-Nutritional-Status.docx`) & email templates (`docs/email-templates/`) | `templates/reports/`, `docs/email-templates/` in Git | Versioned in Git (`Implemented`). |
| **Removed Baseline Census Archive** | Historical June 22, 2026 baseline census dataset (`3,041` enrollees across `63` CDCs) | `docs/removed-baseline-data.md`, `docs/removed-baseline-data.csv` | Archived cleanly in Git (`Implemented`). |
| **Configuration, Secrets & DNS** | Variable *names* (Table 2.1), Vercel project settings, Supabase Webhook definitions, Google OAuth Client ID, DNS (`CNAME`/`SPF`/`DKIM`/`DMARC`), and account recovery codes for Vercel, Supabase, Brevo, Google Cloud | IT Password Manager (outside Git) | Operational responsibility (`Proposed`). |

> **Table 5.1:** Inventory of EarlyLearn Hub Critical Assets Requiring Backup.

---

## 5.2 Backup Procedures & Encryption Controls `[DOCUMENTED, NOT TESTED]` / `[PROPOSED]`

### A. Supabase Automated Backups & PITR `[DOCUMENTED, NOT TESTED]`
* **Plan Dependency:** Automated daily logical backups (7-day retention on Pro) and Point-in-Time Recovery (PITR) depend on the active Supabase subscription tier (**Free tier does NOT include automated backups or PITR**; use manual `pg_dump` / Supabase CLI exports if operating on Free tier).
* In **Supabase Dashboard → Database → Backups**, verify daily backup timestamps (or PITR status if enabled).

> **Figure 15: Supabase Dashboard Backups & Database Webhooks Placeholder** — Capture on **Supabase Dashboard → Database → Backups** and **Database → Webhooks**, hiding any visible webhook secret header values.

### B. Manual PostgreSQL Backup via Supabase CLI / `pg_dump` `[DOCUMENTED, NOT TESTED]`
Run before every major schema migration (`044–048`, future `049+`) or on a weekly/monthly schedule when on Free tier:
```powershell
# 1. Dump database roles, schema, and data (use Direct/Session DB URL from Supabase Dashboard -> Connect)
pg_dump "<POSTGRES_DIRECT_CONNECTION_URL>" --format=custom --no-owner --no-privileges --file="earlylearn_db_$(Get-Date -Format 'yyyyMMdd_HHmm').dump"

# Or plain SQL schema + data dump via Supabase CLI:
npx supabase db dump --linked -f "earlylearn_schema_$(Get-Date -Format 'yyyyMMdd').sql"
npx supabase db dump --linked --data-only --use-copy -f "earlylearn_data_$(Get-Date -Format 'yyyyMMdd').sql"
```
*(Notice: `pg_dump` of the Supabase database includes `public`, `audit`, and `auth` tables when run with the `postgres` super/admin connection string, whereas `--schema public` omits `auth.users`.)*

### C. Storage Bucket Export `[PROPOSED]`
Because `pg_dump` stores only `storage.objects` metadata rows (not binary files), periodically mirror `student-submissions`, `teacher-materials`, and `teacher-proofs` using the Supabase Storage S3-compatible endpoint (`supabase/config.toml` `[storage.s3_protocol] enabled = true`) or a scripted `supabase.storage.from(bucket).download()` export into an encrypted archive.

### D. 3-2-1 Rule, Encryption & RA 10173 Access Control `[PROPOSED]`
* **3-2-1 Rule:** Maintain **3** copies of database dumps and Storage archives (e.g., encrypted local IT drive + offline institutional drive + restricted cloud vault), on **2** different media types, with **1** off-site copy.
* **Mandatory Encryption & Access Control:** Backups contain children's names, birthdates, health/nutritional records, and guardian contacts covered by **RA 10173**. Encrypt all exported `.dump` / `.sql` / media archives using AES-256 (e.g., BitLocker / 7-Zip AES-256 / GPG) before storing off-device, store decryption keys in the MSWDO IT password manager, and restrict backup access strictly to designated Technical System Administrators.

### E. Recommended Backup Schedule `[PROPOSED]`

| Data / Asset | Backup Method | Frequency | Retention | Owner | Status |
|---|---|---|---|---|---|
| PostgreSQL Full DB (`auth`, `public`, `audit`) | Supabase Automated Backup (if Pro) + Pre-migration `pg_dump` | Daily (Pro) / Weekly + Pre-Migration (Free) | 7–30 days rolling + Annual archival copy | IT SysAdmin | **`[DOCUMENTED, NOT TESTED]`** |
| Private Storage Buckets (`student-submissions`, `teacher-materials`, `teacher-proofs`) | Encrypted S3/CLI object sync | Weekly / Monthly | 90 days rolling | IT SysAdmin | **`[PROPOSED]`** |
| Code, Migrations, Rollbacks, Templates | Git commits pushed to remote | Every change | Indefinite (Git history) | Dev / IT | **`[IMPLEMENTED]`** |
| Env Var Names, DNS Zone & Provider Recovery Keys | Password manager + exported DNS zone file | On every secret rotation / domain edit | Current + 1 prior version | IT SysAdmin | **`[PROPOSED]`** |

> **Table 5.2:** Recommended Backup Frequency, Retention, and Ownership Matrix.

---

## 5.3 Restore & Disaster Recovery Procedures `[DOCUMENTED, NOT TESTED]` / `[PROPOSED]`

### Procedure 5.3.1: Full Disaster Recovery to a New / Staging Supabase Project `[DOCUMENTED, NOT TESTED]`
Use when recovering from catastrophic project deletion, corruption, or standing up a fresh environment:

1. **Provision Clean Target:** Create a new Supabase project (`<NEW_PROJECT_REF>`) and record its URL, `anon` key, `service_role` key, and DB connection string.
2. **Restore Database:**
   * *Option A (Exact snapshot restore):* Restore the `.dump` archive via `pg_restore --no-owner --no-privileges --dbname="<NEW_POSTGRES_URL>" earlylearn_db_YYYYMMDD.dump`.
   * *Option B (Clean schema + data restore):* Apply `supabase/migrations/001` through `048` in strict order, then restore data-only tables (`psql ... -f earlylearn_data_YYYYMMDD.sql`).
3. **Restore Storage Buckets & Objects:** Ensure `teacher-materials`, `student-submissions`, and `teacher-proofs` buckets exist (`007`, `016`), then re-upload archived object directories preserving exact `{owner_id}/...` paths so `submission_files.file_url` (`storage://...`), `curricula.file_path`, and `teachers.proof_path` pointers remain valid.
4. **Reapply Edge Functions, Secrets & Webhooks:** Link CLI to `<NEW_PROJECT_REF>`, set all Edge Function secrets (Section 2.5), deploy all 12 Edge Functions, and recreate the `auto_send_notification_emails` (`POST` on `email_outbox` INSERT) and `brevo-webhook` URLs pointing to `<NEW_PROJECT_REF>`.
5. **Update External Auth & Service Config:** Update Google OAuth Authorized Redirect URI (`https://<NEW_PROJECT_REF>.supabase.co/auth/v1/callback`), `services/reports` env vars (`SUPABASE_URL`, `SUPABASE_ANON_KEY`, `SUPABASE_JWT_SECRET`), and Vercel env vars (`VITE_SUPABASE_URL`, `VITE_SUPABASE_ANON_KEY`), then trigger a Vercel redeploy.
6. **Post-Restore Mandatory Actions:**
   ```sql
   NOTIFY pgrst, 'reload schema';
   ```
   Run Section 2.9 smoke tests, and **rotate all API/webhook secrets** (`BREVO_API_KEY`, `EMAIL_SIGNING_SECRET`, `EMAIL_WEBHOOK_SECRET`, `BREVO_WEBHOOK_SECRET`) if the disaster involved a security breach.

### Procedure 5.3.2: Partial Table / Migration Rollback `[IMPLEMENTED]`
1. **Schema Rollback Using Repo Scripts:** For supported reversible migrations, review and execute the matching script in `supabase/rollbacks/` (e.g., `027_rollback_child_development_centers_to_cdcs.sql` or `047_rollback_fix_children_count.sql`) inside a transaction (`BEGIN; ... COMMIT;`), followed by `NOTIFY pgrst, 'reload schema';`.
2. **Single-Table Record Recovery (`[DOCUMENTED, NOT TESTED]`):** Extract the target table from an offline `.dump` archive using `pg_restore --table=students --data-only ...` into a temporary staging schema (`staging_restore`), inspect rows, and `INSERT ... ON CONFLICT (id) DO UPDATE` back into `public.<table_name>` without disturbing live sibling tables.

### Procedure 5.3.3: Disaster Recovery Walkthrough & Annual Restore Test `[PROPOSED]`
* **DR Scenario — Accidental Deletion / Migration Regression:**
  1. **T+0 to T+15 min:** Freeze writes/emails (`EMAIL_NOTIFICATIONS_ENABLED=false`), assess blast radius via `audit.logs` and diagnostic SQL (`counts.sql`, `submissions_display.sql`), and roll back Vercel if frontend-only.
  2. **T+15 to T+60 min:** Restore affected data to a **Staging** project (or execute `supabase/rollbacks/*` inside a transaction) and run Section 2.9 smoke tests against staging before promoting or re-pointing DNS/Vercel env vars.
  3. **Estimated Recovery Objectives:** Target **RPO ≤ 24 hours** (daily backup; `< 5 min` if PITR is enabled on Pro) and **RTO ≤ 2–4 hours** for full service restoration under standard municipal operations.
* **Restore Testing Procedure:** Every semester/year, restore the latest `.dump` into a disposable test Supabase project, verify `counts.sql` row counts match production totals, test one Teacher login + one Parent login + one `.docx` export, record timing, and delete the temporary test project.
