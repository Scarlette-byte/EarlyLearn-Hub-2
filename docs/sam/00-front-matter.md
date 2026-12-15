# EarlyLearn Hub — System Administration and Maintenance Manual

<div class="cover-page">
  <div class="cover-hero">
    <div class="cover-top-strip">
      <span>MUNICIPAL SOCIAL WELFARE AND DEVELOPMENT OFFICE</span>
      <span class="cover-dot">•</span>
      <span>MANOLO FORTICH, BUKIDNON</span>
    </div>
    <div class="cover-emblem-wrap">
      <!-- COVER_LOGO_PLACEHOLDER -->
    </div>
    <h1 class="cover-title">EarlyLearn Hub</h1>
    <div class="cover-divider">
      <span class="bar-forest"></span><span class="bar-leaf"></span><span class="bar-sun"></span>
    </div>
    <h2 class="cover-subtitle">System Administration and Maintenance Manual</h2>
    <p class="cover-tagline">Comprehensive Operational, Security, Backup &amp; Troubleshooting Reference<br/>for Future System Administrators, Municipal IT Personnel &amp; Authorized Custodians</p>
  </div>

  <div class="cover-card">
    <div class="cover-card-head">
      <span>Document &amp; Project Identification</span>
      <span class="cover-version-pill">Version 1.0.0</span>
    </div>
    <table class="cover-meta-table">
      <tbody>
        <tr><th>System Name</th><td>EarlyLearn Hub (Child Development Center Learning &amp; Monitoring Portal)</td></tr>
        <tr><th>Academic Institution</th><td>Northern Bukidnon State College &bull; Institute for Computer Studies (BSIT)</td></tr>
        <tr><th>Course Requirement</th><td>System Administration and Maintenance &mdash; Final Project</td></tr>
        <tr><th>Project Group</th><td><strong>ScaDexLang</strong></td></tr>
        <tr><th>Group Members</th><td>Scarlette S. Mancawan &bull; Dexter P. Dimatao &bull; Evelyn N. Saldivar</td></tr>
        <tr><th>Course Instructor</th><td>Jhonrey Ca&ntilde;ete</td></tr>
        <tr><th>Release Baseline</th><td><code>earlylearn-hub@1.0.0</code> &bull; SQL Migrations <code>001–048</code> &bull; December 10, 2026</td></tr>
        <tr><th>Confidentiality</th><td>Public technical documentation only. Passwords, API keys, JWTs, and personal data are represented as <code>&lt;PLACEHOLDERS&gt;</code>.</td></tr>
      </tbody>
    </table>
  </div>
</div>

---

## Document Control & Revision History

| Version | Date | Author(s) | Summary of Changes | Status |
|---|---|---|---|---|
| `0.9.0` | December 2026 | ScaDexLang | Internal source inventory (`SOURCES.md`), schema reconciliation (`001–048`), and security/audit baseline aggregation. | Draft |
| `1.0.0` | December 10, 2026 | ScaDexLang | Complete System Administration and Maintenance Manual (Sections 1–7, Appendices A–I, vector architecture/ERD/troubleshooting diagrams, and screenshot slots). | Final Submission (`v1.0.0`) |

---

## Procedure Status Legend

Every operational, security, backup, and maintenance procedure in this manual is tagged with one of three status labels based strictly on evidence observed in the repository:

| Label | Meaning | Interpretation for Administrators |
|---|---|---|
| **`[IMPLEMENTED]`** | Exists in the codebase (`src/`, `supabase/`, `services/`, `scripts/`, `vercel.json`) and its exact steps, SQL, or code paths were verified against repository files. | Ready to execute once environment prerequisites (migrations/deployments/secrets) are in place. |
| **`[DOCUMENTED, NOT TESTED]`** | Derived from repository configuration, Edge Functions, or official vendor procedures (Supabase, Vercel, Brevo, Google OAuth, `pg_dump`), but **live execution was not performed or could not be verified** in the workspace. | Validate first in a staging/test project and follow the **Verification** steps closely. |
| **`[PROPOSED]`** | Recommended operational standard, schedule threshold, disaster-recovery drill, or hardening control that is **not currently automated or implemented** in the repository. | Adopt as standard municipal IT policy or schedule for a future maintenance release. |

---

<!-- TOC_PLACEHOLDER -->

<!-- LOF_PLACEHOLDER -->

<!-- LOT_PLACEHOLDER -->
