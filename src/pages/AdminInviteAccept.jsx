import { useState, useEffect } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { supabase } from '../lib/supabaseClient';
import { validatePassword, PASSWORD_MIN_LENGTH } from '../lib/passwordPolicy.js';
import PasswordStrengthMeter from '../components/PasswordStrengthMeter.jsx';
import PineappleLogo from '../components/PineappleLogo.jsx';
import Icon from '../components/Icons.jsx';
import { feedback } from '../components/ui/index.js';
import { AUTH_LOADER_MIN_MS } from '../lib/loadingTimings.js';
import AppIdentityFooter from '../components/AppIdentityFooter.jsx';

export default function AdminInviteAccept() {
  const [searchParams] = useSearchParams();
  const [code, setCode] = useState(searchParams.get('code') || '');
  const [fullName, setFullName] = useState('');
  const [email, setEmail] = useState('');
  const [contactNumber, setContactNumber] = useState('');
  const [password, setPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState('');
  const [done, setDone] = useState(false);
  const [signedInWithGoogle, setSignedInWithGoogle] = useState(false);

  useEffect(() => {
    let active = true;
    supabase.auth.getUser().then(({ data }) => {
      if (!active) return;
      const u = data?.user;
      if (!u) return;
      const isGoogle =
        String(u.app_metadata?.provider || '').toLowerCase() === 'google' ||
        (Array.isArray(u.app_metadata?.providers) &&
          u.app_metadata.providers.some((p) => String(p).toLowerCase() === 'google')) ||
        (Array.isArray(u.identities) &&
          u.identities.some((i) => String(i?.provider || '').toLowerCase() === 'google'));
      if (isGoogle) {
        setSignedInWithGoogle(true);
      }
    }).catch(() => {
      // Ignore session read error on public invite page
    });
    return () => {
      active = false;
    };
  }, []);

  async function handleSubmit(e) {
    e.preventDefault();
    setError('');

    const cleanEmail = email.trim().toLowerCase();
    if (!code.trim()) return setError('Invite code is required.');
    if (!fullName.trim()) return setError('Full name is required.');
    if (!cleanEmail || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(cleanEmail) || cleanEmail.endsWith('@earlylearn.ph')) {
      return setError('Administrators must use a real, non-synthetic email address.');
    }
    const pwCheck = validatePassword(password, { identifiers: [cleanEmail, fullName] });
    if (!pwCheck.valid) return setError(pwCheck.errors[0]);
    if (password !== confirmPassword) return setError('Passwords do not match.');

    setSubmitting(true);
    try {
      await feedback.withLoader(
        async () => {
          const { data, error: fnErr } = await supabase.functions.invoke('admin-invite', {
            body: {
              action: 'accept',
              code: code.trim(),
              email: cleanEmail,
              full_name: fullName.trim(),
              contact_number: contactNumber.trim() || null,
              password,
            },
          });

          if (fnErr) {
            let detail = fnErr.message || 'Failed to accept invite.';
            try {
              if (fnErr.context && typeof fnErr.context.json === 'function') {
                const errJson = await fnErr.context.json();
                if (errJson?.error) detail = errJson.error;
              }
            } catch {}
            throw new Error(detail);
          }
          if (data?.error) throw new Error(data.error);
        },
        { minMs: AUTH_LOADER_MIN_MS }
      );
      setDone(true);
    } catch (err) {
      const msg = err.message || 'Failed to redeem administrator invite.';
      setError(msg);
      feedback.error({ title: 'Invite Failed', message: msg });
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <div className="min-h-screen bg-ui-bg font-nunito flex items-center justify-center p-4 sm:p-6">
      <div className="max-w-md w-full bg-white rounded-3xl border border-ui-border shadow-md p-6 sm:p-8 space-y-5">
        <div className="flex items-center gap-3">
          <PineappleLogo size={40} />
          <div>
            <h1 className="font-fraunces text-xl font-bold text-ui-ink m-0">
              MSWD Admin Invite
            </h1>
            <p className="text-xs text-ui-ink-secondary m-0">
              Activate your administrator account
            </p>
          </div>
        </div>

        {signedInWithGoogle ? (
          <div className="space-y-4 py-3 text-xs">
            <div role="alert" className="p-3.5 rounded-xl bg-amber-50 border border-amber-300 text-amber-950 font-semibold leading-relaxed">
              You are currently signed in with Google. Administrator accounts cannot be activated via Google Sign-In. Sign out first to activate this invite with a dedicated email and password.
            </div>
            <button
              type="button"
              onClick={async () => {
                await supabase.auth.signOut();
                setSignedInWithGoogle(false);
              }}
              className="w-full min-h-[44px] py-2.5 rounded-xl bg-brand-forest text-white font-bold text-sm cursor-pointer border-none"
            >
              Sign Out of Google to Continue
            </button>
          </div>
        ) : done ? (
          <div className="space-y-4 text-center py-4">
            <div className="w-12 h-12 rounded-2xl bg-emerald-100 text-emerald-800 flex items-center justify-center mx-auto">
              <Icon name="check-circle" size={24} />
            </div>
            <h2 className="font-fraunces text-lg font-bold text-ui-ink m-0">
              Administrator Account Activated
            </h2>
            <p className="text-sm text-ui-ink-secondary m-0">
              You can now sign in with your email and the password you set.
            </p>
            <Link
              to="/login"
              className="inline-flex items-center justify-center px-5 py-2.5 rounded-xl bg-brand-forest text-white font-bold text-sm no-underline"
            >
              Sign In
            </Link>
          </div>
        ) : (
          <form onSubmit={handleSubmit} className="space-y-3.5">
            {error && (
              <div role="alert" className="p-3 rounded-xl bg-rose-50 border border-rose-200 text-rose-800 text-xs font-semibold">
                {error}
              </div>
            )}
            <div>
              <label htmlFor="adm-code" className="block text-xs font-bold text-ui-ink mb-1">
                Invite Code *
              </label>
              <input
                id="adm-code"
                type="text"
                required
                value={code}
                onChange={(e) => setCode(e.target.value)}
                placeholder="ADM-XXXXXX-XXXXXX-XXXXXX"
                className="w-full px-3 py-2.5 rounded-xl border border-ui-border font-mono text-sm outline-none focus:border-brand-forest"
              />
            </div>
            <div>
              <label htmlFor="adm-name" className="block text-xs font-bold text-ui-ink mb-1">
                Full Name *
              </label>
              <input
                id="adm-name"
                type="text"
                required
                value={fullName}
                onChange={(e) => setFullName(e.target.value)}
                className="w-full px-3 py-2.5 rounded-xl border border-ui-border text-sm outline-none focus:border-brand-forest"
              />
            </div>
            <div>
              <label htmlFor="adm-email" className="block text-xs font-bold text-ui-ink mb-1">
                Real Email Address *
              </label>
              <input
                id="adm-email"
                type="email"
                required
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                placeholder="name@manolofortich.gov.ph"
                className="w-full px-3 py-2.5 rounded-xl border border-ui-border text-sm outline-none focus:border-brand-forest"
              />
            </div>
            <div>
              <label htmlFor="adm-contact" className="block text-xs font-bold text-ui-ink mb-1">
                Contact Number
              </label>
              <input
                id="adm-contact"
                type="text"
                value={contactNumber}
                onChange={(e) => setContactNumber(e.target.value)}
                className="w-full px-3 py-2.5 rounded-xl border border-ui-border text-sm outline-none focus:border-brand-forest"
              />
            </div>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div>
                <label htmlFor="adm-pass" className="block text-xs font-bold text-ui-ink mb-1">
                  Password *
                </label>
                <input
                  id="adm-pass"
                  type="password"
                  required
                  minLength={PASSWORD_MIN_LENGTH}
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                  className="w-full px-3 py-2.5 rounded-xl border border-ui-border text-sm outline-none focus:border-brand-forest"
                />
              </div>
              <div>
                <label htmlFor="adm-confirm" className="block text-xs font-bold text-ui-ink mb-1">
                  Confirm *
                </label>
                <input
                  id="adm-confirm"
                  type="password"
                  required
                  value={confirmPassword}
                  onChange={(e) => setConfirmPassword(e.target.value)}
                  className="w-full px-3 py-2.5 rounded-xl border border-ui-border text-sm outline-none focus:border-brand-forest"
                />
              </div>
            </div>
            <PasswordStrengthMeter password={password} identifiers={[email, fullName]} />
            <button
              type="submit"
              disabled={submitting}
              className="w-full py-3 rounded-xl bg-brand-forest text-white font-bold text-sm cursor-pointer border-none disabled:opacity-50"
            >
              {submitting ? 'Activating...' : 'Activate Admin Account'}
            </button>
          </form>
        )}
        <div className="pt-3 border-t border-ui-border">
          <AppIdentityFooter variant="light" />
        </div>
      </div>
    </div>
  );
}
