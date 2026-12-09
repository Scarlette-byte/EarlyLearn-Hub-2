import React, { useEffect, useState } from 'react';
import { Link, useNavigate, useSearchParams } from 'react-router-dom';
import { Eye, EyeOff, ShieldCheck, Upload, UserCheck, Users } from 'lucide-react';
import { supabase, normalizeAuthIdentifier } from '../lib/supabaseClient.js';
import { getEffectiveRole } from '../lib/roles.js';
import { validatePassword } from '../lib/passwordPolicy.js';
import { feedback } from '../components/ui/FeedbackProvider.jsx';
import PasswordStrengthMeter from '../components/PasswordStrengthMeter.jsx';
import PineappleLogo from '../components/PineappleLogo.jsx';
import GoogleAuthButton from '../components/GoogleAuthButton.jsx';
import AppIdentityFooter from '../components/AppIdentityFooter.jsx';

export default function SignUp({ embedded = false, isFlipping = false }) {
  const navigate = useNavigate();
  const [searchParams] = useSearchParams();
  const typeParam = searchParams.get('type');

  const [accountType, setAccountType] = useState(typeParam === 'teacher' ? 'teacher' : '');
  const [fullName, setFullName] = useState('');
  const [identifier, setIdentifier] = useState('');
  const [password, setPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [privacyAccepted, setPrivacyAccepted] = useState(false);
  const [privacyModalOpen, setPrivacyModalOpen] = useState(false);

  // Teacher-only fields
  const [cdcs, setCdcs] = useState([]);
  const [loadingCdcs, setLoadingCdcs] = useState(false);
  const [cdcId, setCdcId] = useState('');
  const [position, setPosition] = useState('Child Development Worker');
  const [teacherContact, setTeacherContact] = useState('');
  const [proofFile, setProofFile] = useState(null);

  const [submitting, setSubmitting] = useState(false);
  const [teacherSubmitted, setTeacherSubmitted] = useState(false);

  const hasBasicInfo = fullName.trim().length > 0 && identifier.trim().length > 0;

  useEffect(() => {
    if (accountType !== 'teacher' || cdcs.length > 0) return;
    let active = true;
    async function loadPublicCdcs() {
      setLoadingCdcs(true);
      try {
        const { data, error } = await supabase.rpc('list_public_cdcs');
        if (!active) return;
        if (error) {
          console.error('list_public_cdcs error:', error);
          feedback.error({
            title: 'Unable to Load Centers',
            message: 'Could not load Child Development Centers right now. Please try again.',
          });
          return;
        }
        if (Array.isArray(data)) setCdcs(data);
      } catch (err) {
        if (active) {
          console.error('list_public_cdcs error:', err);
          feedback.error({
            title: 'Unable to Load Centers',
            message: 'Could not load Child Development Centers right now. Please try again.',
          });
        }
      } finally {
        if (active) setLoadingCdcs(false);
      }
    }
    loadPublicCdcs();
    return () => {
      active = false;
    };
  }, [accountType, cdcs.length]);

  const pwCheck = validatePassword(password, { identifiers: [identifier, fullName] });

  async function handleSubmit(e) {
    e.preventDefault();
    const cleanName = fullName.trim();
    if (!cleanName) {
      feedback.error({ title: 'Missing Name', message: 'Please enter your full name.' });
      return;
    }

    const { authEmail, display } = normalizeAuthIdentifier(identifier);
    if (!authEmail) {
      feedback.error({
        title: 'Invalid Contact',
        message: 'Please enter a valid mobile phone number or email address.',
      });
      return;
    }

    if (!pwCheck.valid) {
      feedback.error({ title: 'Weak Password', message: pwCheck.errors[0] });
      return;
    }

    if (!privacyAccepted) {
      feedback.error({
        title: 'Data Privacy Notice',
        message: 'Please accept the Data Privacy Notice to create your account.',
      });
      return;
    }

    if (!accountType) {
      feedback.error({
        title: 'Choose Account Type',
        message: 'Please select whether you are signing up as a Parent or Guardian, or as a Teacher / CDW.',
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
        if (accountType === 'parent') {
          let sessionData = null;
          const { data, error } = await supabase.auth.signUp({
            email: authEmail,
            password,
            options: {
              data: {
                full_name: cleanName,
                contact_number: display,
                account_type: 'parent',
              },
            },
          });
          if (error) {
            const msg = String(error.message || '').toLowerCase();
            if (error.status === 429 || msg.includes('rate limit') || msg.includes('too many')) {
              throw new Error('Too many sign-up attempts in a short time. Please wait a few minutes and try again.');
            }
            if (msg.includes('already') || msg.includes('registered') || msg.includes('exists')) {
              throw new Error('An account with this email or mobile number already exists. Please sign in instead.');
            }
            if (msg.includes('password') && (msg.includes('weak') || msg.includes('short') || msg.includes('characters'))) {
              throw new Error('Please choose a stronger password (at least 8 characters with letters and numbers).');
            }
            if (msg.includes('invalid') && msg.includes('email')) {
              throw new Error('Please enter a valid email address or mobile number.');
            }
            throw new Error('Could not create your account right now. Please check your details and try again.');
          }
          sessionData = data?.session || null;
          if (sessionData) {
            const { error: setupErr } = await supabase.rpc('complete_google_signup', {
              p_account_type: 'parent',
              p_full_name: cleanName,
              p_contact_number: display,
              p_privacy_accepted_at: new Date().toISOString(),
            });
            if (setupErr) {
              console.error('Parent account setup error:', setupErr);
              throw new Error('Your login was created, but we could not finish setting up your profile right now. Please try again.');
            }
            await supabase.auth.refreshSession();
            navigate('/parent/home', { replace: true });
          } else {
            feedback.info({
              title: 'Account Created',
              message: 'Please check your email to confirm your account, then sign in to connect with your child’s teacher.',
            });
            navigate('/login', { replace: true });
          }
        } else {
          let proofPayload = {};
          if (proofFile) {
            if (proofFile.size > 5 * 1024 * 1024) {
              throw new Error('Proof of appointment file must be 5 MB or smaller.');
            }
            const b64 = await new Promise((resolve, reject) => {
              const reader = new FileReader();
              reader.onload = () => {
                const raw = String(reader.result || '');
                const idx = raw.indexOf(',');
                resolve(idx >= 0 ? raw.slice(idx + 1) : raw);
              };
              reader.onerror = () => reject(new Error('Could not read proof file.'));
              reader.readAsDataURL(proofFile);
            });
            proofPayload = {
              proof_base64: b64,
              proof_filename: proofFile.name,
              proof_content_type: proofFile.type || 'application/octet-stream',
            };
          }

          const { data, error } = await supabase.functions.invoke('teacher-register', {
            body: {
              full_name: cleanName,
              auth_email: authEmail,
              display_identifier: display,
              cdc_id: cdcId,
              position_title: position.trim() || 'Child Development Worker',
              contact_number: teacherContact.trim() || display,
              password,
              privacy_consent: true,
              ...proofPayload,
            },
          });
          if (error || data?.error) {
            let detail = data?.error || error?.message || 'Could not submit teacher application.';
            try {
              if (error?.context && typeof error.context.json === 'function') {
                const errJson = await error.context.json();
                if (errJson?.error) detail = errJson.error;
              }
            } catch {}
            throw new Error(detail);
          }
          setTeacherSubmitted(true);
        }
      }, 'Creating your account...');
    } catch (err) {
      feedback.error({
        title: 'Sign-Up Failed',
        message: err?.message || 'Unable to create your account right now. Please try again.',
      });
    } finally {
      setSubmitting(false);
    }
  }

  if (teacherSubmitted) {
    const submittedCard = (
      <div className="p-6 sm:p-8 lg:p-10 text-center space-y-4 min-h-[560px] flex flex-col items-center justify-center bg-ui-surface">
        <div className="w-14 h-14 rounded-full bg-amber-100 text-amber-700 mx-auto flex items-center justify-center">
          <UserCheck className="w-7 h-7" />
        </div>
        <h1 className="font-baloo text-2xl font-bold text-[#0D2B1E]">Application Submitted</h1>
        <p className="text-sm text-ui-muted">
          Your teacher / Child Development Worker account is pending MSWDO approval. You will be notified once an administrator reviews your application.
        </p>
        <Link
          to="/login"
          className="inline-block w-full py-2.5 rounded-xl bg-[#123B29] text-white font-bold text-sm hover:bg-[#0D2B1E]"
        >
          Back to Sign In
        </Link>
      </div>
    );
    if (embedded) return submittedCard;
    return (
      <div className="min-h-screen min-h-[100dvh] bg-ui-panel text-ui-ink font-nunito flex items-center justify-center p-4">
        <div className="max-w-md w-full bg-ui-surface rounded-3xl border border-white/15 shadow-2xl overflow-hidden">
          {submittedCard}
        </div>
      </div>
    );
  }

  const formPanel = (
    <div className={`${embedded ? 'min-h-[560px]' : 'lg:col-span-7'} p-6 sm:p-8 lg:p-10 bg-ui-surface flex flex-col justify-center`}>
          <div className="mb-5">
            <h1 className="font-baloo text-2xl font-black text-ui-ink">Create Account</h1>
            <p className="text-xs text-ui-muted mt-0.5">Sign up to access EarlyLearn Hub</p>
          </div>

          <form onSubmit={handleSubmit} className="space-y-4">
            <div>
              <label className="block text-xs font-bold text-ui-ink mb-1">Full Name</label>
              <input
                type="text"
                required
                value={fullName}
                onChange={(e) => setFullName(e.target.value)}
                placeholder="e.g., Maria Santos"
                className="w-full rounded-xl border border-ui-border bg-white px-3.5 py-2.5 text-sm focus:outline-none focus:ring-2 focus:ring-[#123B29]"
              />
            </div>

            <div>
              <label className="block text-xs font-bold text-ui-ink mb-1">Mobile Number or Email</label>
              <input
                type="text"
                required
                value={identifier}
                onChange={(e) => setIdentifier(e.target.value)}
                placeholder="09171234567 or name@example.com"
                className="w-full rounded-xl border border-ui-border bg-white px-3.5 py-2.5 text-sm focus:outline-none focus:ring-2 focus:ring-[#123B29]"
              />
            </div>

            <div>
              <label className="block text-xs font-bold text-ui-ink mb-1">Password</label>
              <div className="relative">
                <input
                  type={showPassword ? 'text' : 'password'}
                  required
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                  placeholder="At least 8 characters"
                  className="w-full rounded-xl border border-ui-border bg-white px-3.5 py-2.5 pr-10 text-sm focus:outline-none focus:ring-2 focus:ring-[#123B29]"
                />
                <button
                  type="button"
                  onClick={() => setShowPassword((v) => !v)}
                  aria-label={showPassword ? 'Hide password' : 'Show password'}
                  className="absolute right-2.5 top-1/2 -translate-y-1/2 p-1 text-ui-muted"
                >
                  {showPassword ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                </button>
              </div>
              {password.length > 0 && (
                <div className="mt-1.5">
                  <PasswordStrengthMeter password={password} identifiers={[identifier, fullName]} />
                </div>
              )}
            </div>

            {/* Account type choice appears once user has started filling in their details (or ?type=teacher) */}
            {(hasBasicInfo || typeParam === 'teacher') && (
              <div className="pt-1 space-y-2">
                <label className="block text-xs font-bold text-ui-ink">I am signing up as a:</label>
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                  <button
                    type="button"
                    onClick={() => setAccountType('parent')}
                    className={`p-3 rounded-xl border text-left transition ${
                      accountType === 'parent'
                        ? 'border-[#123B29] bg-[#123B29]/5'
                        : 'border-ui-border bg-white'
                    }`}
                  >
                    <Users className="w-4 h-4 text-[#123B29] mb-1" />
                    <div className="font-bold text-xs text-ui-ink">Parent or Guardian</div>
                  </button>
                  <button
                    type="button"
                    onClick={() => setAccountType('teacher')}
                    className={`p-3 rounded-xl border text-left transition ${
                      accountType === 'teacher'
                        ? 'border-[#123B29] bg-[#123B29]/5'
                        : 'border-ui-border bg-white'
                    }`}
                  >
                    <UserCheck className="w-4 h-4 text-[#123B29] mb-1" />
                    <div className="font-bold text-xs text-ui-ink">Teacher / CDW</div>
                  </button>
                </div>
              </div>
            )}

            {accountType === 'teacher' && (
              <div className="space-y-3 pt-2 border-t border-ui-border">
                <div>
                  <label className="block text-xs font-bold text-ui-ink mb-1">
                    Child Development Center (CDC)
                  </label>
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

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <div>
                    <label className="block text-xs font-bold text-ui-ink mb-1">Position</label>
                    <input
                      type="text"
                      value={position}
                      onChange={(e) => setPosition(e.target.value)}
                      className="w-full rounded-xl border border-ui-border bg-white px-3 py-2 text-sm"
                    />
                  </div>
                  <div>
                    <label className="block text-xs font-bold text-ui-ink mb-1">Contact Number</label>
                    <input
                      type="text"
                      value={teacherContact}
                      onChange={(e) => setTeacherContact(e.target.value)}
                      placeholder="0917..."
                      className="w-full rounded-xl border border-ui-border bg-white px-3 py-2 text-sm"
                    />
                  </div>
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

            <label className="flex items-center gap-3 p-3 rounded-xl border border-ui-border bg-ui-bg cursor-pointer min-h-[44px]">
              <input
                type="checkbox"
                checked={privacyAccepted}
                onChange={(e) => setPrivacyAccepted(e.target.checked)}
                className="w-4 h-4 rounded border-ui-border text-[#123B29] focus:ring-[#123B29] shrink-0"
              />
              <span className="text-xs text-ui-ink leading-normal">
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

            <button
              type="submit"
              disabled={submitting}
              className="w-full py-3 rounded-xl bg-[#123B29] text-white font-bold text-sm hover:bg-[#0D2B1E] disabled:opacity-60"
            >
              {accountType === 'teacher' ? 'Submit Teacher Application' : 'Create Account'}
            </button>
          </form>

          <div className="mt-4">
            <GoogleAuthButton
              mode="signup"
              disabled={submitting || isFlipping}
              intent={
                accountType
                  ? {
                      account_type: accountType,
                      privacy_accepted_at: privacyAccepted ? new Date().toISOString() : null,
                    }
                  : null
              }
            />
          </div>

          <p className="text-center text-xs text-ui-muted mt-5">
            Already have an account?{' '}
            <Link
              to="/login"
              aria-disabled={submitting || isFlipping}
              onClick={(e) => {
                if (submitting || isFlipping) e.preventDefault();
              }}
              className={`font-bold text-[#123B29] hover:underline ${
                submitting || isFlipping ? 'pointer-events-none opacity-60' : ''
              }`}
            >
              Log in
            </Link>
          </p>
        </div>
  );

  return (
    <>
      {embedded ? (
        formPanel
      ) : (
        <div className="min-h-screen min-h-[100dvh] bg-ui-panel text-ui-ink font-nunito flex flex-col items-center justify-center p-3 sm:p-6 lg:p-8 relative overflow-x-hidden">
          <div className="relative z-10 w-full max-w-4xl bg-ui-surface rounded-3xl shadow-2xl border border-white/15 overflow-hidden grid grid-cols-1 lg:grid-cols-12">
            <div className="lg:col-span-12">{formPanel}</div>
          </div>
          <AppIdentityFooter variant="dark" className="relative z-10 mt-3 px-2" />
        </div>
      )}

      {privacyModalOpen && (
        <div className="fixed inset-0 z-50 bg-black/40 flex items-center justify-center p-4">
          <div className="bg-white rounded-2xl max-w-md w-full p-6 space-y-4 shadow-xl">
            <div className="flex items-center gap-2 text-[#0D2B1E]">
              <ShieldCheck className="w-5 h-5 text-[#123B29]" />
              <h2 className="font-baloo text-lg font-bold">Data Privacy Notice</h2>
            </div>
            <p className="text-xs text-ui-muted leading-relaxed">
              EarlyLearn Hub collects your account information to verify your identity and connect you with your assigned Child Development Center under the Manolo Fortich MSWDO. Parent accounts are created first; your child&apos;s details are collected after you sign in and link with your child&apos;s teacher. When you submit activity photos or videos, your assigned teacher views them privately and records skill ratings and feedback for your child that you can view anytime.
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
    </>
  );
}
