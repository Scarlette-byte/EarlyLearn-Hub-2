# Unified Sign-Up & Parent Onboarding

## 1. Summary of Changes
- **Unified `/signup` ([src/pages/SignUp.jsx](file:///C:/earlyLearningHub/EarlyLearn-Hub-2/src/pages/SignUp.jsx)):**
  - Single sign-up page for both Parents/Guardians and Teachers/Child Development Workers (CDWs), with `/teacher-signup` redirecting to `/signup?type=teacher` in [src/App.jsx](file:///C:/earlyLearningHub/EarlyLearn-Hub-2/src/App.jsx).
  - Removed the Teacher Registration Code field, "Find my teacher code" lookup, and child name fields from public sign-up.
  - Added a large clickable Data Privacy Notice checkbox (24px box, 44px+ tap target, privacy modal) and shared password validator + strength meter + show/hide toggle.
  - Teacher sign-up reuses `list_public_cdcs()` and `teacher-register` Edge Function (pending MSWDO approval).
- **Parent Onboarding & Pending Screen ([src/components/ParentOnboarding.jsx](file:///C:/earlyLearningHub/EarlyLearn-Hub-2/src/components/ParentOnboarding.jsx), [src/pages/StudentDashboard.jsx](file:///C:/earlyLearningHub/EarlyLearn-Hub-2/src/pages/StudentDashboard.jsx)):**
  - Parents with no approved child (`no_link` or `pending_teacher_approval`) are shown the onboarding/pending screen inside the parent dashboard.
  - Step 1 verifies the Teacher Registration Code (authenticated-only), Step 2 adds one or more children, Step 3 submits via `link_parent_children_with_code`.
  - Pending screen allows editing a pending child's name (`update_pending_child_name`) or cancelling a pending request (`cancel_pending_child_link`).
  - Child switcher appears only when `approvedChildren.length > 1`.
- **Database Migration ([supabase/migrations/031_unified_signup_and_parent_onboarding.sql](file:///C:/earlyLearningHub/EarlyLearn-Hub-2/supabase/migrations/031_unified_signup_and_parent_onboarding.sql)):**
  - Revokes `EXECUTE` on `public.verify_teacher_registration_code(text, text)` from `anon` (keeps `authenticated` only).
  - Drops `sync_parent_signup_to_normalized` and adds `link_parent_children_with_code(text, jsonb)`, `update_pending_child_name(uuid, text)`, and `cancel_pending_child_link(uuid)`.

## 2. Manual Steps in Order
1. **CAPTCHA (Supabase Auth):** In Supabase Dashboard -> Authentication -> Settings -> Bot and Abuse Protection, enable Cloudflare Turnstile or hCaptcha and configure your site key + secret key.
2. **Run Migration 031:** Apply [supabase/migrations/031_unified_signup_and_parent_onboarding.sql](file:///C:/earlyLearningHub/EarlyLearn-Hub-2/supabase/migrations/031_unified_signup_and_parent_onboarding.sql) in the Supabase SQL Editor.
3. **Reload Schema:** Run `NOTIFY pgrst, 'reload schema';`.
4. **Build & Deploy:** Run `npm run build` locally and deploy the frontend.

## 3. How I Can Check It Myself
1. **Teacher Sign-Up:** Open `/signup`, choose **I'm a teacher / CDW**, submit -> lands on pending screen; approve in Admin -> teacher can sign in.
2. **Parent Sign-Up & Onboarding:** Open `/signup`, choose **I'm a parent or guardian** (no code/child fields shown), submit -> lands on `/parent/onboarding`.
3. **Code Verification & Multi-Child:** Enter an invalid code (shows error), enter a valid teacher code (shows teacher first name, CDC, barangay), add two children, submit -> shows pending approval.
4. **Teacher Approval:** Teacher approves in **My Learners** -> parent dashboard unlocks and child switcher appears for the two approved children.
