# Section 1: System Overview and Requirements

## 1.1 System Description & Institutional Context

**EarlyLearn Hub** (`earlylearn-hub@1.0.0`) is the web-based Early Childhood Care and Development (ECCD) learning, learner enrollment, progress tracking, and monitoring portal built for the **Municipal Social Welfare and Development Office (MSWDO) of Manolo Fortich, Bukidnon**. It connects three primary operational communities across the municipality's **22 barangays** and **Child Development Centers (CDCs)**:

1. **MSWDO Administrators** overseeing municipal-wide enrollment, teacher accreditation, center monitoring, curriculum distribution, and government template reporting.
2. **Day Care Teachers / Child Development Workers (CDWs)** managing classroom rosters, parent registration codes, weekly curriculum topic assignments, learner activity submissions, skill ratings, announcements, and ECCD evaluations.
3. **Parents and Guardians** linking one or more Pre-K learners (`3–4.11 y/o`), viewing weekly assigned lessons, uploading private home activity photos/videos/documents, tracking developmental progress and badges, and receiving real-time and opt-in email alerts.

The application operates on a modern **Jamstack / Serverless + Containerized Companion** architecture: a React Single-Page Application (SPA) deployed on **Vercel**, backed by **Supabase** (PostgreSQL 17 with Row-Level Security, GoTrue Auth, PostgREST, Realtime WebSockets, Private Storage, and Deno v2 Edge Functions), **Brevo / Resend** for opt-in transactional email notifications, **Google Cloud OAuth** for social sign-in, and an optional **Python FastAPI Report Service** container for filling official MSWDO `.docx` / `.pdf` government templates.

---

## 1.2 User Roles & Core Modules

Roles in EarlyLearn Hub are derived strictly from the server-controlled JWT claim **`app_metadata.role`** (`src/lib/roles.js`), never from client-editable `user_metadata` or `localStorage`. Notice that database migration `014_single_admin_role_and_safeguards.sql` consolidated `superadmin` into a **single `admin`** role (`role IN ('admin', 'teacher', 'student')`), while this manual also defines the **Technical System Administrator (IT Personnel)** operational role for infrastructure management.

| Role | DB / JWT Identifier | Canonical Route Prefix | Core System Modules & Capabilities |
|---|---|---|---|
| **MSWDO Administrator** | `app_metadata.role = 'admin'` | `/admin/*` | • **Overview (`/admin/overview`)**: Live KPIs (`Registered Children Pre-K 3–4.11 y/o`, `Daycare Centers`, `Approved Teachers / CDWs`), pending teacher queue, municipal curriculum progress overview.<br/>• **Enrollee Population (`/admin/enrollees/*`)**: Live database counts by ECCD age bracket (`ITED 0–2 y/o`, `Pre-K 1 3–3.11`, `Pre-K 2 4–4.11`, `5+ Transition`), barangay/CDC filters, learner & guardian editor, CSV export.<br/>• **Daycare Centers (`/admin/daycare-centers`)**: CDC CRUD, soft-delete/restore, inspection drawer (`?cdc=<id>`), `.docx`/`.pdf` monitoring export.<br/>• **Curriculum Guides (`/admin/curriculum/*`)**: Guide upload (private Storage), topic & ECCD skill builder (`topic_skills`), assignment to teachers/CDCs/classes, safe archive/delete.<br/>• **Manage Users (`/admin/users/*`)**: Teachers (approve/reject/suspend/reactivate/CDC assign/delete), Parents (view linked children/teachers, scoped password reset, archive/delete), Admins (invite-only lifecycle, deactivate/reactivate, invite delete).<br/>• **Activity Monitoring (`/admin/activity-monitoring`)**, **Reports (`/admin/reports`)**, **Email Log (`/admin/email-log`)**, **Categories (`/admin/categories`)**. |
| **Day Care Teacher / CDW** | `app_metadata.role = 'teacher'` (`teacher_status = 'approved'`) | `/teacher/*` | • **Overview & Assigned Topics (`/teacher/overview`, `/teacher/assigned-topics`)**: Read-only access to MSWD-assigned curriculum guides, topics, and skills; assigns weekly tasks to owned classes (`assign_topic_to_class`).<br/>• **My Learners (`/teacher/learners`)**: Separate **Pending Link Requests** (`Confirm Link` / `Decline` with reason) vs. **Active Learners** roster; class registration code (`ELH-<CDC>-<SUFFIX>`) regenerate/enable/disable; direct parent account creation (`create-parent`); Withdraw/Transfer preserving history.<br/>• **Child Development (`/teacher/child-development`)**, **Learning Materials (`/teacher/materials`)**, **Announcements (`/teacher/announcements`)**, **Check Submissions (`/teacher/submissions`)** (signed media preview, skill rating `0–3`, feedback, `Ask to Redo`), **Class Progress (`/teacher/progress`)**, **Reports (`/teacher/reports`)**, **Profile & Email Preferences (`/teacher/profile`)**. |
| **Parent / Guardian** | `app_metadata.role = 'student'` | `/parent/*` | • **Onboarding & Home (`/parent/home`)**: Enter teacher registration code (`link_parent_children_with_code`), cancel pending request, multi-child switcher (`?child=<id>`) showing all linked children and status badges, teacher announcements, home activity summary, progress card.<br/>• **My Child (`/parent/my-child`)**: Linked children selector, birthdate editor (`parent_update_child_birthdate`), 4-domain ECCD assessment summary.<br/>• **My Activities (`/parent/activities`)**, **Progress (`/parent/progress`)** (topic percentages, skill levels, server-awarded badges), **Resources (`/parent/resources`)**, **Messages (`/parent/messages`)**, **Settings & Email Alerts (`/parent/settings`)**. |
| **Technical System Admin (IT)** | Infrastructure Custodian | Supabase / Vercel / DNS / Container Host | Manages cloud billing/plans, PostgreSQL migrations (`001–048`), Edge Function deployments and secrets, Database Webhooks, DNS (`SPF/DKIM/DMARC`, custom domain), Docker report container, and backups/DR. |

