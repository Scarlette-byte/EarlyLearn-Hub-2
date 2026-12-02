# UI Redundancy Audit

## Terminology Standard
- Use **Child Development Center (CDC)** consistently across Parent, Teacher, and Admin screens.

## Findings & Planned Fixes

| File | Redundancy | Planned Fix |
| --- | --- | --- |
| [DashboardLayout.jsx](file:///C:/earlyLearningHub/EarlyLearn-Hub-2/src/components/DashboardLayout.jsx) | User avatar/name block appears in both the sidebar bottom and the top-right header. | Remove the duplicate user card from the sidebar bottom; keep **Sign Out** pinned at the bottom of the sidebar and the single avatar/identity block in the top-right header. |
| [StudentDashboard.jsx](file:///C:/earlyLearningHub/EarlyLearn-Hub-2/src/pages/StudentDashboard.jsx) | Greeting `"Hi, <parentFirstName>!"` appears in both `DashboardLayout` header and a second welcome block inside Home; `"Learning with <childFirstName>"` appears in header subtitle and a separate chip; `Email Notifications` button sits inside the duplicate welcome block; `"Recent Updates"` filler sits under `"Teacher Announcements"`. | Remove the duplicate welcome block from Home; set `DashboardLayout` `subtitle="Choose what you'd like to do today"`; move `Email Notifications` into `DashboardLayout` `headerActions` next to `NotificationBell`; remove `"Recent Updates"` filler text; move `Your Child` and `Teacher Announcements` directly to the top. |
| [TeacherDashboard.jsx](file:///C:/earlyLearningHub/EarlyLearn-Hub-2/src/pages/TeacherDashboard.jsx) | `"Welcome, Teacher ..."` heading inside Overview repeats the `DashboardLayout` header greeting. | Remove the redundant `"Welcome, Teacher ..."` heading from Overview; keep the concise instruction line. |
