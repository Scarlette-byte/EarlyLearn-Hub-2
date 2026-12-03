import { useState, useEffect } from 'react';
import { Link } from 'react-router-dom';
import { supabase, normalizeAuthIdentifier } from '../lib/supabaseClient';
import { validatePassword, PASSWORD_MIN_LENGTH } from '../lib/passwordPolicy.js';
import PasswordStrengthMeter from '../components/PasswordStrengthMeter.jsx';
import PineappleLogo from '../components/PineappleLogo.jsx';
import Icon from '../components/Icons.jsx';
import { feedback } from '../components/ui/index.js';
import { AUTH_LOADER_MIN_MS } from '../lib/loadingTimings.js';
import AppIdentityFooter from '../components/AppIdentityFooter.jsx';

export default function TeacherSignUp() {
  const [cdcs, setCdcs] = useState([]);
  const [loadingCdcs, setLoadingCdcs] = useState(true);

  const [fullName, setFullName] = useState('');
  const [identifier, setIdentifier] = useState('');
  const [contactNumber, setContactNumber] = useState('');
  const [cdcId, setCdcId] = useState('');
  const [positionTitle, setPositionTitle] = useState('Child Development Worker');
  const [password, setPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [proofFile, setProofFile] = useState(null);
  const [privacyConsent, setPrivacyConsent] = useState(false);

  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState('');
  const [submitted, setSubmitted] = useState(false);

  useEffect(() => {
    let active = true;
    async function fetchCdcs() {
      try {
        const { data, error: cdcErr } = await supabase.rpc('list_public_cdcs');
        if (cdcErr) {
          console.error('list_public_cdcs RPC error:', cdcErr.message || cdcErr);
          if (active) {
            setError('Unable to load Child Development Centers right now. Please try again in a few minutes or contact MSWDO.');
          }
          return;
        }
        if (active && Array.isArray(data)) {
          setCdcs(data);
        }
      } catch (err) {
        console.error('list_public_cdcs error:', err);
        if (active) {
          setError('Unable to load Child Development Centers right now. Please try again in a few minutes or contact MSWDO.');
        }
      } finally {
        if (active) setLoadingCdcs(false);
      }
    }
    fetchCdcs();
    return () => {
      active = false;
    };
  }, []);

  async function fileToBase64(file) {
    return new Promise((resolve, reject) => {
      const reader = new FileReader();
      reader.onload = () => {
        const result = String(reader.result || '');
        const idx = result.indexOf(',');
        resolve(idx >= 0 ? result.slice(idx + 1) : result);
      };
      reader.onerror = () => reject(new Error('Failed to read proof file.'));
      reader.readAsDataURL(file);
    });
  }

  async function handleSubmit(e) {
    e.preventDefault();
    setError('');

    if (!fullName.trim()) return setError('Please enter your full name.');
    const { authEmail, display, isPhone } = normalizeAuthIdentifier(identifier);
    if (!authEmail) return setError('Please enter a valid email address or mobile number.');
    if (!cdcId) return setError('Please select your assigned Day Care Center.');
    if (!privacyConsent) return setError('Please accept the data privacy consent to continue.');

    const pwCheck = validatePassword(password, {
      identifiers: [identifier, fullName, contactNumber],
    });
    if (!pwCheck.valid) return setError(pwCheck.errors[0]);
    if (password !== confirmPassword) return setError('Passwords do not match.');

    let proofPayload = {};
    if (proofFile) {
      if (proofFile.size > 5 * 1024 * 1024) {
        return setError('Proof of appointment file must be 5 MB or smaller.');
      }
      const b64 = await fileToBase64(proofFile);
      proofPayload = {
        proof_base64: b64,
        proof_filename: proofFile.name,
        proof_content_type: proofFile.type || 'application/octet-stream',
      };
    }

    setSubmitting(true);
    try {
      await feedback.withLoader(
        async () => {
          const { data, error: fnErr } = await supabase.functions.invoke('teacher-register', {
            body: {
              full_name: fullName.trim(),
              auth_email: authEmail,
              display_identifier: display,
              cdc_id: cdcId,
              position_title: positionTitle.trim() || 'Child Development Worker',
              contact_number: contactNumber.trim() || (isPhone ? display : ''),
              password,
              privacy_consent: true,
              ...proofPayload,
            },
          });

          if (fnErr) {
            let detail = fnErr.message || 'Registration failed.';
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

      setSubmitted(true);
    } catch (err) {
      feedback.error({ title: 'Registration Failed', message: err.message || 'Failed to submit teacher registration.' });
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <div className="min-h-screen bg-ui-bg font-nunito flex items-center justify-center p-4 sm:p-6">
      <div className="max-w-lg w-full bg-white rounded-3xl border border-ui-border shadow-md p-6 sm:p-8 space-y-5">
        <div className="flex items-center gap-3">
          <PineappleLogo size={40} />
          <div>
            <h1 className="font-fraunces text-xl font-bold text-ui-ink m-0">
              Teacher Registration
            </h1>
            <p className="text-xs text-ui-ink-secondary m-0">
              Manolo Fortich MSWDO • Day Care Worker Application
            </p>
          </div>
        </div>

        {submitted ? (
          <div className="space-y-4 text-center py-4">
            <div className="w-12 h-12 rounded-2xl bg-emerald-100 text-emerald-800 flex items-center justify-center mx-auto">
              <Icon name="check-circle" size={24} />
            </div>
            <h2 className="font-fraunces text-lg font-bold text-ui-ink m-0">
              Application Submitted
            </h2>
            <p className="text-sm text-ui-ink-secondary m-0 leading-relaxed">
              Your account is currently <strong>pending MSWDO Administrator approval</strong>. You can sign in anytime to check your application status.
            </p>
            <Link
              to="/login"
              className="inline-flex items-center justify-center px-5 py-2.5 rounded-xl bg-brand-forest text-white font-bold text-sm no-underline hover:opacity-95"
            >
              Return to Sign In
            </Link>
          </div>
        ) : (
          <form onSubmit={handleSubmit} className="space-y-3.5">
            {error && (
              <div
                role="alert"
                className="p-3 rounded-xl bg-rose-50 border border-rose-200 text-rose-800 text-xs font-semibold"
              >
                {error}
              </div>
            )}

            <div>
              <label htmlFor="t-fullname" className="block text-xs font-bold text-ui-ink mb-1">
                Full Name *
              </label>
              <input
                id="t-fullname"
                type="text"
                required
                value={fullName}
                onChange={(e) => setFullName(e.target.value)}
                placeholder="e.g. Maria Clara Santos"
                className="w-full px-3 py-2.5 rounded-xl border border-ui-border text-sm outline-none focus:border-brand-forest"
              />
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div>
                <label htmlFor="t-identifier" className="block text-xs font-bold text-ui-ink mb-1">
                  Email or Mobile Number (Login ID) *
                </label>
                <input
                  id="t-identifier"
                  type="text"
                  required
                  value={identifier}
                  onChange={(e) => setIdentifier(e.target.value)}
                  placeholder="09171234567 or email"
                  className="w-full px-3 py-2.5 rounded-xl border border-ui-border text-sm outline-none focus:border-brand-forest"
                />
              </div>
              <div>
                <label htmlFor="t-contact" className="block text-xs font-bold text-ui-ink mb-1">
                  Contact Number
                </label>
                <input
                  id="t-contact"
                  type="text"
                  value={contactNumber}
                  onChange={(e) => setContactNumber(e.target.value)}
                  placeholder="0917-123-4567"
                  className="w-full px-3 py-2.5 rounded-xl border border-ui-border text-sm outline-none focus:border-brand-forest"
                />
              </div>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div>
                <label htmlFor="t-cdc" className="block text-xs font-bold text-ui-ink mb-1">
                  Day Care Center / Learning Center *
                </label>
                <select
                  id="t-cdc"
                  required
                  value={cdcId}
                  onChange={(e) => setCdcId(e.target.value)}
                  disabled={loadingCdcs}
                  className="w-full px-3 py-2.5 rounded-xl border border-ui-border text-sm bg-white outline-none focus:border-brand-forest"
                >
                  <option value="">{loadingCdcs ? 'Loading centers...' : 'Select center'}</option>
                  {cdcs.map((c) => (
                    <option key={c.id} value={c.id}>
                      {c.barangay_name} — {c.name} ({c.center_type})
                    </option>
                  ))}
                </select>
              </div>

              <div>
                <label htmlFor="t-position" className="block text-xs font-bold text-ui-ink mb-1">
                  Position *
                </label>
                <select
                  id="t-position"
                  value={positionTitle}
                  onChange={(e) => setPositionTitle(e.target.value)}
                  className="w-full px-3 py-2.5 rounded-xl border border-ui-border text-sm bg-white outline-none focus:border-brand-forest"
                >
                  <option value="Child Development Worker">Child Development Worker (CDW)</option>
                  <option value="Child Development Teacher">Child Development Teacher (CDT)</option>
                  <option value="Teacher Aide">Teacher Aide</option>
                </select>
              </div>
            </div>

            <div>
              <label htmlFor="t-proof" className="block text-xs font-bold text-ui-ink mb-1">
                Proof of Appointment (Optional — PDF or Image, max 5 MB)
              </label>
              <input
                id="t-proof"
                type="file"
                accept=".pdf,image/*"
                onChange={(e) => setProofFile(e.target.files?.[0] || null)}
                className="w-full text-xs text-ui-ink-secondary file:mr-3 file:py-1.5 file:px-3 file:rounded-lg file:border file:border-ui-border file:bg-ui-surface-subtle file:text-xs file:font-semibold"
              />
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div>
                <label htmlFor="t-password" className="block text-xs font-bold text-ui-ink mb-1">
                  Your Password *
                </label>
                <input
                  id="t-password"
                  type="password"
                  required
                  minLength={PASSWORD_MIN_LENGTH}
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                  placeholder="Create a strong password"
                  className="w-full px-3 py-2.5 rounded-xl border border-ui-border text-sm outline-none focus:border-brand-forest"
                />
              </div>
              <div>
                <label htmlFor="t-confirm" className="block text-xs font-bold text-ui-ink mb-1">
                  Confirm Password *
                </label>
                <input
                  id="t-confirm"
                  type="password"
                  required
                  value={confirmPassword}
                  onChange={(e) => setConfirmPassword(e.target.value)}
                  placeholder="Re-enter password"
                  className="w-full px-3 py-2.5 rounded-xl border border-ui-border text-sm outline-none focus:border-brand-forest"
                />
              </div>
            </div>

            <PasswordStrengthMeter
              password={password}
              identifiers={[identifier, fullName, contactNumber]}
            />

            <label className="flex items-start gap-2 text-xs text-ui-ink-secondary cursor-pointer pt-1">
              <input
                type="checkbox"
                checked={privacyConsent}
                onChange={(e) => setPrivacyConsent(e.target.checked)}
                className="mt-0.5 rounded border-ui-border text-brand-forest"
              />
              <span>
                I consent to the processing of my application details by the Manolo Fortich MSWDO for educator accreditation under the Data Privacy Act of 2012, and (if I verify a notification email) to sharing my email address, first name, role, and CDC name with Brevo solely for official alerts (unsubscribe anytime).
              </span>
            </label>

            <button
              type="submit"
              disabled={submitting}
              className="w-full py-3 rounded-xl bg-brand-forest text-white font-bold text-sm cursor-pointer border-none disabled:opacity-50"
            >
              {submitting ? 'Submitting Application...' : 'Submit Teacher Application'}
            </button>

            <div className="text-center text-xs text-ui-ink-secondary pt-1">
              Already have an account?{' '}
              <Link to="/login" className="font-bold text-brand-forest hover:underline">
                Sign In
              </Link>
            </div>
          </form>
        )}
        <div className="pt-3 border-t border-ui-border">
          <AppIdentityFooter variant="light" />
        </div>
      </div>
    </div>
  );
}