> **Table 1.1:** System Roles, JWT Claims, Route Scopes, and Functional Modules (`src/lib/roles.js`, `src/lib/routes.js`, `docs/ADMIN_USERS_AND_ACCESS.md`).

![Figure 1: EarlyLearn Hub Use-Case Diagram (Capstone Chapter 3 — MSWDO, Teacher & Parent Actors)](diagrams/capstone-use-case.jpg)

---

## 1.3 Hardware Requirements

Because EarlyLearn Hub's frontend (Vercel) and core backend (Supabase) are **cloud-hosted SaaS platforms**, the municipality does **not** need dedicated physical servers for the web portal itself. Hardware requirements apply strictly to **client end-user devices**, **developer/administrator workstations**, and the optional **Report Service / Local Supabase** container host.

| Environment / Tier | Minimum Specification | Recommended Specification | Basis / Repo Evidence |
|---|---|---|---|
| **End-User Client (Parents / Teachers on Mobile or Desktop)** | Any modern smartphone or PC running **Google Chrome v115+**, **Microsoft Edge v115+**, **Mozilla Firefox v115+**, or **Chrome for Android** (`Windows 10/11`, `Android 8.0+`) with ES2020+, WebAssembly (`.wasm`), and WebSockets (`wss://`); `>= 2 GB` RAM; stable data/broadband for 25 MB uploads. *(Note: iOS/iPadOS was outside the capstone pilot test scope.)* | Smartphone/PC with `>= 4 GB` RAM, `>= 10 Mbps` upload/download, and `>= 1280×720` (desktop) or `360×640`+ (mobile; Tailwind `< 768px` breakpoint). | `Capstone Chapter 3 Table 4`, `vercel.json` CSP, `007_storage_buckets_and_rls.sql`, responsive layouts. |
| **Admin / Developer / IT Workstation** | 64-bit (`x64`) OS, 4-core CPU, `8 GB` RAM, `256 GB+` SSD (Development baseline in Capstone Chapter 3: Huawei D15 2022, Intel Core i5-1155G7 @ 2.50 GHz, Intel Iris Xe, `8 GB` RAM, `1 TB` SSD). | `8–16 GB` RAM, `15 GB+` free SSD (required if running full local Supabase Docker stack + Postgres 17 + Deno Edge Runtime). | `Capstone Chapter 3 Tables 1 & 3`, `supabase/config.toml` local container stack. |
| **Python Report Service Container Host (`services/reports`)** | `1 vCPU`, `512 MB` RAM (`.docx` generation only); `2 GB` disk (`python:3.12-slim` + LibreOffice Writer + DejaVu fonts). | `1–2 vCPU`, `1–2 GB` RAM (`libreoffice-writer` PDF conversion consumes `~300–500 MB` RAM per concurrent render). | `services/reports/Dockerfile` (`python:3.12-slim` + `libreoffice-writer` + `fonts-dejavu-core`). |

