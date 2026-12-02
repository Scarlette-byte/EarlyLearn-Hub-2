import React, { useEffect, useState } from 'react';
import { Link, useNavigate, useSearchParams } from 'react-router-dom';
import { Eye, EyeOff, ShieldCheck, Upload, UserCheck, Users } from 'lucide-react';
import { supabase } from '../lib/supabaseClient.js';
import { normalizeAuthIdentifier } from '../lib/authIdentifier.js';
import { validatePassword } from '../lib/passwordPolicy.js';
import { feedback } from '../lib/feedback.js';

export default function SignUp() {
  const navigate = useNavigate();
  const [searchParams] = useSearchParams();
  const initialType = searchParams.get('type') === 'teacher' ? 'teacher' : 'parent';

  const [accountType, setAccountType] = useState(initialType);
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
  const strengthScore = password.length === 0 ? 0 : pwCheck.valid ? 3 : password.length >= 8 ? 2 : 1;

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
      <div className="min-h-screen bg-[#FAF8FE] flex items-center justify-center p-4">
        <div className="max-w-md w-full bg-white rounded-2xl border border-[#ECE7F4] p-6 text-center shadow-sm space-y-4">
          <div className="w-14 h-14 rounded-full bg-amber-100 text-amber-700 mx-auto flex items-center justify-center">
            <UserCheck className="w-7 h-7" />
          </div>
          <h1 className="font-baloo text-2xl font-bold text-[#1E1B4B]">Application Submitted</h1>
          <p className="text-sm text-[#5B5478]">
            Your teacher / Child Development Worker account is pending MSWDO approval. You will be notified once an administrator reviews your application.
          </p>
          <Link
            to="/login"
            className="inline-block w-full py-2.5 rounded-xl bg-[#7C3AED] text-white font-semibold text-sm hover:bg-[#6D28D9]"
          >
            Back to Sign In
          </Link>
        </div>
      </div>
    );
  }

  return (
    <div className="min-h-screen bg-[#FAF8FE] flex items-center justify-center p-4 py-10">
      <div className="max-w-lg w-full bg-white rounded-2xl border border-[#ECE7F4] p-6 sm:p-8 shadow-sm">
        <div className="text-center mb-6">
          <h1 className="font-baloo text-2xl sm:text-3xl font-black text-[#1E1B4B]">Create Your Account</h1>
          <p className="text-sm text-[#5B5478] mt-1">
            EarlyLearn Hub — Manolo Fortich MSWDO
          </p>
        </div>

        {/* Role Selector */}
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 mb-6">
          <button
            type="button"
            onClick={() => setAccountType('parent')}
            className={`p-4 rounded-xl border-2 text-left transition ${
              accountType === 'parent'
                ? 'border-[#7C3AED] bg-[#F5F0FF]'
                : 'border-[#ECE7F4] bg-white hover:border-[#D5CCE8]'
            }`}
          >
            <Users className="w-5 h-5 text-[#7C3AED] mb-2" />
            <div className="font-bold text-sm text-[#1E1B4B]">I&apos;m a parent or guardian</div>
            <div className="text-xs text-[#5B5478] mt-0.5">Connect to your child&apos;s teacher after sign-up</div>
          </button>

          <button
            type="button"
            onClick={() => setAccountType('teacher')}
            className={`p-4 rounded-xl border-2 text-left transition ${
              accountType === 'teacher'
                ? 'border-[#7C3AED] bg-[#F5F0FF]'
                : 'border-[#ECE7F4] bg-white hover:border-[#D5CCE8]'
            }`}
          >
            <UserCheck className="w-5 h-5 text-[#7C3AED] mb-2" />
            <div className="font-bold text-sm text-[#1E1B4B]">I&apos;m a teacher / CDW</div>
            <div className="text-xs text-[#5B5478] mt-0.5">Child Development Worker (requires MSWDO approval)</div>
          </button>
        </div>

        <form onSubmit={handleSubmit} className="space-y-4">
          <div>
            <label className="block text-xs font-bold text-[#231F4A] mb-1">Full Name</label>
            <input
              type="text"
              required
              value={fullName}
              onChange={(e) => setFullName(e.target.value)}
              placeholder="e.g., Maria Santos"
              className="w-full rounded-xl border border-[#DCD6E8] px-3.5 py-2.5 text-sm focus:outline-none focus:ring-2 focus:ring-[#7C3AED]"
            />
          </div>

          <div>
            <label className="block text-xs font-bold text-[#231F4A] mb-1">Mobile Number or Email</label>
            <input
              type="text"
              required
              value={identifier}
              onChange={(e) => setIdentifier(e.target.value)}
              placeholder="09171234567 or name@example.com"
              className="w-full rounded-xl border border-[#DCD6E8] px-3.5 py-2.5 text-sm focus:outline-none focus:ring-2 focus:ring-[#7C3AED]"
            />
          </div>

          <div>
            <label className="block text-xs font-bold text-[#231F4A] mb-1">Password</label>
            <div className="relative">
              <input
                type={showPassword ? 'text' : 'password'}
                required
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                placeholder="At least 8 characters"
                className="w-full rounded-xl border border-[#DCD6E8] px-3.5 py-2.5 pr-10 text-sm focus:outline-none focus:ring-2 focus:ring-[#7C3AED]"
              />
              <button
                type="button"
                onClick={() => setShowPassword((v) => !v)}
                aria-label={showPassword ? 'Hide password' : 'Show password'}
                className="absolute right-2.5 top-1/2 -translate-y-1/2 p-1 text-[#5B5478]"
              >
                {showPassword ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
              </button>
            </div>
            {password.length > 0 && (
              <div className="mt-1.5 flex items-center gap-1.5">
                {[1, 2, 3].map((lvl) => (
                  <div
                    key={lvl}
                    className={`h-1.5 flex-1 rounded-full ${
                      strengthScore >= lvl
                        ? strengthScore === 3
                          ? 'bg-emerald-500'
                          : strengthScore === 2
                          ? 'bg-amber-500'
                          : 'bg-rose-500'
                        : 'bg-[#ECE7F4]'
                    }`}
                  />
                ))}
              </div>
            )}
          </div>

          {accountType === 'teacher' && (
            <div className="space-y-4 pt-2 border-t border-[#ECE7F4]">
              <div>
                <label className="block text-xs font-bold text-[#231F4A] mb-1">
                  Child Development Center (CDC)
                </label>
                <select
                  required
                  value={cdcId}
                  onChange={(e) => setCdcId(e.target.value)}
                  disabled={loadingCdcs}
                  className="w-full rounded-xl border border-[#DCD6E8] px-3.5 py-2.5 text-sm bg-white focus:outline-none focus:ring-2 focus:ring-[#7C3AED]"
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
                  <label className="block text-xs font-bold text-[#231F4A] mb-1">Position</label>
                  <input
                    type="text"
                    value={position}
                    onChange={(e) => setPosition(e.target.value)}
                    className="w-full rounded-xl border border-[#DCD6E8] px-3.5 py-2.5 text-sm"
                  />
                </div>
                <div>
                  <label className="block text-xs font-bold text-[#231F4A] mb-1">Contact Number</label>
                  <input
                    type="text"
                    value={teacherContact}
                    onChange={(e) => setTeacherContact(e.target.value)}
                    placeholder="0917..."
                    className="w-full rounded-xl border border-[#DCD6E8] px-3.5 py-2.5 text-sm"
                  />
                </div>
              </div>

              <div>
                <label className="block text-xs font-bold text-[#231F4A] mb-1">
                  Proof of Appointment (optional, admin-only)
                </label>
                <label className="flex items-center gap-2 rounded-xl border border-dashed border-[#C7BFE0] px-3.5 py-2.5 text-xs text-[#5B5478] cursor-pointer hover:bg-[#FAF8FE]">
                  <Upload className="w-4 h-4 text-[#7C3AED]" />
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

          {/* Large clickable Data Privacy Notice */}
          <label className="flex items-start gap-3 p-3 rounded-xl border border-[#ECE7F4] bg-[#FAF8FE] cursor-pointer min-h-[44px]">
            <input
              type="checkbox"
              checked={privacyAccepted}
              onChange={(e) => setPrivacyAccepted(e.target.checked)}
              className="w-6 h-6 mt-0.5 rounded border-[#C7BFE0] text-[#7C3AED] focus:ring-[#7C3AED] shrink-0"
            />
            <span className="text-xs text-[#231F4A] leading-relaxed">
              I agree to the{' '}
              <button
                type="button"
                onClick={(e) => {
                  e.preventDefault();
                  setPrivacyModalOpen(true);
                }}
                className="font-bold text-[#7C3AED] underline"
              >
                Data Privacy Notice
              </button>{' '}
              (accounts are created first; child details are collected after linking with your teacher).
            </span>
          </label>

          <button
            type="submit"
            disabled={submitting}
            className="w-full py-3 rounded-xl bg-[#7C3AED] text-white font-bold text-sm hover:bg-[#6D28D9] disabled:opacity-60"
          >
            {accountType === 'teacher' ? 'Submit Teacher Application' : 'Create Parent Account'}
          </button>
        </form>

        <p className="text-center text-xs text-[#5B5478] mt-5">
          Already have an account?{' '}
          <Link to="/login" className="font-bold text-[#7C3AED] hover:underline">
            Sign In
          </Link>
        </p>
      </div>

      {privacyModalOpen && (
        <div className="fixed inset-0 z-50 bg-black/40 flex items-center justify-center p-4">
          <div className="bg-white rounded-2xl max-w-md w-full p-6 space-y-4 shadow-xl">
            <div className="flex items-center gap-2 text-[#1E1B4B]">
              <ShieldCheck className="w-5 h-5 text-[#7C3AED]" />
              <h2 className="font-baloo text-lg font-bold">Data Privacy Notice</h2>
            </div>
            <p className="text-xs text-[#5B5478] leading-relaxed">
              EarlyLearn Hub collects your account information to verify your identity and connect you with your assigned Child Development Center under the Manolo Fortich MSWDO. Parent accounts are created first; your child&apos;s details are collected after you sign in and link with your child&apos;s teacher.
            </p>
            <button
              type="button"
              onClick={() => setPrivacyModalOpen(false)}
              className="w-full py-2.5 rounded-xl bg-[#7C3AED] text-white font-semibold text-sm"
            >
              Close
            </button>
          </div>
        </div>
      )}
    </div>
  );
}
