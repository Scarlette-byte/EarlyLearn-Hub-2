import { useEffect, useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { supabase } from '../lib/supabaseClient';
import PineappleLogo from '../components/PineappleLogo.jsx';
import Icon from '../components/Icons.jsx';
import AppIdentityFooter from '../components/AppIdentityFooter.jsx';

// Deduplicate one-time token verification/unsubscribe across React StrictMode remounts
const emailActionCache = new Map();

function runEmailActionOnce(mode, token) {
  const key = `${mode}:${token}`;
  if (emailActionCache.has(key)) {
    return emailActionCache.get(key);
  }
  const promise = (async () => {
    const { data, error } = await supabase.functions.invoke('notification-email-preferences', {
      body: { action: mode, token },
    });
    if (error || data?.error) {
      let detail = data?.error || error?.message || 'Action failed.';
      try {
        if (error?.context && typeof error.context.json === 'function') {
          const j = await error.context.json();
          if (j?.error) detail = j.error;
        }
      } catch {}
      throw new Error(detail);
    }
    return data;
  })();
  emailActionCache.set(key, promise);
  return promise;
}

export default function EmailAction() {
  const [searchParams] = useSearchParams();
  const mode = (searchParams.get('mode') || '').toLowerCase();
  const token = searchParams.get('token') || '';
  const [status, setStatus] = useState('loading'); // loading | ok | error
  const [message, setMessage] = useState('Processing your request...');

  useEffect(() => {
    let active = true;
    if (!token || (mode !== 'verify' && mode !== 'unsubscribe')) {
      setStatus('error');
      setMessage('Invalid or incomplete email action link.');
      return undefined;
    }

    async function processEmailAction() {
      try {
        const data = await runEmailActionOnce(mode, token);
        if (!active) return;
        setStatus('ok');
        setMessage(data?.message || 'Your email preference has been updated.');
      } catch (err) {
        if (!active) return;
        setStatus('error');
        setMessage(err.message || 'Could not process request.');
      }
    }
    processEmailAction();

    return () => {
      active = false;
    };
  }, [mode, token]);

  return (
    <div className="min-h-screen bg-ui-bg font-nunito flex items-center justify-center p-4">
      <div className="max-w-md w-full bg-white rounded-3xl border border-ui-border shadow-md p-6 sm:p-8 space-y-4 text-center">
        <div className="flex justify-center">
          <PineappleLogo size={42} />
        </div>
        <h1 className="font-fraunces text-xl font-bold text-ui-ink m-0">
          {mode === 'verify' ? 'Notification Email Verification' : 'Email Notification Preferences'}
        </h1>
        <div
          className={`p-4 rounded-2xl text-xs font-semibold flex flex-col items-center gap-2 ${
            status === 'ok'
              ? 'bg-emerald-50 border border-emerald-200 text-emerald-900'
              : status === 'error'
                ? 'bg-rose-50 border border-rose-200 text-rose-900'
                : 'bg-slate-50 border border-slate-200 text-slate-700'
          }`}
        >
          {status === 'ok' && <Icon name="check-circle" size={24} />}
          {status === 'error' && <Icon name="warning" size={24} />}
          <span>{message}</span>
        </div>
        <Link
          to="/login"
          className="inline-block px-5 py-2.5 rounded-xl bg-brand-forest text-white text-xs font-bold no-underline"
        >
          Go to EarlyLearn Hub Login
        </Link>
        <div className="pt-3 border-t border-ui-border">
          <AppIdentityFooter variant="light" />
        </div>
      </div>
    </div>
  );
}