> **Table 1.2:** Hardware Specifications by Deployment Tier (`vercel.json`, `supabase/config.toml`, `services/reports/Dockerfile`).

---

## 1.4 Software & Technology Stack

Every dependency below is derived directly from `package.json`, `services/reports/requirements.txt`, `services/reports/Dockerfile`, `supabase/config.toml`, and `vite.config.js`:

| Layer | Technology & Verified Version | Purpose in EarlyLearn Hub | Config / Source File |
|---|---|---|---|
| **Frontend Framework** | React `^18.3.1`, React DOM `^18.3.1`, React Router DOM `^6.26.0` | Component UI, nested role routes (`/admin/*`, `/teacher/*`, `/parent/*`), lazy route splitting (`lazyWithRetry`). | `package.json`, `src/App.jsx`, `src/lib/routes.js` |
| **Build Tool & Styling** | Vite `^5.3.4` (`@vitejs/plugin-react ^4.3.1`), Tailwind CSS `^3.4.7`, PostCSS `^10.4.40`, Autoprefixer `^10.4.19` | SPA bundling (`appType: 'spa'`), asset hashing, design tokens (`tailwind.config.js`), WCAG AA color utilities. | `package.json`, `vite.config.js`, `tailwind.config.js` |
| **Data Fetching & Sync** | `@tanstack/react-query ^5.108.4`, `@supabase/supabase-js ^2.45.0` | Client caching (`staleTime: 15_000`, `placeholderData`), mutation invalidation, Realtime Postgres change sync (`useRealtimeSync.js`). | `package.json`, `src/lib/queryClient.js`, `src/hooks/useRealtimeSync.js` |
| **UI Icons, Animation & Client Export** | `@phosphor-icons/react ^2.1.10`, `lucide-react ^1.80.0`, `@lottiefiles/dotlottie-react ^0.22.3`, `framer-motion ^14.14.0`, `jspdf ^4.2.1`, `jspdf-autotable ^5.0.9` | Self-hosted `.wasm` Lottie loaders, accessible icons, client-side PDF table reports (`jsPDF`) & UTF-8 CSV exports. | `package.json`, `src/components/ui/Loader.jsx`, `src/lib/reportRegistry.js` |
| **Database & BaaS Platform** | Supabase CLI `^2.116.0` (devDependency), PostgreSQL `17` (`major_version = 17`), GoTrue Auth, PostgREST (`max_rows = 1000`), Supabase Realtime, Supabase Storage, Edge Runtime (`deno_version = 2`) | Relational normalized schema (`001–048`), cycle-free RLS, triggers, private buckets, `audit.logs`, and 12 Edge Function folders. | `supabase/config.toml`, `supabase/migrations/`, `supabase/functions/` |
| **Python Report Service** | Python `3.12` (`python:3.12-slim`), FastAPI `0.165.0`, Uvicorn `[standard] 0.55.0`, `python-docx 1.2.0`, `docxtpl 0.20.2`, `httpx 0.29.0`, `pyjwt 2.15.1`, LibreOffice Writer (`libreoffice-writer`) | JWT-verified service filling official MSWDO Word templates (`templates/reports/*.docx`) with live Supabase REST data and optional `.pdf` conversion. | `services/reports/requirements.txt`, `Dockerfile`, `main.py`, `security.py` |
| **Testing & Audit Tooling** | Vitest `^2.1.8`, Playwright (`playwright.config.js`), Newman `^6.2.3`, Pytest `9.2.0`, Node.js (LTS 20+ recommended) | Unit/RLS/registry tests, API smoke suite (`tests/api/`), UI E2E checks, contrast/palette verification scripts (`scripts/`). | `package.json`, `playwright.config.js`, `services/reports/requirements.txt` |
| **External Cloud Providers** | Vercel (Frontend SPA host), Brevo v3 REST API (`api.brevo.com`, primary) / Resend API (`api.resend.com`, fallback), Google Cloud OAuth 2.0 | Static/edge asset hosting + security headers, opt-in email notifications (with unsubscribe webhook), Google sign-in. | `vercel.json`, `supabase/functions/_shared/emailProvider.ts`, `docs/GOOGLE_AUTH.md` |

