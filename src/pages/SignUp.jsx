import React, { useEffect, useState } from 'react';
import { Link, useNavigate, useSearchParams } from 'react-router-dom';
import { Eye, EyeOff, ShieldCheck, Upload, UserCheck, Users } from 'lucide-react';
import { supabase, normalizeAuthIdentifier } from '../lib/supabaseClient.js';
import { validatePassword } from '../lib/passwordPolicy.js';
import { feedback } from '../components/ui/FeedbackProvider.jsx';
import PasswordStrengthMeter from '../components/PasswordStrengthMeter.jsx';
import PineappleLogo from '../components/PineappleLogo.jsx';

export default function SignUp() {
  const navigate = useNavigate();
  const [searchParams] = useSearchParams();
  const typeParam = searchParams.get('type');

  const [accountType, setAccountType] = useState(typeParam === 'teacher' ? 'teacher' : 'parent');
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
    setLoadingCdcs(true);
    supabase
      .rpc('list_public_cdcs')
      .then(({ data, error }) => {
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
      })
      .finally(() => {
        if (active) setLoadingCdcs(false);
      });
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
            if (msg.includes('already') || msg.includes('registered')) {
              throw new Error('An account with this email or mobile number already exists. Please sign in instead.');
            }
            throw error;
          }
          if (data?.session) {
            navigate('/parent/onboarding', { replace: true });
          } else {
            feedback.info({
              title: 'Account Created',
              message: 'Please check your email to confirm your account, then sign in to connect with your child’s teacher.',
            });
            navigate('/login', { replace: true });
          }
        } else {
          let proofPath = null;
          if (proofFile) {
            const ext = proofFile.name.split('.').pop() || 'pdf';
            const path = `pending/${Date.now()}_${Math.random().toString(36).slice(2)}.${ext}`;
            const { error: upErr } = await supabase.storage
              .from('teacher-appointments')
              .upload(path, proofFile, { upsert: false });
            if (!upErr) proofPath = path;
          }

          const { data, error } = await supabase.functions.invoke('teacher-register', {
            body: {
              full_name: cleanName,
              email: authEmail,
              password,
              cdc_id: cdcId,
              position: position.trim() || 'Child Development Worker',
              contact_number: teacherContact.trim() || display,
              proof_path: proofPath,
            },
          });
          if (error || data?.error) {
            throw new Error(data?.error || error?.message || 'Could not submit teacher application.');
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
    return (
      <div className="min-h-screen min-h-[100dvh] bg-ui-panel text-ui-ink font-nunito flex items-center justify-center p-4">
        <div className="max-w-md w-full bg-ui-surface rounded-3xl border border-white/15 p-7 text-center shadow-2xl space-y-4">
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
      </div>
    );
  }

  return (
    <div className="min-h-screen min-h-[100dvh] bg-ui-panel text-ui-ink font-nunito flex flex-col items-center justify-center p-3 sm:p-6 lg:p-8 relative overflow-x-hidden">
      <div className="fixed inset-0 pointer-events-none overflow-hidden" aria-hidden="true">
        <img
          src="/login-landscape-bg.png"
          alt=""
          className="w-full h-full object-cover object-center"
        />
        <div className="absolute inset-0 bg-gradient-to-br from-[#0D2B1E]/65 via-[#123B29]/50 to-[#1B5139]/60 backdrop-blur-[2px]" />
      </div>

      <div className="relative z-10 w-full max-w-4xl bg-ui-surface rounded-3xl shadow-2xl border border-white/15 overflow-hidden grid grid-cols-1 lg:grid-cols-12">
        {/* Left Brand Panel (matches Login.jsx) */}
        <div className="lg:col-span-5 relative overflow-hidden bg-ui-panel text-white flex flex-col justify-between p-6 sm:p-8 lg:p-10 min-h-[220px] lg:min-h-[560px]">
          <img
            src="/login-landscape-bg.png"
            alt=""
            aria-hidden="true"
            className="absolute inset-0 w-full h-full object-cover object-center"
          />
          <div
            aria-hidden="true"
            className="absolute inset-0 bg-gradient-to-br from-[#0D2B1E]/85 via-[#123B29]/75 to-[#1B5139]/80"
          />
          <div className="absolute inset-0 pointer-events-none overflow-hidden" aria-hidden="true">
            <div className="hidden lg:block absolute -right-28 top-1/2 -translate-y-1/2 w-80 h-80 rounded-full bg-gradient-to-br from-brand-leaf/45 to-brand-forest-deep/80 shadow-inner" />
            <div className="absolute bottom-6 left-1/2 -translate-x-1/2 w-36 h-36 sm:w-44 sm:h-44 rounded-full bg-gradient-to-tr from-brand-forest-deep via-brand-leaf/60 to-brand-yellow/35 opacity-80 shadow-lg" />
            <div className="absolute -bottom-16 -left-16 w-48 h-48 sm:w-56 sm:h-56 rounded-full bg-gradient-to-tr from-brand-yellow/25 to-brand-leaf/35" />
          </div>
          <div className="relative z-10 space-y-4">
            <PineappleLogo size={48} showText />
            <h1 className="font-baloo text-2xl sm:text-3xl font-extrabold leading-tight">
              EarlyLearn Hub
            </h1>
            <p className="text-sm text-white/80 leading-relaxed">
              Municipality of Manolo Fortich — MSWDO Early Childhood Care &amp; Development Portal.
            </p>
          </div>
          <div className="relative z-10 mt-6 pt-4 border-t border-white/15 text-xs text-white/75">
            Parent accounts are created first; your child&apos;s details are collected after you sign in and connect with your teacher.
          </div>
        </div>

        {/* Right Form Panel */}
        <div className="lg:col-span-7 p-6 sm:p-8 lg:p-10 bg-ui-surface">
          <div className="mb-5">
            <h2 className="font-baloo text-2xl font-black text-ui-ink">Create Account</h2>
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

          <p className="text-center text-xs text-ui-muted mt-5">
            Already have an account?{' '}
            <Link to="/login" className="font-bold text-[#123B29] hover:underline">
              Sign In
            </Link>
          </p>
        </div>
      </div>

      {privacyModalOpen && (
        <div className="fixed inset-0 z-50 bg-black/40 flex items-center justify-center p-4">
          <div className="bg-white rounded-2xl max-w-md w-full p-6 space-y-4 shadow-xl">
            <div className="flex items-center gap-2 text-[#0D2B1E]">
              <ShieldCheck className="w-5 h-5 text-[#123B29]" />
              <h2 className="font-baloo text-lg font-bold">Data Privacy Notice</h2>
            </div>
            <p className="text-xs text-ui-muted leading-relaxed">
              EarlyLearn Hub collects your account information to verify your identity and connect you with your assigned Child Development Center under the Manolo Fortich MSWDO. Parent accounts are created first; your child&apos;s details are collected after you sign in and link with your child&apos;s teacher.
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
