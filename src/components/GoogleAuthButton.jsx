import React, { useState } from 'react';
import { supabase } from '../lib/supabaseClient.js';
import { feedback } from './ui/FeedbackProvider.jsx';

export default function GoogleAuthButton({ mode = 'login', disabled = false, intent = null }) {
  const [loading, setLoading] = useState(false);
  const label = mode === 'signup' ? 'Sign up with Google' : 'Sign in with Google';
  const from = mode === 'signup' ? 'signup' : 'login';

  async function handleGoogleAuth() {
    if (disabled || loading) return;
    setLoading(true);
    try {
      if (mode === 'signup' && intent?.account_type) {
        try {
          sessionStorage.setItem(
            'earlylearn_signup_intent',
            JSON.stringify({
              account_type: intent.account_type,
              privacy_accepted_at: intent.privacy_accepted_at || null,
            })
          );
        } catch {}
      }
      await feedback.withLoader(async () => {
        const redirectTo = `${window.location.origin}/auth/callback?from=${from}`;
        const { error } = await supabase.auth.signInWithOAuth({
          provider: 'google',
          options: {
            redirectTo,
          },
        });
        if (error) throw error;
      }, 'Connecting to Google...');
    } catch (err) {
      setLoading(false);
      feedback.error({
        title: 'Google Sign-In Unavailable',
        message:
          err?.message ||
          'We could not start Google Sign-In right now. Please check if pop-ups or redirects are allowed, or try again.',
      });
    }
  }

  return (
    <div className="space-y-3">
      <div className="relative flex items-center py-1">
        <div className="flex-grow border-t border-ui-border" />
        <span className="shrink mx-3 text-xs font-semibold text-ui-muted">or</span>
        <div className="flex-grow border-t border-ui-border" />
      </div>

      <button
        type="button"
        onClick={handleGoogleAuth}
        disabled={disabled || loading}
        aria-label={label}
        className="w-full min-h-[44px] px-4 py-2.5 rounded-xl bg-white border border-ui-border hover:bg-[#F8F9FA] text-[#1F1F1F] font-semibold text-sm flex items-center justify-center gap-3 shadow-2xs transition disabled:opacity-60 cursor-pointer"
      >
        <svg className="w-5 h-5 shrink-0" viewBox="0 0 24 24" aria-hidden="true">
          <path
            fill="#4285F4"
            d="M23.745 12.27c0-.7-.06-1.4-.19-2.07H12v4.51h6.6c-.29 1.52-1.14 2.82-2.4 3.68v3.05h3.88c2.27-2.09 3.665-5.17 3.665-9.17z"
          />
          <path
            fill="#34A853"
            d="M12 24c3.24 0 5.95-1.08 7.93-2.91l-3.88-3.05c-1.08.72-2.45 1.16-4.05 1.16-3.12 0-5.77-2.11-6.72-4.96H1.29v3.14C3.26 21.3 7.31 24 12 24z"
          />
          <path
            fill="#FBBC05"
            d="M5.28 14.24c-.24-.72-.38-1.49-.38-2.24s.14-1.52.38-2.24V6.62H1.29C.47 8.24 0 10.06 0 12s.47 3.76 1.29 5.38l3.99-3.14z"
          />
          <path
            fill="#EA4335"
            d="M12 4.75c1.77 0 3.35.61 4.6 1.8l3.42-3.42C17.95 1.19 15.24 0 12 0 7.31 0 3.26 2.7 1.29 6.62l3.99 3.14c.95-2.85 3.6-4.96 6.72-4.96z"
          />
        </svg>
        <span>{label}</span>
      </button>
    </div>
  );
}
