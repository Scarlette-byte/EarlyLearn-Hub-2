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