> **Table 1.3:** Complete Software, Library, and Platform Inventory (`package.json`, `supabase/config.toml`, `services/reports/requirements.txt`).

---

## 1.5 System Architecture Overview

Figure 2 presents the System Design Architecture from the EarlyLearn Hub Capstone specification (`Capstone Chapter 3, Figure 2`), showing how Parents/Guardians, Teachers, and MSWDO Administrators interact across devices with the web portal and centralized database. In production, the web client is delivered as a React SPA on **Vercel**, backed by **Supabase** (PostgreSQL 17 with RLS, GoTrue Auth, PostgREST, Realtime WebSockets, Private Storage, and Deno Edge Functions), **Brevo / Resend** email alerts, **Google Cloud OAuth**, and the optional **Python FastAPI Report Service** container.

![Figure 2: EarlyLearn Hub System Architecture (Capstone Chapter 3)](diagrams/capstone-architecture.png)

* **Browser → Vercel:** Serves `index.html` with `Cache-Control: no-cache, no-store, must-revalidate` and content-hashed `/assets/*` bundles with 1-year `immutable` caching (`vercel.json`). Strict Content Security Policy (`connect-src 'self' data: blob: https://*.supabase.co wss://*.supabase.co`, `frame-ancestors 'none'`, `object-src 'none'`) restricts outbound browser connections strictly to same-origin and Supabase. *(Note: When `VITE_REPORT_SERVICE_URL` points to an external container host in production, that HTTPS origin must also be permitted in `vercel.json` CSP `connect-src`; see Section 2.7.)*
* **Browser → Supabase:** Authenticated clients carry short-lived JWT access tokens (`jwt_expiry = 3600` seconds, refresh rotation enabled) whose server-controlled `app_metadata.role` gates every PostgREST query, RPC, private Storage signed URL, and Realtime channel via Row-Level Security (RLS).
* **Database Webhooks & Edge Functions:** Database triggers insert notifications into `public.notifications` (Realtime-streamed to `NotificationBell`) and queue verified, non-`@earlylearn.ph` email alerts into `public.email_outbox`, triggering `send-notification-emails` via a Supabase Database Webhook (`POST`).
* **Browser → Python Report Service:** Admin or Teacher clients pass their Supabase Bearer JWT to FastAPI endpoints (`/reports/cdc-monitoring`, `/reports/nutritional-status`, `/reports/community-mapping`), which verify the JWT (`SUPABASE_JWT_SECRET` or `/auth/v1/user`), fetch caller-scoped RLS rows via PostgREST, fill `.docx` templates, log `report_export_docx` via `log_event`, and stream the `.docx` or LibreOffice-rendered `.pdf`.

---

## 1.6 Normalized Data Model Overview

Following migrations `001–048` (and the `cdcs` → `child_development_centers` rename in `027`), EarlyLearn Hub organizes institutional, identity, learner, curriculum, submission, notification, and audit records across **38 Supabase PostgreSQL entities** and **6 aggregate/reporting views** (`security_invoker = true`). Figure 3 presents the complete entity-relationship diagram from the project capstone specification.

![Figure 3: EarlyLearn Hub Entity-Relationship Diagram (38-Table Supabase PostgreSQL Schema)](diagrams/capstone-erd.png)

Key architectural characteristics of the data model include:

* **Identity Separation (`profiles` vs. `students`):** `public.profiles` (`role IN ('admin', 'teacher', 'student')`) stores *adult user accounts* (Admins, Teachers, and Parents — where parent accounts use `role = 'student'` for historical login compatibility), whereas **`public.students`** stores *children/learners* linked to guardians via the M:N **`public.student_parents`** join table and to classes via **`public.enrollments`**.
* **Multi-Attempt Curriculum Flow (`044`):** `assignments` link MSWD `topics` (`topic_skills`) to `classes`. Parent submissions write `submissions` (`is_current = true`, incrementing `attempt_number` on redo) and `submission_files` (`student-submissions` bucket), while teacher reviews atomically populate `topic_skill_ratings`, `submission_teacher_feedback`, and server-awarded `student_badges`.
* **Immutable Audit Trail (`009`):** `audit.logs` captures row mutations across core tables and privileged RPC/Edge Function events (`log_event`) without exposing plaintext tokens, passwords, or child PII in email outbox tables.
