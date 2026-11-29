# Manual Verification Checklist

Quick steps to verify **Sign-Up (S1)**, **Database (D1–D2)**, and **Data Truth (D3)** in your browser and Supabase Dashboard.

---

## 1. Parent Sign-Up & Registration Code (S1)
1. Log out and open `/signup`.
2. **Blank / Invalid code:** Leave the code blank or enter `INVALID-999` → you should see a clear inline error, and no teachers list exposed.
3. **Valid code (with spaces/lowercase):** Enter a teacher's code like `  elh-dalirig-01  ` → it should verify, show the matched Teacher, CDC, and Barangay, and create a `pending` parent account after submitting.

---

## 2. Database & Private Storage (D1, D2)
1. **Normalized Tables (D1):** In **Supabase Dashboard → Table Editor**, confirm `teachers`, `students`, `parents`, `classes`, `enrollments`, `submissions`, `submission_feedback`, `cdcs`, and `barangays` exist with RLS enabled.
2. **Private Storage (D2):** Log in as a **Parent**, upload a file on `/student-dashboard`, and confirm the file opens inside the app via a signed URL (and a direct unauthenticated URL in an incognito tab is denied).

---

## 3. Data Truth (D3)
1. Open `/admin-dashboard`, `/teacher-dashboard`, and `/student-dashboard` in an **incognito window** (empty `localStorage`).
2. Confirm dashboard counts and report totals match the actual rows in Supabase.

---

## 4. Teacher Dashboard Checks (T1–T12)
1. **Log in as Teacher 1** (`e2e-teacher1` or an accredited teacher) → opens `/teacher-dashboard`.
2. **Assigned Topics (T9):** Open **Assigned Topics** → confirm there is **no Delete button** on any topic card.
3. **Class Isolation (T3):** Open **My Learners** → confirm only learners in Teacher 1's CDC appear (log in as Teacher 2 in another CDC to confirm they don't see Teacher 1's learners).
4. **Submission Review (T1, T6):** Open **Submissions** → check history/timestamps; confirm deleting a submission is blocked by RLS.
5. **Notifications & Reports (T5, T10–T12):** Click the top-right **Bell** for unread notifications, and open **Child Development → Class Report** to test the report download.

---

## 5. Parent / Student Dashboard Checks (P1–P11)
1. **Log in as Parent 1** (`e2e-parent1`) → opens `/student-dashboard`.
2. **Home & Nav (P4, P10):** Confirm sidebar shows **Announcements** (not "Messages") and Home has **no** `"+ Upload My Activity"` shortcut button.
3. **Resources Audio (P6):** Open **Resources** → confirm Bisaya words appear as text, **English** audio plays, and **no Bisaya audio (`BSY`) buttons** exist.
4. **Isolation (P11):** Try visiting `/admin-dashboard` or `/teacher-dashboard` → confirm immediate redirect back to `/student-dashboard`.

---

## 6. Admin & Superadmin Checks (A1–A13)
1. **Log in as Superadmin / Admin** → opens `/admin-dashboard` (confirm single `"MSWD Admin Dashboard"` title for Admin).
2. **Teachers & Users (A1):** As Superadmin, open **Manage Users** → test `"Create MSWD Administrator"`; as Teacher, confirm `/admin-dashboard` is denied.
3. **Daycare Centers (A8):** Open **Daycare Centers** → confirm `"View Center Details"` and `"CLOSE"` wording.
4. **Reports (A9, A10):** Open **Reports** → filter by Barangay, click **Generate Report (PDF)**, and verify the downloaded PDF opens with the official seals, LGU header, filtered rows, and signature block.
