import { useState } from 'react';
import {
  submitChildActivityWithFile,
  getSignedPrivateFileUrl,
  formatFriendlyProgressError,
} from '../../lib/progressFlowService.js';
import { validateActivityFile } from '../../lib/mediaStorage.js';
import { feedback, Loader } from '../ui/index.js';

const RETURNED_STATUSES = new Set(['redo_requested', 'returned', 'needs_revision']);

export default function ParentAssignedActivitiesList({
  studentId,
  childName = 'your child',
  assignedActivities = [],
  loading = false,
  onSubmitted,
  onPreviewFile,
}) {
  const [activeAssignment, setActiveAssignment] = useState(null);
  const [note, setNote] = useState('');
  const [file, setFile] = useState(null);
  const [submitting, setSubmitting] = useState(false);
  const [errorMsg, setErrorMsg] = useState('');

  const openModal = (asg) => {
    setActiveAssignment(asg);
    setNote(asg.submission?.notes || '');
    setFile(null);
    setErrorMsg('');
  };

  const handleOpenResource = async (rawUrl, meta = {}) => {
    if (!rawUrl) return;
    if (typeof onPreviewFile === 'function') {
      onPreviewFile({
        title: meta.title || 'Attached File',
        note: meta.note || '',
        fileUrl: rawUrl,
        fileName: meta.fileName || meta.title || 'Attached File',
        fileType: meta.mimeType || '',
        fileSize: meta.fileSize || '',
        checked: Boolean(meta.checked),
      });
      return;
    }
    try {
      const signed = await getSignedPrivateFileUrl(rawUrl);
      if (signed) {
        window.open(signed, '_blank', 'noopener,noreferrer');
      } else {
        feedback.error('Could not open attached lesson file.');
      }
    } catch (err) {
      feedback.error(formatFriendlyProgressError(err, 'Could not open lesson file.'));
    }
  };

  const handleSubmit = async (e) => {
    e.preventDefault();
    if (!activeAssignment || !studentId || submitting) return;
    setErrorMsg('');

    const currentStatus = activeAssignment.submission?.status;
    if (currentStatus && !RETURNED_STATUSES.has(currentStatus)) {
      const lockedMsg = 'This activity has already been submitted and cannot be changed unless your teacher returns it.';
      setErrorMsg(lockedMsg);
      feedback.error(lockedMsg);
      return;
    }

    if (!file) {
      const missingMsg = 'Please attach a photo, video, or activity file before submitting.';
      setErrorMsg(missingMsg);
      feedback.error(missingMsg);
      return;
    }

    const v = validateActivityFile(file);
    if (!v.valid) {
      setErrorMsg(v.error);
      feedback.error(v.error);
      return;
    }

    setSubmitting(true);
    try {
      await submitChildActivityWithFile({
        assignmentId: activeAssignment.id,
        studentId,
        notes: note.trim(),
        file,
      });
      setActiveAssignment(null);
      setNote('');
      setFile(null);
      feedback.success(`Submitted ${activeAssignment.title} for teacher review.`);
      await onSubmitted?.();
    } catch (err) {
      const friendly = formatFriendlyProgressError(err, 'Could not submit activity.');
      setErrorMsg(friendly);
      feedback.error(friendly);
    } finally {
      setSubmitting(false);
    }
  };

  if (loading && assignedActivities.length === 0) {
    return (
      <div className="p-4">
        <Loader label="Loading weekly class activities..." />
      </div>
    );
  }

  if (assignedActivities.length === 0) {
    return null;
  }

  return (
    <div className="space-y-3 mb-4">
      <div className="text-xs font-extrabold text-[#1E3F2B] uppercase tracking-wider">
        Assigned Weekly Curriculum Activities ({assignedActivities.length})
      </div>

      {assignedActivities.map((asg) => {
        const sub = asg.submission || null;
        const status = sub?.status || 'not_started';
        const skills = (asg.topics?.topic_skills || []).filter((s) => !s.archived_at);
        const primaryFile = (sub?.submission_files || [])[0] || null;

        return (
          <div
            key={asg.id}
            className="p-4 rounded-[22px] bg-[#FAF5EC] border border-[#E5DCC9] flex flex-col sm:flex-row sm:items-center justify-between gap-3.5"
          >
            <div className="min-w-0 space-y-1">
              <div className="flex flex-wrap items-center gap-1.5 text-[11px] font-bold">
                {asg.quarter && (
                  <span className="px-2 py-0.5 rounded-full bg-white border border-[#E5DCC9] text-[#1E3F2B]">
                    Quarter {asg.quarter}
                  </span>
                )}
                {asg.week_label && (
                  <span className="px-2 py-0.5 rounded-full bg-white border border-[#E5DCC9] text-slate-700">
                    {asg.week_label}
                  </span>
                )}
                {status === 'checked' && (
                  <span className="px-2.5 py-0.5 rounded-full bg-emerald-100 text-emerald-800 border border-emerald-300 font-black">
                    ✓ Checked
                  </span>
                )}
                {status === 'submitted' && (
                  <span className="px-2.5 py-0.5 rounded-full bg-purple-100 text-[#5B3EBD] border border-purple-200 font-black">
                    Submitted
                  </span>
                )}
                {status === 'redo_requested' && (
                  <span className="px-2.5 py-0.5 rounded-full bg-rose-100 text-rose-800 border border-rose-300 font-black">
                    Redo Requested
                  </span>
                )}
                {status === 'not_started' && (
                  <span className="px-2.5 py-0.5 rounded-full bg-amber-50 text-amber-900 border border-amber-200 font-black">
                    Not Started
                  </span>
                )}
              </div>

              <h4 className="font-baloo font-bold text-base text-[#1E3F2B] m-0">
                {asg.title || asg.topics?.title}
              </h4>

              {asg.instructions && (
                <p className="text-xs text-[#4A594C] m-0 line-clamp-2">{asg.instructions}</p>
              )}

              {skills.length > 0 && (
                <div className="text-[11px] text-slate-600">
                  Skills practiced: {skills.map((s) => s.title).join(' • ')}
                </div>
              )}

              {status === 'redo_requested' && sub?.redo_reason && (
                <div className="p-2.5 rounded-xl bg-rose-50 border border-rose-200 text-xs text-rose-900 font-semibold mt-1">
                  Teacher note: {sub.redo_reason}
                </div>
              )}

              {status === 'checked' && sub?.feedback && (
                <div className="p-2.5 rounded-xl bg-emerald-50 border border-emerald-200 text-xs text-emerald-900 font-semibold mt-1">
                  Teacher feedback: {sub.feedback}
                </div>
              )}
            </div>

            <div className="flex flex-wrap items-center gap-2 shrink-0">
              {(asg.materials?.content_url || asg.materials?.file_url) && (
                <button
                  type="button"
                  onClick={() =>
                    handleOpenResource(asg.materials.content_url || asg.materials.file_url, {
                      title: asg.materials.title || asg.title,
                      fileName: asg.materials.title || 'Lesson File',
                      mimeType: asg.materials.type || asg.materials.mime_type || '',
                    })
                  }
                  className="min-h-[44px] px-3.5 py-2 rounded-full bg-white hover:bg-slate-50 text-[#1E3F2B] border border-[#DCE6DB] font-bold text-xs cursor-pointer"
                >
                  View Lesson File
                </button>
              )}

              {primaryFile?.file_url && (
                <button
                  type="button"
                  onClick={() =>
                    handleOpenResource(primaryFile.file_url, {
                      title: asg.title || asg.topics?.title,
                      note: sub?.notes || '',
                      fileName: primaryFile.file_name || 'Submitted Work',
                      mimeType: primaryFile.mime_type || '',
                      checked: status === 'checked',
                    })
                  }
                  className="min-h-[44px] px-3.5 py-2 rounded-full bg-white hover:bg-purple-50 text-[#5B3EBD] border border-purple-200 font-bold text-xs cursor-pointer"
                >
                  My Upload
                </button>
              )}

              <button
                type="button"
                onClick={() => openModal(asg)}
                className={`min-h-[44px] px-4 py-2 rounded-full font-extrabold text-xs border-none cursor-pointer ${
                  RETURNED_STATUSES.has(status)
                    ? 'bg-rose-600 hover:bg-rose-700 text-white'
                    : status === 'checked' || status === 'submitted'
                      ? 'bg-[#E8F1E7] hover:bg-[#DCEBDD] text-[#1E3F2B]'
                      : 'bg-[#1E3F2B] hover:bg-[#163020] text-white'
                }`}
              >
                {RETURNED_STATUSES.has(status)
                  ? 'Resubmit Work →'
                  : status === 'submitted'
                    ? 'Submitted (View)'
                    : status === 'checked'
                      ? 'View Details'
                      : 'Submit Photo / Video →'}
              </button>
            </div>
          </div>
        );
      })}

      {activeAssignment && (
        <div
          className="fixed inset-0 bg-black/50 z-50 flex items-center justify-center p-4"
          role="dialog"
          aria-modal="true"
          aria-labelledby="parent-submit-modal-title"
        >
          <div className="bg-white rounded-3xl max-w-lg w-full p-5 sm:p-6 shadow-xl border border-[#E5DCC9] space-y-4 text-xs">
            <div className="flex items-start justify-between gap-2 border-b border-slate-100 pb-3">
              <div>
                <h3 id="parent-submit-modal-title" className="font-baloo text-lg font-extrabold text-[#1E3F2B] m-0">
                  {activeAssignment.title}
                </h3>
                <p className="text-xs text-slate-600 m-0 mt-0.5">
                  For {childName}
                  {activeAssignment.week_label ? ` • ${activeAssignment.week_label}` : ''}
                </p>
              </div>
              <button
                type="button"
                onClick={() => setActiveAssignment(null)}
                className="min-h-[38px] min-w-[38px] rounded-xl bg-slate-100 text-slate-700 font-bold border-none cursor-pointer"
                aria-label="Close activity modal"
              >
                ✕
              </button>
            </div>

            {activeAssignment.instructions && (
              <div className="p-3 rounded-2xl bg-[#FAF5EC] border border-[#E5DCC9] text-xs text-[#2D2A3E] leading-relaxed">
                <div className="font-extrabold text-[#1E3F2B] mb-0.5">What to do together:</div>
                {activeAssignment.instructions}
              </div>
            )}

            {activeAssignment.submission && !RETURNED_STATUSES.has(activeAssignment.submission.status) ? (
              <div className="space-y-3">
                {activeAssignment.submission.status === 'checked' ? (
                  <div className="p-3.5 rounded-2xl bg-emerald-50 border border-emerald-200 text-emerald-900">
                    <div className="font-extrabold">Checked by Teacher</div>
                    {activeAssignment.submission.feedback && (
                      <p className="mt-1 m-0">{activeAssignment.submission.feedback}</p>
                    )}
                  </div>
                ) : (
                  <div className="p-3.5 rounded-2xl bg-purple-50 border border-purple-200 text-[#3B267D]">
                    <div className="font-extrabold">Submitted • Waiting for Teacher Check</div>
                    <p className="mt-1 m-0">
                      This work is locked after submission. You can upload a new version if your teacher asks for a redo.
                    </p>
                    {activeAssignment.submission.notes && (
                      <p className="mt-2 m-0 text-xs text-slate-700">
                        Your note: &ldquo;{activeAssignment.submission.notes}&rdquo;
                      </p>
                    )}
                  </div>
                )}
                <div className="flex justify-end gap-2">
                  {(activeAssignment.submission.submission_files || [])[0]?.file_url && (
                    <button
                      type="button"
                      onClick={() => {
                        const f = activeAssignment.submission.submission_files[0];
                        handleOpenResource(f.file_url, {
                          title: activeAssignment.title || activeAssignment.topics?.title,
                          note: activeAssignment.submission?.notes || '',
                          fileName: f.file_name || 'Submitted Work',
                          mimeType: f.mime_type || '',
                          checked: activeAssignment.submission?.status === 'checked',
                        });
                      }}
                      className="min-h-[44px] px-4 py-2 rounded-full bg-[#EDE8F9] text-[#5B3EBD] font-bold border-none cursor-pointer"
                    >
                      View Uploaded File
                    </button>
                  )}
                  <button
                    type="button"
                    onClick={() => setActiveAssignment(null)}
                    className="min-h-[44px] px-5 py-2 rounded-full bg-[#1E3F2B] text-white font-bold border-none cursor-pointer"
                  >
                    Done
                  </button>
                </div>
              </div>
            ) : (
              <form onSubmit={handleSubmit} className="space-y-3.5">
                {RETURNED_STATUSES.has(activeAssignment.submission?.status) && activeAssignment.submission?.redo_reason && (
                  <div className="p-3 rounded-2xl bg-rose-50 border border-rose-200 text-rose-900 font-semibold">
                    Teacher requested a redo: {activeAssignment.submission.redo_reason}
                  </div>
                )}

                <div>
                  <label htmlFor="parent-activity-file" className="block font-bold text-slate-800 mb-1">
                    Upload Photo, Document, or Short Video * (Max 25 MB)
                  </label>
                  <input
                    id="parent-activity-file"
                    type="file"
                    required
                    accept="image/*,video/*,.pdf,.doc,.docx"
                    onChange={(e) => {
                      const chosen = e.target.files?.[0] || null;
                      setErrorMsg('');
                      if (chosen) {
                        const check = validateActivityFile(chosen);
                        if (!check.valid) {
                          setErrorMsg(check.error);
                          setFile(null);
                          return;
                        }
                      }
                      setFile(chosen);
                    }}
                    className="w-full text-xs text-slate-700 file:mr-3 file:py-2 file:px-4 file:rounded-full file:border-0 file:bg-[#FAF5EC] file:text-[#1E3F2B] file:font-bold"
                  />
                  {file && (
                    <p className="text-[11px] text-emerald-800 font-semibold m-0 mt-1">
                      Selected: {file.name}
                    </p>
                  )}
                </div>

                <div>
                  <label htmlFor="parent-activity-note" className="block font-bold text-slate-800 mb-1">
                    Short Note for Teacher (Optional)
                  </label>
                  <textarea
                    id="parent-activity-note"
                    rows={3}
                    value={note}
                    onChange={(e) => setNote(e.target.value)}
                    placeholder="Tell the teacher how your child did with this activity..."
                    className="w-full px-3 py-2 rounded-2xl border border-slate-300 text-xs"
                  />
                </div>

                <div aria-live="polite">
                  {errorMsg && (
                    <p role="alert" className="text-rose-700 font-bold m-0">
                      {errorMsg}
                    </p>
                  )}
                </div>

                <div className="flex justify-end gap-2 pt-2">
                  <button
                    type="button"
                    onClick={() => setActiveAssignment(null)}
                    className="min-h-[44px] px-4 py-2 rounded-full bg-slate-100 text-slate-700 font-bold border-none cursor-pointer"
                  >
                    Cancel
                  </button>
                  <button
                    type="submit"
                    disabled={submitting}
                    className="min-h-[44px] px-5 py-2 rounded-full bg-[#1E3F2B] text-white font-bold border-none cursor-pointer disabled:opacity-50"
                  >
                    {submitting ? 'Uploading...' : activeAssignment.submission ? 'Resubmit Activity' : 'Submit Activity'}
                  </button>
                </div>
              </form>
            )}
          </div>
        </div>
      )}
    </div>
  );
}
