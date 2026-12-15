# Screenshots & Figures Checklist (`docs/sam/screenshots-checklist.md`)

Diagrams (**Figure 1**, **Figure 2**, **Figure 3**, and **Figure 16**) are embedded automatically (including the official Use-Case Diagram and 38-Table ERD from the Capstone specification plus system architecture and troubleshooting flow SVGs). For live UI screenshots (**Figures 4–15**), **ScaDexLang** should log in with a clean administrative/demo view (masking any personal information before submission) and capture each screen listed below directly in place of the screenshot slots.

| Figure | Section | Title / What to Capture | Page / URL Route | Account Role to Log In As | Notes / Redaction Check |
|---|---|---|---|---|---|
| **Figure 1** | Section 1.2 | EarlyLearn Hub Use-Case Diagram | *(Embedded Capstone Diagram)* | N/A | `docs/sam/diagrams/capstone-use-case.jpg` |
| **Figure 2** | Section 1.5 | System Design Architecture Diagram | *(Embedded Capstone Diagram)* | N/A | `docs/sam/diagrams/capstone-architecture.png` |
| **Figure 3** | Section 1.6 | Official 38-Table Entity-Relationship Diagram (ERD) | *(Embedded Capstone Diagram)* | N/A | `docs/sam/diagrams/capstone-erd.png` |
| **Figure 4** | Section 2.5 | EarlyLearn Hub Login Screen & Identity Footer | `/login` | Logged-out visitor | Inserted (`docs/sam/screenshots/figure-04-login.png`) |
| **Figure 5** | Section 2.6 | Parent Sign-Up Form with Teacher Code & Privacy Modal | `/signup` | Logged-out visitor | Show password eye toggle & enlarged privacy checkbox |
| **Figure 6** | Section 2.7 | Child Development Center Monitoring & Official Report Export | `/admin/daycare-centers` | `admin` | Capture CDC list and Download `.docx` controls |
| **Figure 7** | Section 2.8 | Notification Email & Preferences Card (`Verified` status) | `/teacher/profile` or `/parent/home` (Email Alerts modal) | `teacher` or `student` | Blur personal Gmail address before inserting |
| **Figure 8** | Section 2.9 | MSWD Admin Overview Dashboard (KPI Cards & Quick Stats) | `/admin/overview` | `admin` | Blur or use non-personal test totals if needed |
| **Figure 9** | Section 3.1 | Parent Dashboard Home & Multi-Child Switcher | `/parent/home` | `student` (approved parent) | Mask real child names if live data is shown |
| **Figure 10** | Section 3.2 | Recent Admin Invites & Invite Modal | `/admin/users/admins` | `admin` | Never capture an unredeemed live invite URL/code |
| **Figure 11** | Section 3.2 | Admin Manage Users (Teachers / Parents / Admins Segments) | `/admin/users/teachers` | `admin` | Mask any real phone numbers or personal emails |
| **Figure 12** | Section 3.2 | Teacher My Learners & Class Registration Code Card | `/teacher/learners` | `teacher` (approved) | Mask learner full names/guardian contacts if real |
| **Figure 13** | Section 3.2 | Teacher Check Submissions & Skill Rating Panel | `/teacher/submissions` | `teacher` (approved) | Show rating levels (`Not yet`–`Mastered`) & feedback |
| **Figure 14** | Section 4.1 | Admin Email Notification Outbox Log (`Sent` / `Queued` / Daily Cap) | `/admin/email-log` | `admin` | Masked emails (`u***@example.com`) are built-in |
| **Figure 15** | Section 5.2 | Supabase Dashboard Backups & Database Webhooks Configuration | Supabase Dashboard (`Database → Backups` & `Webhooks`) | Supabase Project Owner | Ensure secret header values (`Authorization` / `x-webhook-secret`) are hidden |
| **Figure 16** | Section 6.3 | General Troubleshooting Flow (Decision Tree) | *(Embedded Flow Diagram)* | N/A | `docs/sam/diagrams/troubleshooting-flow.png` |
