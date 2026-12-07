import React, { useEffect, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { ShieldCheck, Upload, UserCheck, Users } from 'lucide-react';
import { supabase } from '../lib/supabaseClient.js';
import { getEffectiveRole, getRoleDashboardPath } from '../lib/roles.js';
import { feedback } from '../components/ui/FeedbackProvider.jsx';
import PineappleLogo from '../components/PineappleLogo.jsx';
import AppIdentityFooter from '../components/AppIdentityFooter.jsx';

export default function GoogleSetup() {
  const navigate = useNavigate();
  const [user, setUser] = useState(null);
  const [accountType, setAccountType] = useState('parent');
  const [fullName, setFullName] = useState('');
  const [contactNumber, setContactNumber] = useState('');
  const [cdcId, setCdcId] = useState('');
  const [position, setPosition] = useState('Child Development Worker');
  const [proofFile, setProofFile] = useState(null);
  const [cdcs, setCdcs] = useState([]);
  const [loadingCdcs, setLoadingCdcs] = useState(false);
  const [privacyAccepted, setPrivacyAccepted] = useState(false);
  const [privacyModalOpen, setPrivacyModalOpen] = useState(false);
  const [savedIntent, setSavedIntent] = useState(null);
  const [submitting, setSubmitting] = useState(false);
  const [teacherSubmitted, setTeacherSubmitted] = useState(false);

  useEffect(() => {
    let parsedIntent = null;
    try {
      const raw = sessionStorage.getItem('earlylearn_signup_intent');
      if (raw) {
        parsedIntent = JSON.parse(raw);
        sessionStorage.removeItem('earlylearn_signup_intent');
      }
    } catch {}

    supabase.auth.getUser().then(async ({ data }) => {
      const u = data?.user;
      if (!u) {
        navigate('/login', { replace: true });
        return;
      }
      const role = getEffectiveRole({ user: u, app_metadata: u.app_metadata });
      if (role) {
        navigate(getRoleDashboardPath(role), { replace: true });
        return;
      }

      const googleName = u.user_metadata?.full_name || u.user_metadata?.name || '';
      setUser(u);
      setFullName(googleName);

      if (parsedIntent?.account_type === 'parent' && parsedIntent?.privacy_accepted_at && googleName.trim()) {
        try {
          await feedback.withLoader(async () => {
            const { error } = await supabase.rpc('complete_google_signup', {
              p_account_type: 'parent',
              p_full_name: googleName.trim(),
              p_privacy_accepted_at: parsedIntent.privacy_accepted_at,
            });
            if (error) throw error;
            await supabase.auth.refreshSession();
          }, 'Setting up your account...');
          navigate('/parent/onboarding', { replace: true });
          return;
        } catch (err) {
          console.error('Auto parent Google setup error:', err);
          feedback.error({
            title: 'Setup Interrupted',
            message: 'We could not finish setting up your account automatically. Please review and try again.',
          });
        }
      }

      if (parsedIntent?.account_type) {
        setSavedIntent(parsedIntent);
        setAccountType(parsedIntent.account_type === 'teacher' ? 'teacher' : 'parent');
        if (parsedIntent.privacy_accepted_at) {
          setPrivacyAccepted(true);
        }
      }
    }).catch(() => {
      navigate('/login', { replace: true });
    });
  }, [navigate]);

  useEffect(() => {
    if (accountType !== 'teacher' || cdcs.length > 0) return;
    let active = true;
    setLoadingCdcs(true);
    (async () => {
      try {
        const { data, error } = await supabase.rpc('list_public_cdcs');
        if (!error && active && Array.isArray(data)) {
          setCdcs(data);
        }
      } catch {
        // Non-blocking fallback when offline
      } finally {
        if (active) setLoadingCdcs(false);
      }
    })();
    return () => {
      active = false;
    };
  }, [accountType, cdcs.length]);

  async function handleSubmit(e) {
    e.preventDefault();
    if (!fullName.trim()) {
      feedback.error({ title: 'Missing Name', message: 'Please enter your full name.' });
      return;
    }
    if (!privacyAccepted) {
      feedback.error({
        title: 'Data Privacy Notice',
        message: 'Please accept the Data Privacy Notice to finish setting up your account.',
      });
      return;
    }
    if (accountType === 'teacher' && !cdcId) {
      feedback.error({
        title: 'Select Learning Center',
        message: 'Please select your assigned Child Development Center.',
      });
      return;
    }

    setSubmitting(true);
    try {
      await feedback.withLoader(async () => {
        let uploadedProofPath = null;
        if (accountType === 'teacher' && proofFile && user?.id) {
          if (proofFile.size > 5 * 1024 * 1024) {
            throw new Error('Proof of appointment file must be 5 MB or smaller.');
          }
          const safeName = proofFile.name.replace(/[^a-zA-Z0-9._-]/g, '_');
          const path = `${user.id}/${Date.now()}_${safeName}`;
          const { error: upErr } = await supabase.storage
            .from('teacher-proofs')
            .upload(path, proofFile, { upsert: true });
          if (!upErr) uploadedProofPath = path;
        }

        const { error } = await supabase.rpc('complete_google_signup', {
          p_account_type: accountType,
          p_full_name: fullName.trim(),
          p_contact_number: contactNumber.trim() || null,
          p_cdc_id: accountType === 'teacher' ? cdcId : null,
          p_position_title: accountType === 'teacher' ? position.trim() || 'Child Development Worker' : null,
          p_privacy_accepted_at: new Date().toISOString(),
          p_proof_path: uploadedProofPath,
        });
        if (error) throw error;

        await supabase.auth.refreshSession();

        if (accountType === 'teacher') {
          setTeacherSubmitted(true);
        } else {
          navigate('/parent/home', { replace: true });
        }
      }, 'Setting up your account...');
    } catch (err) {
      console.error('Google setup error:', err);
      feedback.error({
        title: 'Setup Interrupted',
        message: err?.message || 'Could not finish setting up your account right now. Please try again.',
      });
    } finally {
      setSubmitting(false);
    }
  }

  if (teacherSubmitted) {
    return (
      <div className="min-h-screen min-h-[100dvh] bg-ui-panel flex items-center justify-center p-4">
        <div className="max-w-md w-full bg-ui-surface rounded-3xl p-7 text-center shadow-2xl space-y-4">
          <div className="w-14 h-14 rounded-full bg-amber-100 text-amber-700 mx-auto flex items-center justify-center">
            <UserCheck className="w-7 h-7" />
          </div>
          <h1 className="font-baloo text-2xl font-bold text-[#0D2B1E]">Waiting for MSWDO Approval</h1>
          <p className="text-sm text-ui-muted">
            Your teacher / Child Development Worker application has been submitted. You will be notified once an administrator approves your account.
          </p>
          <button
            type="button"
            onClick={async () => {
              await supabase.auth.signOut();
              navigate('/login', { replace: true });
            }}
            className="w-full py-2.5 rounded-xl bg-[#123B29] text-white font-bold text-sm"
          >
            Back to Sign In
          </button>
        </div>
      </div>
    );
  }

  return (
    <div className="min-h-screen min-h-[100dvh] bg-ui-panel text-ui-ink font-nunito flex flex-col items-center justify-center p-4 relative overflow-x-hidden">
      <div className="fixed inset-0 pointer-events-none overflow-hidden" aria-hidden="true">
        <img src="/login-landscape-bg.png" alt="" className="w-full h-full object-cover object-center" />
        <div className="absolute inset-0 bg-gradient-to-br from-[#0D2B1E]/65 via-[#123B29]/50 to-[#1B5139]/60 backdrop-blur-[2px]" />
      </div>

      <div className="relative z-10 max-w-lg w-full bg-ui-surface rounded-3xl shadow-2xl border border-white/15 p-6 sm:p-8 space-y-5">
        <div className="flex items-center justify-between">
          <PineappleLogo size={38} showText />
        </div>

        <div>
          <h1 className="font-baloo text-2xl font-black text-ui-ink">Finish setting up your account</h1>
          <p className="text-xs text-ui-muted mt-1">
            Welcome{fullName ? `, ${fullName}` : ''}! Choose your account type to continue.
          </p>
        </div>

        <form onSubmit={handleSubmit} className="space-y-4">
          {!savedIntent?.account_type && (
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <button
                type="button"
                onClick={() => setAccountType('parent')}
                className={`p-3.5 rounded-xl border text-left transition ${
                  accountType === 'parent' ? 'border-[#123B29] bg-[#123B29]/5' : 'border-ui-border bg-white'
                }`}
              >
                <Users className="w-4 h-4 text-[#123B29] mb-1" />
                <div className="font-bold text-xs text-ui-ink">I&apos;m a parent or guardian</div>
              </button>
              <button
                type="button"
                onClick={() => setAccountType('teacher')}
                className={`p-3.5 rounded-xl border text-left transition ${
                  accountType === 'teacher' ? 'border-[#123B29] bg-[#123B29]/5' : 'border-ui-border bg-white'
                }`}
              >
                <UserCheck className="w-4 h-4 text-[#123B29] mb-1" />
                <div className="font-bold text-xs text-ui-ink">I&apos;m a teacher / CDW</div>
              </button>
            </div>
          )}

          <div>
            <label className="block text-xs font-bold text-ui-ink mb-1">Full Name</label>
            <input
              type="text"
              required
              value={fullName}
              onChange={(e) => setFullName(e.target.value)}
              className="w-full rounded-xl border border-ui-border bg-white px-3.5 py-2.5 text-sm"
            />
          </div>

          <div>
            <label className="block text-xs font-bold text-ui-ink mb-1">
              Mobile Number {accountType === 'parent' ? '(optional)' : ''}
            </label>
            <input
              type="text"
              value={contactNumber}
              onChange={(e) => setContactNumber(e.target.value)}
              placeholder="09171234567"
              className="w-full rounded-xl border border-ui-border bg-white px-3.5 py-2.5 text-sm"
            />
          </div>

          {accountType === 'teacher' && (
            <div className="space-y-3 pt-2 border-t border-ui-border">
              <div>
                <label className="block text-xs font-bold text-ui-ink mb-1">Child Development Center (CDC)</label>
                <select
                  required
                  value={cdcId}
                  onChange={(e) => setCdcId(e.target.value)}
                  disabled={loadingCdcs}
                  className="w-full rounded-xl border border-ui-border bg-white px-3.5 py-2.5 text-sm"
                >
                  <option value="">{loadingCdcs ? 'Loading centers...' : 'Select your CDC...'}</option>
                  {cdcs.map((c) => (
                    <option key={c.id} value={c.id}>
                      {c.barangay_name} — {c.name}
                    </option>
                  ))}
                </select>
              </div>
              <div>
                <label className="block text-xs font-bold text-ui-ink mb-1">Position</label>
                <input
                  type="text"
                  value={position}
                  onChange={(e) => setPosition(e.target.value)}
                  className="w-full rounded-xl border border-ui-border bg-white px-3.5 py-2 text-sm"
                />
              </div>
              <div>
                <label className="block text-xs font-bold text-ui-ink mb-1">
                  Proof of Appointment (optional, admin-only)
                </label>
                <label className="flex items-center gap-2 rounded-xl border border-dashed border-ui-border px-3.5 py-2 text-xs text-ui-muted cursor-pointer">
                  <Upload className="w-4 h-4 text-[#123B29]" />
                  <span>{proofFile ? proofFile.name : 'Upload PDF or image'}</span>
                  <input
                    type="file"
                    accept=".pdf,image/*"
                    className="hidden"
                    onChange={(e) => setProofFile(e.target.files?.[0] || null)}
                  />
                </label>
              </div>
            </div>
          )}

          {!savedIntent?.privacy_accepted_at && (
            <label className="flex items-center gap-3 p-3 rounded-xl border border-ui-border bg-ui-bg cursor-pointer min-h-[44px]">
              <input
                type="checkbox"
                checked={privacyAccepted}
                onChange={(e) => setPrivacyAccepted(e.target.checked)}
                className="w-6 h-6 rounded border-ui-border text-[#123B29] focus:ring-[#123B29] shrink-0"
              />
              <span className="text-xs text-ui-ink">
                I agree to the{' '}
                <button
                  type="button"
                  onClick={(e) => {
                    e.preventDefault();
                    setPrivacyModalOpen(true);
                  }}
                  className="font-bold text-[#123B29] underline"
                >
                  Data Privacy Notice
                </button>
                .
              </span>
            </label>
          )}

          <button
            type="submit"
            disabled={submitting}
            className="w-full py-3 rounded-xl bg-[#123B29] text-white font-bold text-sm hover:bg-[#0D2B1E] disabled:opacity-60"
          >
            Continue
          </button>
        </form>
      </div>

      <AppIdentityFooter variant="dark" className="relative z-10 mt-3 px-2" />

      {privacyModalOpen && (
        <div className="fixed inset-0 z-50 bg-black/40 flex items-center justify-center p-4">
          <div className="bg-white rounded-2xl max-w-md w-full p-6 space-y-4 shadow-xl">
            <div className="flex items-center gap-2 text-[#0D2B1E]">
              <ShieldCheck className="w-5 h-5 text-[#123B29]" />
              <h2 className="font-baloo text-lg font-bold">Data Privacy Notice</h2>
            </div>
            <p className="text-xs text-ui-muted leading-relaxed">
              EarlyLearn Hub uses Google Sign-In as an optional authentication provider to verify your identity (name, verified email, and optional profile photo). No Google tokens are stored by the application. Parent accounts are created first; your child&apos;s details are collected after linking with your teacher. When you submit activity photos or videos, your assigned teacher views them privately and records skill ratings and feedback for your child that you can view anytime.
            </p>
            <button
              type="button"
              onClick={() => setPrivacyModalOpen(false)}
              className="w-full py-2.5 rounded-xl bg-[#123B29] text-white font-semibold text-sm"
            >
              Close
            </button>
          </div>
        </div>
      )}
    </div>
  );
}
