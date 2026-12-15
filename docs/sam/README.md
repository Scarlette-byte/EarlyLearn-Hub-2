# EarlyLearn Hub — System Administration and Maintenance Manual (`docs/sam`)

**Course:** System Administration and Maintenance  
**Group:** ScaDexLang (Scarlette Mancawan, Dexter Dimatao, Evelyn Saldivar) | **Instructor:** Jhonrey Cañete  
**Date:** December 10, 2026 | **Version:** `1.0.0`  
**Consolidated Deliverable:** [`SAM_FinalProject_EarlyLearnHub.pdf`](SAM_FinalProject_EarlyLearnHub.pdf) *(also copied to repository root)*

---

## Manual Structure

| File | Contents | Weight |
|---|---|---|
| [00-front-matter.md](00-front-matter.md) | Cover Page, Document Control, Revision History, Procedure Status Legend, Auto-Numbered TOC / LOF / LOT | — |
| [01-system-overview-and-requirements.md](01-system-overview-and-requirements.md) | System Overview, Roles & Modules, Hardware/Software Requirements, System Architecture & ERD Diagrams | 15 pts |
| [02-system-installation-and-configuration.md](02-system-installation-and-configuration.md) | Env Vars, Local & Production Setup, Migrations `001–048`, Auth/Storage/Realtime, Edge Functions, First-Admin Bootstrap, Vercel, Python Report Service, Brevo & Google OAuth, Smoke Tests | 35 pts |
| [03-system-administration-and-security.md](03-system-administration-and-security.md) | Role Responsibilities, User/Access Procedures, Role-Permission Matrix, Security & RA 10173 Controls, Incident Response, Admin Command Reference | 35 pts |
| [04-system-maintenance.md](04-system-maintenance.md) | Daily/Weekly/Monthly/Quarterly/Annual Procedures, Schedule Table, Software Updates & Rollbacks, Pre/Post-Deploy Checklist, Performance Thresholds | 30 pts |
| [05-backup-and-recovery.md](05-backup-and-recovery.md) | Critical Assets, Backup Procedures (`pg_dump`, PITR, Storage, 3-2-1, Encryption), Backup Schedule, Restore & DR Walkthrough | 30 pts |
| [06-troubleshooting-guide.md](06-troubleshooting-guide.md) | 14 Documented Repository Incidents, Step-by-Step Fixes, Decision Tree Diagram, Support Escalation Path | 30 pts |
| [07-appendices-and-references.md](07-appendices-and-references.md) | Appendices A–H (Env Vars, Migrations `001–048`, Edge Functions, CLI Cheat Sheet, Table Dictionary, Diagnostics SQL Index, Glossary, Status Summary) & References | — |

## Supporting Files & Diagrams

- [SOURCES.md](SOURCES.md) — Exact repository files mapped to every manual section
- [TO_CONFIRM.md](TO_CONFIRM.md) — Live environment verification notes and screenshots checklist for ScaDexLang
- [screenshots-checklist.md](screenshots-checklist.md) — Checklist of Figures 1–15 with target routes and roles
- Diagrams: [capstone-use-case.jpg](diagrams/capstone-use-case.jpg) | [capstone-architecture.png](diagrams/capstone-architecture.png) | [capstone-erd.png](diagrams/capstone-erd.png) | [troubleshooting-flow.png](diagrams/troubleshooting-flow.png)
