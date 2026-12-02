# Google Sign-In (Supabase OAuth)

## 1. Implementation Summary
- **Google Sign-In / Sign-Up Buttons ([src/components/GoogleAuthButton.jsx](file:///C:/earlyLearningHub/EarlyLearn-Hub-2/src/components/GoogleAuthButton.jsx)):**
  - Added `"Sign in with Google"` to [Login.jsx](file:///C:/earlyLearningHub/EarlyLearn-Hub-2/src/pages/Login.jsx) and `"Sign up with Google"` to [SignUp.jsx](file:///C:/earlyLearningHub/EarlyLearn-Hub-2/src/pages/SignUp.jsx), separated by an `"or"` divider, using the official multicolor Google `"G"` inline SVG and `44px` minimum tap target.
  - Calls `supabase.auth.signInWithOAuth({ provider: 'google', options: { redirectTo: window.location.origin + '/auth/callback?from=...' } })` with the Loader overlay.
- **OAuth Callback ([src/pages/AuthCallback.jsx](file:///C:/earlyLearningHub/EarlyLearn-Hub-2/src/pages/AuthCallback.jsx)):**
  - Exchanges the PKCE `?code=...` for a session, strips code/error parameters from the address bar, handles provider errors (`access_denied`, cancelled consent, expired link) with a friendly card and link back to `/login`, and routes by server-trusted role (`effectiveRole` -> dashboard, or `/auth/setup` when no role is assigned yet).
- **First-Time Google Setup ([src/pages/GoogleSetup.jsx](file:///C:/earlyLearningHub/EarlyLearn-Hub-2/src/pages/GoogleSetup.jsx)):**
  - Prompts Google users with no role yet to choose **Parent/Guardian** or **Teacher / CDW** (admin is never offered), accept the Data Privacy Notice (timestamped), and submit via `complete_google_signup` ([032_google_oauth_setup.sql](file:///C:/earlyLearningHub/EarlyLearn-Hub-2/supabase/migrations/032_google_oauth_setup.sql)), followed by `supabase.auth.refreshSession()`.
- **Guard Update ([src/components/ProtectedRoute.jsx](file:///C:/earlyLearningHub/EarlyLearn-Hub-2/src/components/ProtectedRoute.jsx)):**
  - Authenticated users with no role yet (`needs_setup`) are redirected to `/auth/setup` instead of seeing an error.
- **Decisions / Notes:**
  - Supabase automatic identity linking only links verified emails; unconfirmed email accounts are not merged.
  - Admin invites remain invite-only and cannot be accepted via Google self-registration.
  - `Connect Google` (`linkIdentity`) in Settings > Sign-in methods is left as a future enhancement if phone-based (`@earlylearn.ph`) users need to link Google.

## 2. Manual Setup Steps (In Order)
1. **Google Cloud Console:**
   - Create/select a project -> **APIs & Services > OAuth consent screen**: set App name (`EarlyLearn Hub`), logo, support email, privacy policy/terms links, scopes `openid`, `email`, `profile` only, and **Publish App** (so non-test users can sign in).
   - **Credentials > Create Credentials > OAuth client ID (Web application)**:
     - Authorized JavaScript origins: `http://localhost:5173` and your production origin (`https://<your-domain>`).
     - Authorized redirect URI: `https://<your-project-ref>.supabase.co/auth/v1/callback`.
2. **Supabase Dashboard:**
   - **Authentication > Providers > Google**: Enable Google, paste the **Client ID** and **Client Secret**.
   - **Authentication > URL Configuration**: Set **Site URL** to your production URL, and add `http://localhost:5173/auth/callback` and `https://<your-domain>/auth/callback` to **Redirect URLs**.
   - Ensure **Allow new users to sign up** is enabled.
   - If Google shows `redirect_uri_mismatch`, verify the redirect URI in Google Cloud Console matches `https://<your-project-ref>.supabase.co/auth/v1/callback` character-for-character.
3. **Database Migration:**
   - Run [supabase/migrations/032_google_oauth_setup.sql](file:///C:/earlyLearningHub/EarlyLearn-Hub-2/supabase/migrations/032_google_oauth_setup.sql) in the Supabase SQL Editor, then run `NOTIFY pgrst, 'reload schema';`.
4. **Build & Deploy:**
   - Run `npm run build` and deploy the updated frontend.

## 3. How I Can Check It Myself
1. Press **Sign up with Google** as a new Google user -> choose **Parent** -> lands in `/parent/onboarding`.
2. Repeat with another Google account -> choose **Teacher** -> shows **Waiting for MSWDO Approval**; approve in Admin -> teacher can sign in.
3. Press **Sign in with Google** with an approved account -> goes straight to the dashboard.
4. Press **Sign in with Google** with a brand-new Google account -> goes to `/auth/setup` (not an error).
5. Cancel the Google consent screen -> friendly message with **Back to Sign In**.
6. Close the browser mid-setup and sign in again -> returns to `/auth/setup`; try opening `/parent/home` before choosing a role -> redirects to `/auth/setup`.
