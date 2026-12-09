import { useState, useEffect, useCallback } from 'react';
import { supabase } from '../lib/supabaseClient';
import { feedback } from './ui/index.js';
import Icon from './Icons.jsx';

const PARENT_CATEGORY_LABELS = [
  {
    key: 'class_updates',
    label: 'Class Activities, Topics & Materials',
    desc: 'Receive an email when a teacher posts a new activity, topic, or learning material in your enrolled class.',
  },
  {
    key: 'announcements',
    label: 'Announcements',
    desc: 'Receive class and MSWDO announcements.',
  },
  {
    key: 'submissions_and_approvals',
    label: 'Submissions, Enrollments & Account Approvals',
    desc: 'Receive updates when work is reviewed, enrollments are decided, or teacher/parent approvals change.',
  },
];

const TEACHER_CATEGORY_LABELS = [
  {
    key: 'class_updates',
    label: 'Class & Curriculum Updates',
    desc: 'Receive email updates about curriculum guides or class activity changes.',
  },
  {
    key: 'announcements',
    label: 'MSWDO & Center Announcements',
    desc: 'Receive official MSWDO and Child Development Center announcements.',
  },
  {
    key: 'submissions_and_approvals',
    label: 'Parent Requests, Submissions & Approvals',
    desc: 'Receive an email when a parent requests to link a child, submits learner work, or your account status changes.',
  },
];

async function parseFnError(error, data, fallback) {
  if (data?.error) return data.error;
  if (error) {
    try {
      if (error.context && typeof error.context.json === 'function') {
        const j = await error.context.json();
        if (j?.error) return j.error;
      }
    } catch {}
    return error.message || fallback;
  }
  return fallback;
}

