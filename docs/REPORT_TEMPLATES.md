# EarlyLearn Hub — Report Templates & Export Audit

**Updated:** 2026-12-15  
**Templates Folder:** `templates/reports/` (and `public/templates/reports/` fallback for client downloads when `VITE_REPORT_SERVICE_URL` is unset)  
**Registry:** `src/lib/reportRegistry.js`  
**Docx/PDF Service:** `services/reports/main.py` + `services/reports/generator.py`

---

## 1. Template Inventory, Generator Endpoints & Normalized DB Sources

| Template File | Service Endpoint & Builder | Normalized DB Sources (`049`–`054`) | Output Columns / Paragraph Fields |
|---|---|---|---|
| `templates/reports/CHILD-DEVELOPMENT-CENTER-MONITORING-REPORT.docx` | `/reports/cdc-monitoring` → `generate_cdc_monitoring_docx()` | `child_development_centers`, `barangays` (via `barangay_id`), `teachers` + `profiles` (live CDW/teacher lookup with snapshot fallback on `cdc_monitoring_reports`), `enrollments` (`status = 'active'`) | `t0` cells (`cdc_name`, `barangay`, `teacher_name`, `monitoring_date` / `enrolled_summary`), paragraphs (`observations`, `areas_for_improvement`, `recommendations`) |
| `templates/reports/UPON-ENTRY-Nutritional-Status.docx` | `/reports/nutritional-status` → `generate_nutritional_status_docx()` | `students`, `enrollments`, `classes`, `child_development_centers`, `barangays` | 18-column row table (`cols 0..17`): index, `full_name`, `sex`, `birthdate`, `household_id`, `disability_flag`, `ip_flag`, `solo_parent_flag`, `dewormed_date`, `vit_a_date`, `measurement_date`, `weight_kg`, `height_cm`, `age_months`, `age_years`, `weight_for_age`, `height_for_age`, `weight_for_height` |
| `templates/reports/COMMUNITY-MAPPING-2.0.docx` | `/reports/community-mapping` → `generate_community_mapping_docx()` | `students`, `student_parents`, `parents`, `profiles`, `child_development_centers`, `barangays` | Paragraph colon-label injection (single-field Form 1 and multi-field Forms 2–4): `Child’s Name:`/`Child's Name:`, `Age:`, `Birth date:`, `Sex:`, `Address:`, `Contact Number:`, `Parent/Guardian:`, `Guardian:`, `Occupation:`, `Relationship to the Child:` |

---

## 2. Generation Method & Security Controls
- **Method:** `python-docx` (`docx.Document` + XML row deep-copy and run-preserving cell/paragraph replacement in `services/reports/generator.py`; unused `docxtpl` removed from `services/reports/requirements.txt`), with optional LibreOffice headless conversion (`convert_docx_to_pdf_if_available`).
- **Security & Privacy:** `services/reports/security.py` verifies Supabase JWTs, checks role/CDC scope (`admin`, or `teacher` scoped to their CDC/class), reads `get_report_signatories()` and `get_report_overview_counts()` under the caller's own JWT, forbids public caching, and logs exports via `public.log_event(p_event_type, p_metadata, p_context)` (`"report_export_docx"` + `"mode": "overview" | "detailed"`).
- **Overview (Counts Only) & Signatories:** Choosing `Overview (counts only)` executes `get_report_overview_counts()` in PostgreSQL so no per-child rows or PII reach the report service or browser export. `"Noted by"` reads dynamically from `public.app_settings` (`report_noted_by_name`).

---

## 3. Existing Export / Print Support
- **CSV Export (`src/lib/reportRegistry.js`):** Role-scoped (`allowedRoles`), UTF-8 BOM-safe, escapes commas/quotes, logs exports via `log_event`.
- **ECCD Report Sheet (`src/components/teacher/TeacherReportSheet.jsx`):** Print stylesheet (`@media print` + `.no-print`), backed by `v_eccd_assessments_compat` / normalized `eccd_assessments` + `eccd_domain_scores`.
