import React, { useState } from 'react';
import { CheckCircle2, Clock, Plus, Trash2, Edit3, XCircle } from 'lucide-react';
import { supabase } from '../lib/supabaseClient.js';
import { verifyTeacherRegistrationCode, normalizeRegistrationCode } from '../lib/learnersService.js';
import { getChildDisplayName } from '../lib/childNameHelper.js';
import {
  computeChildAge,
  formatAgeLongLabel,
  formatBirthdateDisplay,
  MIN_CHILD_BIRTHDATE,
  getTodayLocalIso,
} from '../lib/age.js';
import { feedback } from './ui/FeedbackProvider.jsx';

export default function ParentOnboarding({ linkedChildren = [], onRefreshChildren }) {
  const [code, setCode] = useState('');
  const [verifiedTeacher, setVerifiedTeacher] = useState(null);
  const [verifying, setVerifying] = useState(false);

  const [childrenList, setChildrenList] = useState([
    { full_name: '', birth_date: '', note: '' },
  ]);
  const [submitting, setSubmitting] = useState(false);
  const [editingId, setEditingId] = useState(null);
  const [editingName, setEditingName] = useState('');

  const todayIso = getTodayLocalIso();
  const pendingChildren = linkedChildren.filter((c) => c.approval_status === 'pending');
  const rejectedChildren = linkedChildren.filter((c) => c.approval_status === 'rejected');

  async function handleVerifyCode(e) {
    e.preventDefault();
    const clean = normalizeRegistrationCode(code);
    if (!clean) {
      feedback.error({ title: 'Missing Code', message: 'Please enter your teacher’s registration code.' });
      return;
    }
    setVerifying(true);
    try {
      const res = await verifyTeacherRegistrationCode(clean);
      if (!res.valid) {
        setVerifiedTeacher(null);
        feedback.error({ title: 'Code Not Verified', message: res.message });
        return;
      }
      setVerifiedTeacher(res);
    } finally {
      setVerifying(false);
    }
  }

  function addChildRow() {
    setChildrenList((prev) => [...prev, { full_name: '', birth_date: '', note: '' }]);
  }

  function removeChildRow(idx) {
    setChildrenList((prev) => prev.filter((_, i) => i !== idx));
  }

  function updateChildRow(idx, field, value) {
    setChildrenList((prev) => prev.map((row, i) => (i === idx ? { ...row, [field]: value } : row)));
  }

  async function handleSubmitLink(e) {
    e.preventDefault();
    if (!verifiedTeacher?.code) return;
    const validChildren = childrenList.filter((c) => c.full_name.trim().length > 0);
    if (validChildren.length === 0) {
      feedback.error({ title: 'Add a Child', message: 'Please enter at least one child’s full name.' });
      return;
    }

    for (const child of validChildren) {
      const childLabel = child.full_name.trim();
      const ageInfo = computeChildAge(child.birth_date);
      if (!ageInfo.valid) {
        feedback.error({
          title: 'Child Birthdate Needed',
          message: `Please enter a valid birthdate for ${childLabel}. ${ageInfo.eligibilityMessage}`,
        });
        return;
      }
      if (!ageInfo.inPreKRange) {
        feedback.error({
          title: 'Pre-K Age Eligibility Notice',
          message: `${childLabel}: ${ageInfo.eligibilityMessage}`,
        });
        return;
      }
    }

    setSubmitting(true);
    try {
      await feedback.withLoader(async () => {
        const { error } = await supabase.rpc('link_parent_children_with_code', {
          p_registration_code: verifiedTeacher.code,
          p_children: validChildren.map((c) => ({
            full_name: c.full_name.trim(),
            birth_date: c.birth_date,
          })),
        });
        if (error) throw error;
        setVerifiedTeacher(null);
        setCode('');
        setChildrenList([{ full_name: '', birth_date: '', note: '' }]);
        if (onRefreshChildren) await onRefreshChildren();
      }, 'Sending link request...');
    } catch (err) {
      feedback.error({
        title: 'Link Request Failed',
        message: err?.message || 'Could not submit your link request. Please try again.',
      });
    } finally {
      setSubmitting(false);
    }
  }

  async function handleSaveEdit(studentId) {
    if (!editingName.trim()) return;
    try {
      const { error } = await supabase.rpc('update_pending_child_name', {
        p_student_id: studentId,
        p_full_name: editingName.trim(),
      });
      if (error) throw error;
      setEditingId(null);
      setEditingName('');
      if (onRefreshChildren) await onRefreshChildren();
    } catch (err) {
      feedback.error({ title: 'Update Failed', message: err?.message || 'Could not update child name.' });
    }
  }

  async function handleCancelRequest(studentId) {
    try {
      const { error } = await supabase.rpc('cancel_pending_child_link', { p_student_id: studentId });
      if (error) throw error;
      if (onRefreshChildren) await onRefreshChildren();
    } catch (err) {
      feedback.error({ title: 'Cancel Failed', message: err?.message || 'Could not cancel request.' });
    }
  }

  return (
    <div className="max-w-2xl mx-auto space-y-6">
      <div className="bg-white rounded-2xl border border-[#ECE7F4] p-6 shadow-sm">
        <h2 className="font-baloo text-2xl font-black text-[#1E1B4B]">Connect to your child&apos;s teacher</h2>
        <p className="text-sm text-[#5B5478] mt-1">
          Enter the registration code given by your Day Care Teacher, then add your child&apos;s details.
        </p>

        {/* Step 1: Verify Code */}
        <form onSubmit={handleVerifyCode} className="mt-5 flex flex-col sm:flex-row gap-2">
          <label htmlFor="parent-teacher-reg-code" className="sr-only">
            Teacher Registration Code
          </label>
          <input
            id="parent-teacher-reg-code"
            type="text"
            value={code}
            onChange={(e) => setCode(e.target.value.toUpperCase())}
            placeholder="Enter Teacher Registration Code"
            className="flex-1 min-h-[44px] rounded-xl border border-[#DCD6E8] px-3.5 py-2.5 text-sm uppercase tracking-wider focus:outline-none focus:ring-2 focus:ring-[#7C3AED]"
          />
          <button
            type="submit"
            disabled={verifying}
            className="min-h-[44px] px-5 py-2.5 rounded-xl bg-[#7C3AED] text-white font-bold text-sm hover:bg-[#6D28D9] disabled:opacity-60 cursor-pointer"
          >
            {verifying ? 'Checking...' : 'Verify Code'}
          </button>
        </form>

        {verifiedTeacher && (
          <div className="mt-4 rounded-xl border border-emerald-200 bg-emerald-50 p-4 flex items-start gap-3">
            <CheckCircle2 className="w-5 h-5 text-emerald-600 shrink-0 mt-0.5" />
            <div className="text-sm text-emerald-950">
              <div className="font-bold">Teacher: {verifiedTeacher.teacherName}</div>
              <div>
                {verifiedTeacher.cdcName} — Barangay {verifiedTeacher.barangay}
              </div>
            </div>
          </div>
        )}

        {/* Step 2 & 3: Add Children */}
        {verifiedTeacher && (
          <form onSubmit={handleSubmitLink} className="mt-6 space-y-4 pt-5 border-t border-[#ECE7F4]">
            <div className="flex items-center justify-between">
              <h3 className="font-bold text-sm text-[#1E1B4B]">Child Details</h3>
              <button
                type="button"
                onClick={addChildRow}
                className="min-h-[38px] inline-flex items-center gap-1 text-xs font-bold text-[#7C3AED] hover:underline bg-transparent border-none cursor-pointer"
              >
                <Plus className="w-4 h-4" /> Add another child
              </button>
            </div>

            {childrenList.map((child, idx) => {
              const nameInputId = `parent-child-name-${idx}`;
              const bdateInputId = `parent-child-bdate-${idx}`;
              const ageInfo = child.birth_date ? computeChildAge(child.birth_date) : null;
              return (
                <div key={idx} className="p-4 rounded-xl border border-[#ECE7F4] bg-[#FAF8FE] space-y-3">
                  <div className="flex items-center justify-between">
                    <span className="text-xs font-bold text-[#5B5478]">Child #{idx + 1}</span>
                    {childrenList.length > 1 && (
                      <button
                        type="button"
                        onClick={() => removeChildRow(idx)}
                        className="text-xs text-rose-600 inline-flex items-center gap-1 bg-transparent border-none cursor-pointer"
                      >
                        <Trash2 className="w-3.5 h-3.5" /> Remove
                      </button>
                    )}
                  </div>
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                    <div>
                      <label htmlFor={nameInputId} className="block text-xs font-bold text-[#1E1B4B] mb-1">
                        Child&apos;s Full Name *
                      </label>
                      <input
                        id={nameInputId}
                        type="text"
                        required
                        value={child.full_name}
                        onChange={(e) => updateChildRow(idx, 'full_name', e.target.value)}
                        placeholder="e.g. Lucas Dela Cruz"
                        className="w-full min-h-[44px] rounded-xl border border-[#DCD6E8] bg-white px-3 py-2 text-sm"
                      />
                    </div>
                    <div>
                      <label htmlFor={bdateInputId} className="block text-xs font-bold text-[#1E1B4B] mb-1">
                        Child&apos;s Birthdate *
                      </label>
                      <input
                        id={bdateInputId}
                        type="date"
                        required
                        min={MIN_CHILD_BIRTHDATE}
                        max={todayIso}
                        value={child.birth_date}
                        onChange={(e) => updateChildRow(idx, 'birth_date', e.target.value)}
                        className="w-full min-h-[44px] rounded-xl border border-[#DCD6E8] bg-white px-3 py-2 text-sm"
                      />
                    </div>
                  </div>

                  {/* Read-only live computed age preview */}
                  <div className="flex flex-wrap items-center justify-between gap-2 text-xs px-3 py-2 rounded-xl bg-white border border-[#ECE7F4]">
                    <span className="text-[#5B5478] font-semibold">Current Age (calculated):</span>
                    <span
                      className={`font-bold ${
                        !child.birth_date
                          ? 'text-slate-400'
                          : ageInfo?.valid && ageInfo?.inPreKRange
                            ? 'text-[#1E3F2B]'
                            : 'text-rose-700'
                      }`}
                    >
                      {child.birth_date ? formatAgeLongLabel(child.birth_date) : 'Select birthdate above'}
                    </span>
                  </div>

                  {child.birth_date && ageInfo && (!ageInfo.valid || !ageInfo.inPreKRange) && (
                    <div
                      role="alert"
                      className="p-3 rounded-xl bg-rose-50 border border-rose-200 text-xs text-rose-800 font-semibold"
                    >
                      {ageInfo.eligibilityMessage}
                    </div>
                  )}
                </div>
              );
            })}

            <button
              type="submit"
              disabled={submitting}
              className="w-full min-h-[44px] py-3 rounded-xl bg-[#7C3AED] text-white font-bold text-sm hover:bg-[#6D28D9] disabled:opacity-60 cursor-pointer"
            >
              {submitting ? 'Submitting...' : 'Submit Link Request'}
            </button>
          </form>
        )}
      </div>

      {/* Pending Requests */}
      {pendingChildren.length > 0 && (
        <div className="bg-white rounded-2xl border border-amber-200 p-6 shadow-sm space-y-4">
          <div className="flex items-center justify-between gap-2 flex-wrap">
            <div className="flex items-center gap-2 text-amber-800">
              <Clock className="w-5 h-5" />
              <h3 className="font-baloo text-lg font-bold">Waiting for your teacher to confirm</h3>
            </div>
            {onRefreshChildren && (
              <button
                type="button"
                onClick={onRefreshChildren}
                className="px-3 py-1.5 rounded-lg border border-amber-300 bg-amber-50 text-xs font-bold text-amber-900 hover:bg-amber-100 cursor-pointer"
              >
                Refresh Status
              </button>
            )}
          </div>
          <div className="space-y-3">
            {pendingChildren.map((child) => (
              <div
                key={child.id}
                className="flex flex-wrap items-center justify-between gap-3 p-3 rounded-xl border border-[#ECE7F4] bg-[#FAF8FE]"
              >
                {editingId === child.id ? (
                  <div className="flex items-center gap-2 flex-1">
                    <input
                      type="text"
                      value={editingName}
                      onChange={(e) => setEditingName(e.target.value)}
                      className="flex-1 rounded-lg border border-[#DCD6E8] px-2.5 py-1.5 text-sm"
                    />
                    <button
                      type="button"
                      onClick={() => handleSaveEdit(child.id)}
                      className="px-3 py-1.5 rounded-lg bg-[#7C3AED] text-white text-xs font-bold cursor-pointer"
                    >
                      Save
                    </button>
                  </div>
                ) : (
                  <div>
                    <div className="font-bold text-sm text-[#1E1B4B]">{getChildDisplayName(child)}</div>
                    <div className="text-[11px] text-[#5B5478]">
                      Age: {formatAgeLongLabel(child.birthdate)} ({formatBirthdateDisplay(child.birthdate)})
                    </div>
                    <div className="text-xs text-amber-700 font-semibold">
                      Waiting for your teacher to confirm {getChildDisplayName(child)}
                    </div>
                  </div>
                )}

                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    onClick={() => {
                      setEditingId(child.id);
                      setEditingName(getChildDisplayName(child));
                    }}
                    className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg border border-[#DCD6E8] bg-white text-xs font-semibold text-[#231F4A] cursor-pointer"
                  >
                    <Edit3 className="w-3.5 h-3.5" /> Edit
                  </button>
                  <button
                    type="button"
                    onClick={() => handleCancelRequest(child.id)}
                    className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg border border-rose-200 bg-rose-50 text-xs font-semibold text-rose-700 cursor-pointer"
                  >
                    <XCircle className="w-3.5 h-3.5" /> Cancel
                  </button>
                </div>
              </div>
            ))}
          </div>
          <p className="text-xs text-[#5B5478]">
            Need help? Contact your Day Care Teacher or the Manolo Fortich MSWDO office.
          </p>
        </div>
      )}

      {/* Rejected Requests */}
      {rejectedChildren.length > 0 && (
        <div className="bg-white rounded-2xl border border-rose-200 p-6 shadow-sm space-y-3">
          <h3 className="font-baloo text-lg font-bold text-rose-800">Link Request Not Confirmed</h3>
          {rejectedChildren.map((child) => (
            <div key={child.id} className="p-3 rounded-xl border border-rose-100 bg-rose-50 text-xs text-rose-900">
              <span className="font-bold">{getChildDisplayName(child)}:</span>{' '}
              {child.rejection_reason || 'Your teacher did not confirm this request. Please verify the code and submit again above.'}
            </div>
          ))}
        </div>
      )}
    </div>
  );
}