export default function NotificationEmailSettings({ userId, role = 'parent' }) {
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [emailInput, setEmailInput] = useState('');
  const [savedEmail, setSavedEmail] = useState('');
  const [verifiedAt, setVerifiedAt] = useState(null);
  const [unsubscribedAt, setUnsubscribedAt] = useState(null);
  const [deliveryStatus, setDeliveryStatus] = useState('active');
  const [deliveryReason, setDeliveryReason] = useState('');
  const [prefs, setPrefs] = useState({
    class_updates: true,
    announcements: true,
    submissions_and_approvals: true,
  });
  const [verifyUrlFallback, setVerifyUrlFallback] = useState('');

  const loadSettings = useCallback(async () => {
    if (!userId) return;
    setLoading(true);
    try {
      const { data } = await supabase
        .from('user_notification_settings')
        .select('notification_email, email_verified_at, prefs, unsubscribed_all_at, delivery_status, delivery_status_reason')
        .eq('user_id', userId)
        .maybeSingle();

      if (data) {
        setEmailInput(data.notification_email || '');
        setSavedEmail(data.notification_email || '');
        setVerifiedAt(data.email_verified_at || null);
        setUnsubscribedAt(data.unsubscribed_all_at || null);
        setDeliveryStatus(data.delivery_status || 'active');
        setDeliveryReason(data.delivery_status_reason || '');
        setPrefs({
          class_updates: data.prefs?.class_updates ?? true,
          announcements: data.prefs?.announcements ?? true,
          submissions_and_approvals: data.prefs?.submissions_and_approvals ?? true,
        });
      }
    } finally {
      setLoading(false);
    }
  }, [userId]);

  useEffect(() => {
    loadSettings();
  }, [loadSettings]);

  async function handleSaveEmail(e) {
    e.preventDefault();
    setSaving(true);
    setVerifyUrlFallback('');
    try {
      const { data, error } = await supabase.functions.invoke('notification-email-preferences', {
        body: {
          action: 'set_email',
          notification_email: emailInput.trim(),
          origin: window.location.origin,
        },
      });
      if (error || data?.error) {
        throw new Error(await parseFnError(error, data, 'Failed to save notification email.'));
      }
      await loadSettings();
      if (data?.cleared) {
        feedback.success({ title: 'Notification Email Cleared', message: 'You will only receive in-app notifications.' });
      } else if (data?.emailSent) {
        feedback.success({
          title: 'Verification Email Sent',
          message: 'Please check your inbox and click the verification link before email alerts start.',
        });
      } else {
        if (data?.verifyUrl) setVerifyUrlFallback(data.verifyUrl);
        feedback.info({
          title: 'Verification Link Ready',
          message: 'Email sending is not yet configured on the server. Use the verification link shown below to verify your email.',
        });
      }
    } catch (err) {
      feedback.error({ title: 'Could Not Save Email', message: err.message });
    } finally {
      setSaving(false);
    }
  }

  async function handleTogglePref(key) {
    if (!verifiedAt) return;
    const nextPrefs = { ...prefs, [key]: !prefs[key] };
    setPrefs(nextPrefs);
    try {
      const { data, error } = await supabase.functions.invoke('notification-email-preferences', {
        body: { action: 'update_prefs', prefs: nextPrefs },
      });
      if (error || data?.error) {
        throw new Error(await parseFnError(error, data, 'Failed to update preferences.'));
      }
      setUnsubscribedAt(null);
    } catch (err) {
      setPrefs(prefs);
      feedback.error({ title: 'Update Failed', message: err.message });
    }
  }

  if (loading) {
    return <div className="p-4 text-xs text-ui-ink-muted">Loading notification email settings...</div>;
  }

  const isVerified = Boolean(verifiedAt);
  const isTeacher = role === 'teacher';
  const categoryLabels = isTeacher ? TEACHER_CATEGORY_LABELS : PARENT_CATEGORY_LABELS;
  const trimmedInput = emailInput.trim();
  const canClearSavedEmail = Boolean(savedEmail) && !trimmedInput;
  const submitDisabled = saving || (!trimmedInput && !canClearSavedEmail);

  return (
    <div className="bg-white rounded-2xl border border-ui-border p-5 space-y-4">
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div>
          <h4 className="font-fraunces text-base font-bold text-ui-ink m-0 flex items-center gap-2">
            <Icon name="mail" size={16} />
            <span>Notification Email &amp; Preferences</span>
          </h4>
          <p className="text-xs text-ui-ink-muted m-0 mt-1">
            Optional and separate from your login. Phone-based logins (<code>@earlylearn.ph</code>) cannot receive email. Without a verified notification email, you will still receive in-app bell notifications.
          </p>
        </div>
        <span
          className={`px-2.5 py-1 rounded-full text-[11px] font-bold ${
            isVerified
              ? 'bg-emerald-50 text-emerald-800 border border-emerald-200'
              : 'bg-amber-50 text-amber-900 border border-amber-200'
          }`}
        >
          {isVerified ? 'Verified' : emailInput ? 'Pending Verification' : 'Not Set'}
        </span>
      </div>

      <form onSubmit={handleSaveEmail} className="flex flex-col sm:flex-row gap-2">
        <input
          type="email"
          value={emailInput}
          onChange={(e) => setEmailInput(e.target.value)}
          placeholder="Optional real email (e.g. name@gmail.com)"
          className="flex-1 px-3 py-2 rounded-xl border border-ui-border text-xs bg-white"
        />
        <button
          type="submit"
          disabled={submitDisabled}
          className="px-4 py-2 rounded-xl bg-brand-forest text-white text-xs font-bold border-none cursor-pointer disabled:opacity-50"
        >
          {saving ? 'Saving...' : canClearSavedEmail ? 'Clear Email' : 'Save & Send Verification'}
        </button>
      </form>

      {verifyUrlFallback && (
        <div className="p-3 rounded-xl bg-amber-50 border border-amber-200 text-xs text-amber-900 space-y-1">
          <div className="font-bold">Verification Link (shown because server email is not configured):</div>
          <a href={verifyUrlFallback} className="underline break-all font-mono text-[11px]">
            {verifyUrlFallback}
          </a>
        </div>
      )}

      {deliveryStatus && deliveryStatus !== 'active' && (
        <div className="p-3 rounded-xl bg-rose-50 border border-rose-200 text-xs text-rose-900">
          <strong>Email delivery paused ({deliveryStatus.replace('_', ' ')}):</strong>{' '}
          {deliveryReason || 'Emails to this address were stopped.'} Save and verify a working email address above to resume email alerts.
        </div>
      )}

      {unsubscribedAt && deliveryStatus === 'active' && (
        <div className="p-2.5 rounded-xl bg-slate-50 border border-slate-200 text-xs text-slate-700">
          You previously unsubscribed from all email notifications. Toggle any category below to re-enable email alerts.
        </div>
      )}

      <div className="space-y-2 pt-2 border-t border-ui-border">
        <div className="text-xs font-bold text-ui-ink">
          Email Categories {isVerified ? '' : '(Verify your email above to enable)'}
        </div>
        {categoryLabels.map((cat) => (
          <label
            key={cat.key}
            className={`flex items-start gap-2.5 p-2.5 rounded-xl border border-ui-border ${
              isVerified ? 'cursor-pointer hover:bg-ui-surface-subtle' : 'opacity-50 cursor-not-allowed'
            }`}
          >
            <input
              type="checkbox"
              disabled={!isVerified}
              checked={isVerified ? Boolean(prefs[cat.key]) : false}
              onChange={() => handleTogglePref(cat.key)}
              className="mt-0.5"
            />
            <div>
              <div className="text-xs font-semibold text-ui-ink">{cat.label}</div>
              <div className="text-[11px] text-ui-ink-muted">{cat.desc}</div>
            </div>
          </label>
        ))}
      </div>

      <p className="text-[11px] text-ui-ink-muted m-0 leading-relaxed">
        <strong>Privacy Notice:</strong> Verified email notifications are delivered via <strong>Brevo</strong>. Only your email address, first name, role, and class/CDC name are shared with Brevo — never {isTeacher ? "learners' names" : "your child's name"}, evaluation scores, feedback text, or health details. Every email includes a one-click unsubscribe link.
      </p>
    </div>
  );
}
