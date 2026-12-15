import React, { useEffect, useState } from 'react';
import { Link, useNavigate, useSearchParams } from 'react-router-dom';
import { supabase } from '../lib/supabaseClient.js';
import { getEffectiveRole, getRoleDashboardPath } from '../lib/roles.js';
import { LoaderOverlay } from '../components/ui/Loader.jsx';
import { safeLogEvent } from '../lib/auditService.js';

function friendlyProviderError(rawError, rawDesc) {
  const code = String(rawError || '').toLowerCase();
  const desc = String(rawDesc || '').toLowerCase();
  if (code === 'access_denied' || desc.includes('cancel') || desc.includes('denied')) {
    return 'Google sign-in was cancelled. You can try again anytime or sign in with your email/mobile number.';
  }
  if (desc.includes('expired') || code.includes('expired')) {
    return 'Your sign-in session expired. Please try signing in with Google again.';
  }
  return rawDesc || 'Google sign-in is unavailable right now. Please try again in a few minutes.';
}

export default function AuthCallback() {
  const navigate = useNavigate();
  const [searchParams] = useSearchParams();
  const [errorMsg, setErrorMsg] = useState('');

  useEffect(() => {
    let active = true;

    async function handleCallback() {
      const urlErr = searchParams.get('error');
      const urlErrDesc = searchParams.get('error_description');
      if (urlErr || urlErrDesc) {
        if (active) setErrorMsg(friendlyProviderError(urlErr, urlErrDesc));
        window.history.replaceState({}, '', '/auth/callback');
        return;
      }

      const code = searchParams.get('code');
      try {
        if (code) {
          const { error: exErr } = await supabase.auth.exchangeCodeForSession(code);
          if (exErr) throw exErr;
        }
        window.history.replaceState({}, '', '/auth/callback');

        const { data: { session } } = await supabase.auth.getSession();
        const { data: { user } } = await supabase.auth.getUser();

        if (!session || !user) {
          if (active) setErrorMsg('Your Google sign-in session could not be verified. Please try again.');
          return;
        }

        const effectiveRole = getEffectiveRole({
          user,
          app_metadata: user.app_metadata,
          access_token: session.access_token,
        });

        if (!effectiveRole) {
          navigate('/auth/setup', { replace: true });
          return;
        }

        safeLogEvent('google_oauth_login_success', { table_name: 'auth.users', role: effectiveRole });
        navigate(getRoleDashboardPath(effectiveRole), { replace: true });
      } catch (err) {
        window.history.replaceState({}, '', '/auth/callback');
        if (active) {
          setErrorMsg(
            err?.message || 'We could not complete Google sign-in. Please try again.'
          );
        }
      }
    }

    handleCallback();
    return () => {
      active = false;
    };
  }, [navigate, searchParams]);

  if (errorMsg) {
    return (
      <div className="min-h-screen min-h-[100dvh] bg-ui-panel flex items-center justify-center p-4">
        <div className="max-w-md w-full bg-ui-surface rounded-3xl p-6 text-center shadow-2xl space-y-4">
          <h1 className="font-baloo text-2xl font-bold text-ui-ink">Google Sign-In</h1>
          <p className="text-sm text-ui-muted">{errorMsg}</p>
          <Link
            to="/login"
            className="inline-block w-full py-2.5 rounded-xl bg-[#123B29] text-white font-bold text-sm hover:bg-[#0D2B1E]"
          >
            Back to Sign In
          </Link>
        </div>
      </div>
    );
  }

  return <LoaderOverlay open label="Completing Google sign-in..." />;
}
