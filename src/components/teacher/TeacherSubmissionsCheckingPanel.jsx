import { useState, useEffect, useMemo } from 'react';
import {
  SKILL_LEVELS,
  reviewSubmissionAndRateInDb,
  askSubmissionRedoInDb,
  getSignedPrivateFileUrl,
  formatFriendlyProgressError,
} from '../../lib/progressFlowService.js';
import { cleanStudentName } from '../../lib/learnersService.js';
import { isVideoItem, isImageItem } from '../../lib/mediaStorage.js';
import { feedback, Loader } from '../ui/index.js';
import Icon from '../Icons.jsx';

export default function TeacherSubmissionsCheckingPanel({
  curriculumSubmissions = [],
  curriculumLoading = false,
  legacySubmissions = [],
  submissionFilter = 'all',
  setSubmissionFilter,
  onOpenLegacyPreview,
  onMarkLegacyChecked,
  teacherToast,
  setTeacherToast,
  onRefreshAll,
  tableClasses = {},
}) {
  const { cardBox, cardBoxTitle, table, th, td, btnSmall } = tableClasses;

  const [selectedSubId, setSelectedSubId] = useState(null);
  const [skillRatings, setSkillRatings] = useState({}); // { [skillId]: 'not_yet' | 'emerging' | 'developing' | 'mastered' }
  const [comment, setComment] = useState('');
  const [redoMode, setRedoMode] = useState(false);
  const [redoReason, setRedoReason] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [statusMessage, setStatusMessage] = useState({ type: '', text: '' });
  const [signedMedia, setSignedMedia] = useState({ loading: false, url: '', error: '' });
  const [idempotencyNonce, setIdempotencyNonce] = useState(null);

  const selectedSub = useMemo(
    () => curriculumSubmissions.find((s) => s.id === selectedSubId) || null,
    [curriculumSubmissions, selectedSubId]
  );

  // Sync draft state when opening a curriculum submission to Check & Rate
  useEffect(() => {
    if (!selectedSub) {
      setSignedMedia({ loading: false, url: '', error: '' });
      return;
    }

    const initialRatings = {};
    (selectedSub.topic_skill_ratings || []).forEach((r) => {
      if (r.skill_id && r.level) {
        initialRatings[r.skill_id] = r.level;
      }
    });
    setSkillRatings(initialRatings);
    setComment(selectedSub.feedback || '');
    setRedoMode(false);
    setRedoReason(selectedSub.redo_reason || '');
    setStatusMessage({ type: '', text: '' });
    setIdempotencyNonce(
      typeof crypto !== 'undefined' && crypto.randomUUID
        ? crypto.randomUUID()
        : `chk-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`
    );

    const primaryFile = (selectedSub.submission_files || [])[0];
    if (primaryFile?.file_url) {
      let active = true;
      setSignedMedia({ loading: true, url: '', error: '' });
      getSignedPrivateFileUrl(primaryFile.file_url)
        .then((url) => {
          if (active) setSignedMedia({ loading: false, url: url || '', error: url ? '' : 'Could not open private file link.' });
        })
        .catch(() => {
          if (active) setSignedMedia({ loading: false, url: '', error: 'Could not generate temporary view link for this file.' });
        });
      return () => {
        active = false;
      };
    } else {
      setSignedMedia({ loading: false, url: '', error: '' });
    }
  }, [selectedSub]);

  // Unified list preserving legacy material submissions + new curriculum topic submissions
  const unifiedRows = useMemo(() => {
    const dbRows = (curriculumSubmissions || []).map((s) => {
      const firstName = s.students?.first_name || '';
      const middleName = s.students?.middle_name || '';
      const lastName = s.students?.last_name || '';
      const childFull = [firstName, middleName, lastName].filter(Boolean).join(' ').trim() || 'Child Learner';
      const primaryFile = (s.submission_files || [])[0] || null;
      return {
        kind: 'curriculum',
        id: s.id,
        raw: s,
        is_deleted: false,
        status: s.status || 'submitted',
        sortAt: s.submitted_at || '',
        studentName: childFull,
        activityTitle: s.assignments?.title || s.assignments?.topics?.title || 'Curriculum Activity',
        topicTitle: s.assignments?.topics?.title || '',
        quarterLabel: s.assignments?.quarter ? `Q${s.assignments.quarter}` : '',
        weekLabel: s.assignments?.week_label || s.assignments?.topics?.week_label || '',
        noteText: s.notes || '',
        fileName: primaryFile?.file_name || '',
        mimeType: primaryFile?.mime_type || '',
        fileUrl: primaryFile?.file_url || '',
        attemptNumber: s.attempt_number || 1,
      };
    });

    const legRows = (legacySubmissions || []).map((s) => ({
      kind: 'legacy',
      id: s.id,
      raw: s,
      is_deleted: Boolean(s.is_deleted),
      status: s.status || 'submitted',
      sortAt: s.submitted_at || s.created_at || '',
      studentName: cleanStudentName(s.profiles?.full_name) || 'Student',
      activityTitle: s.materials?.title || 'Student Activity',
      topicTitle: '',
      quarterLabel: '',
      weekLabel: '',
      noteText: s.answer_text || '',
      fileName: s.fileName || '',
      mimeType: s.fileType || '',
      fileUrl: s.mediaUrl || '',
      attemptNumber: 1,
    }));

    return [...dbRows, ...legRows];
  }, [curriculumSubmissions, legacySubmissions]);

  const counts = useMemo(() => {
    const active = unifiedRows.filter((r) => !r.is_deleted);
    return {
      all: active.length,
      pending: active.filter((r) => r.status !== 'checked').length,
      checked: active.filter((r) => r.status === 'checked').length,
      deleted: unifiedRows.filter((r) => r.is_deleted).length,
    };
  }, [unifiedRows]);

  const visibleRows = useMemo(() => {
    return unifiedRows.filter((r) => {
      if (submissionFilter === 'deleted') return Boolean(r.is_deleted);
      if (r.is_deleted) return false;
      if (submissionFilter === 'pending') return r.status !== 'checked';
      if (submissionFilter === 'checked') return r.status === 'checked';
      return true;
    });
  }, [unifiedRows, submissionFilter]);

  const activeSkills = useMemo(() => {
    if (!selectedSub?.assignments?.topics?.topic_skills) return [];
    return selectedSub.assignments.topics.topic_skills
      .filter((sk) => !sk.archived_at)
      .sort((a, b) => (a.sort_order ?? 0) - (b.sort_order ?? 0));
  }, [selectedSub]);

  const allSkillsRated = activeSkills.length > 0 && activeSkills.every((sk) => Boolean(skillRatings[sk.id]));

  const handleSaveAndSend = async (e) => {
    e.preventDefault();
    if (!selectedSub || submitting) return;
    if (activeSkills.length > 0 && !allSkillsRated) {
      setStatusMessage({
        type: 'error',
        text: 'Please rate every skill listed for this topic before sending to the parent.',
      });
      return;
    }

    setSubmitting(true);
    setStatusMessage({ type: '', text: '' });
    try {
      const payload = activeSkills.map((sk) => ({
        skill_id: sk.id,
        level: skillRatings[sk.id],
      }));
      await reviewSubmissionAndRateInDb({
        submissionId: selectedSub.id,
        ratings: payload,
        comment: comment.trim(),
        idempotencyKey: idempotencyNonce,
      });
      setStatusMessage({
        type: 'success',
        text: 'Saved ratings and sent feedback to the parent.',
      });
      feedback.success('Submission checked, skill levels updated, and feedback sent to parent.');
      await onRefreshAll?.();
    } catch (err) {
      setStatusMessage({
        type: 'error',
        text: formatFriendlyProgressError(err, 'Could not save ratings and feedback.'),
      });
    } finally {
      setSubmitting(false);
    }
  };

  const handleSendRedo = async () => {
    if (!selectedSub || submitting) return;
    if (!String(redoReason || '').trim()) {
      setStatusMessage({
        type: 'error',
        text: 'Please write a short note explaining what the parent should redo.',
      });
      return;
    }

    setSubmitting(true);
    setStatusMessage({ type: '', text: '' });
    try {
      await askSubmissionRedoInDb({
        submissionId: selectedSub.id,
        reason: redoReason.trim(),
      });
      setStatusMessage({
        type: 'success',
        text: 'Redo request sent to the parent.',
      });
      feedback.success('Asked parent to redo this activity with your instructions.');
      setSelectedSubId(null);
      await onRefreshAll?.();
    } catch (err) {
      setStatusMessage({
        type: 'error',
        text: formatFriendlyProgressError(err, 'Could not send redo request.'),
      });
    } finally {
      setSubmitting(false);
    }
  };

  const renderStatusPill = (status) => {
    if (status === 'checked') {
      return (
        <span className="inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full text-[11px] font-bold bg-emerald-100 text-emerald-800 border border-emerald-300">
          <Icon name="check-circle" size={12} />
          <span>Checked</span>
        </span>
      );
    }
    if (status === 'redo_requested') {
      return (
        <span className="inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full text-[11px] font-bold bg-rose-100 text-rose-800 border border-rose-300">
          <Icon name="warning" size={12} />
          <span>Redo Requested</span>
        </span>
      );
    }
    return (
      <span className="inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full text-[11px] font-bold bg-amber-100 text-amber-900 border border-amber-300">
        <Icon name="clock" size={12} />
        <span>Submitted</span>
      </span>
    );
  };

  return (
    <div className="space-y-4">
      {teacherToast && (
        <div className="p-3 rounded-2xl bg-slate-900 text-white text-xs font-bold flex items-center justify-between gap-3 shadow-md">
          <span>{teacherToast.message}</span>
          <div className="flex items-center gap-2 shrink-0">
            {teacherToast.undoAction && (
              <button
                type="button"
                onClick={() => {
                  teacherToast.undoAction();
                  setTeacherToast(null);
                }}
                className="px-3 py-1 rounded-lg bg-emerald-500 hover:bg-emerald-600 text-white font-extrabold text-xs cursor-pointer inline-flex items-center gap-1"
              >
                <Icon name="restore" size={12} />
                <span>Retrieve / Undo</span>
              </button>
            )}
            <button
              type="button"
              onClick={() => setTeacherToast(null)}
              aria-label="Dismiss notification"
              className="text-slate-300 hover:text-white cursor-pointer px-1 inline-flex items-center justify-center"
            >
              <Icon name="close" size={14} />
            </button>
          </div>
        </div>
      )}

      <div className={cardBox}>
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 mb-4">
          <div>
            <h3 className={`${cardBoxTitle} mb-0`}>Student Submissions &amp; Activity Monitoring</h3>
            <p className="text-xs text-slate-500 mt-0.5 m-0">
              Review child photos and videos, rate each curriculum skill, and send feedback directly to parents.
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-1.5 text-xs">
            {[
              { key: 'all', icon: null, label: 'All Active', count: counts.all },
              { key: 'pending', icon: 'clock', label: 'Pending Check', count: counts.pending },
              { key: 'checked', icon: 'check-circle', label: 'Checked', count: counts.checked },
              ...(counts.deleted > 0
                ? [{ key: 'deleted', icon: 'restore', label: 'Deleted / Retrieve', count: counts.deleted }]
                : []),
            ].map((tab) => (
              <button
                key={tab.key}
                type="button"
                onClick={() => setSubmissionFilter(tab.key)}
                className={`min-h-[38px] px-3 py-1.5 rounded-xl font-bold transition-all cursor-pointer flex items-center gap-1.5 ${
                  submissionFilter === tab.key
                    ? tab.key === 'deleted'
                      ? 'bg-rose-600 text-white shadow-2xs'
                      : 'bg-slate-900 text-white shadow-2xs'
                    : tab.key === 'deleted'
                      ? 'bg-rose-50 text-rose-800 hover:bg-rose-100 border border-rose-200'
                      : 'bg-slate-100 text-slate-700 hover:bg-slate-200'
                }`}
              >
                {tab.icon && <Icon name={tab.icon} size={13} />}
                <span>{tab.label}</span>
                <span
                  className={`px-1.5 py-0.2 rounded-full text-[10px] ${
                    submissionFilter === tab.key
                      ? 'bg-white/20 text-white'
                      : tab.key === 'deleted'
                        ? 'bg-rose-200/70 text-rose-900'
                        : 'bg-slate-200 text-slate-700'
                  }`}
                >
                  {tab.count}
                </span>
              </button>
            ))}
          </div>
        </div>

        <div className="mb-4 px-3.5 py-2 rounded-xl bg-amber-50/80 border border-amber-200 text-[11.5px] text-amber-900 flex flex-wrap items-center justify-between gap-2">
          <span className="inline-flex items-center gap-1.5 flex-wrap">
            <Icon name="ruler" size={13} className="shrink-0" />
            <span>
              <b>Private Media Access:</b> Parent photos &amp; videos stay in private storage (max 25 MB) and open with temporary signed viewing links.
            </span>
          </span>
          <button
            type="button"
            onClick={onRefreshAll}
            className="font-bold text-[#1E3F2B] bg-white px-2.5 py-1 rounded-lg border border-amber-300 cursor-pointer"
          >
            Refresh List
          </button>
        </div>

        {curriculumLoading && visibleRows.length === 0 ? (
          <Loader label="Loading student submissions..." />
        ) : visibleRows.length === 0 ? (
          <p className="text-[13px] text-dash-ink-soft py-4 text-center">
            No submissions match this filter yet.
          </p>
        ) : (
          <div className="overflow-x-auto">
            <table className={table}>
              <thead>
                <tr>
                  <th className={th}>Student</th>
                  <th className={th}>Activity</th>
                  <th className={th}>Uploaded File</th>
                  <th className={th}>Status</th>
                  <th className={th}>Actions</th>
                </tr>
              </thead>
              <tbody>
                {visibleRows.map((row) => {
                  const isCurriculum = row.kind === 'curriculum';
                  const isVid = isVideoItem({ url: row.fileUrl, file_name: row.fileName, file_type: row.mimeType });
                  const isSelected = isCurriculum && selectedSubId === row.id;

                  return (
                    <tr key={`${row.kind}-${row.id}`} className={isSelected ? 'bg-[#FAF5EC]' : ''}>
                      <td className={td}>
                        <div className="font-bold text-slate-900">{row.studentName}</div>
                        {row.attemptNumber > 1 && (
                          <div className="text-[10.5px] text-amber-800 font-semibold">Attempt #{row.attemptNumber}</div>
                        )}
                      </td>
                      <td className={td}>
                        <div className="font-semibold text-slate-900">{row.activityTitle}</div>
                        {(row.quarterLabel || row.weekLabel) && (
                          <div className="text-[11px] text-slate-500">
                            {[row.quarterLabel, row.weekLabel].filter(Boolean).join(' • ')}
                          </div>
                        )}
                      </td>
                      <td className={td}>
                        <div className="space-y-1 text-xs">
                          {row.fileName ? (
                            <span className="inline-flex items-center gap-1 font-semibold text-slate-800">
                              <Icon name={isVid ? 'film' : 'paperclip'} size={12} />
                              <span>{row.fileName}</span>
                            </span>
                          ) : row.noteText ? (
                            <span className="text-slate-600 line-clamp-1">{row.noteText}</span>
                          ) : (
                            <span className="text-slate-400">No file attached</span>
                          )}
                        </div>
                      </td>
                      <td className={td}>{renderStatusPill(row.status)}</td>
                      <td className={td}>
                        {isCurriculum ? (
                          <div className="flex items-center gap-1.5 flex-wrap">
                            <button
                              type="button"
                              onClick={() => setSelectedSubId(isSelected ? null : row.id)}
                              className={`min-h-[38px] px-3 py-1.5 rounded-xl font-bold text-xs cursor-pointer inline-flex items-center gap-1 border ${
                                isSelected
                                  ? 'bg-[#1E3F2B] text-white border-[#1E3F2B]'
                                  : row.status === 'checked'
                                    ? 'bg-emerald-50 text-emerald-800 border-emerald-200 hover:bg-emerald-100'
                                    : 'bg-amber-50 text-amber-950 border-amber-300 hover:bg-amber-100'
                              }`}
                            >
                              <Icon name={row.status === 'checked' ? 'eye' : 'clipboard-check'} size={13} />
                              <span>{isSelected ? 'Close Panel' : row.status === 'checked' ? 'View' : 'Check & Rate'}</span>
                            </button>
                          </div>
                        ) : (
                          <div className="flex items-center gap-1.5 flex-wrap">
                            <button
                              type="button"
                              onClick={() =>
                                onOpenLegacyPreview?.({
                                  kind: 'submission',
                                  submissionId: row.raw.id,
                                  submissionObj: row.raw,
                                  studentName: row.studentName,
                                  title: row.activityTitle,
                                  subtitle: `Submitted by ${row.studentName}`,
                                  description: row.noteText,
                                  fileUrl: row.fileUrl || null,
                                  fileName: row.fileName || 'Student_Activity_File',
                                  fileType: row.mimeType || 'FILE',
                                  fileSize: row.raw.fileSize || '',
                                  status: row.status,
                                })
                              }
                              className="px-2.5 py-1 rounded-lg bg-emerald-50 hover:bg-emerald-100 text-emerald-800 border border-emerald-200 font-bold text-xs cursor-pointer inline-flex items-center gap-1"
                            >
                              <Icon name="eye" size={12} />
                              <span>View</span>
                            </button>
                            {!row.is_deleted && row.status === 'submitted' && (
                              <button type="button" onClick={() => onMarkLegacyChecked?.(row.raw)} className={btnSmall}>
                                Mark Checked
                              </button>
                            )}
                          </div>
                        )}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </div>

      {/* Inline Check & Rate Checking Panel */}
      {selectedSub && (
        <section
          aria-labelledby="check-rate-heading"
          className="bg-white rounded-2xl border-2 border-[#1E3F2B] p-5 sm:p-6 shadow-md space-y-5"
        >
          <div className="flex flex-wrap items-start justify-between gap-3 border-b border-slate-200 pb-3">
            <div>
              <h3 id="check-rate-heading" className="font-baloo text-lg font-extrabold text-[#1E3F2B] m-0">
                Checking: {[selectedSub.students?.first_name, selectedSub.students?.last_name].filter(Boolean).join(' ') || 'Child'} —{' '}
                {selectedSub.assignments?.topics?.title || selectedSub.assignments?.title}
              </h3>
              <p className="text-xs text-slate-600 m-0 mt-0.5">
                {selectedSub.assignments?.topics?.curricula?.title || 'Curriculum Guide'}
                {selectedSub.assignments?.quarter ? ` • Quarter ${selectedSub.assignments.quarter}` : ''}
                {selectedSub.assignments?.week_label ? ` • ${selectedSub.assignments.week_label}` : ''}
                {selectedSub.assignments?.topics?.theme ? ` • ${selectedSub.assignments.topics.theme}` : ''}
              </p>
            </div>
            <button
              type="button"
              onClick={() => setSelectedSubId(null)}
              className="min-h-[40px] px-3 py-1.5 rounded-xl bg-slate-100 hover:bg-slate-200 text-slate-700 font-bold text-xs border-none cursor-pointer"
            >
              Close
            </button>
          </div>

          <div className="grid grid-cols-1 lg:grid-cols-12 gap-5">
            {/* Left column: Uploaded photo/video & parent note */}
            <div className="lg:col-span-5 space-y-3">
              <div className="p-3.5 rounded-xl bg-[#FAF5EC] border border-[#E5DCC9] space-y-2.5">
                <div className="text-xs font-extrabold text-[#1E3F2B]">Submitted Photo / Video</div>
                {signedMedia.loading ? (
                  <p className="text-xs text-slate-500 m-0">Preparing private file preview...</p>
                ) : signedMedia.error ? (
                  <p className="text-xs text-rose-700 font-semibold m-0">{signedMedia.error}</p>
                ) : signedMedia.url ? (
                  (() => {
                    const f = (selectedSub.submission_files || [])[0] || {};
                    const vid = isVideoItem({ url: signedMedia.url, file_name: f.file_name, file_type: f.mime_type });
                    const img = isImageItem({ url: signedMedia.url, file_name: f.file_name, file_type: f.mime_type });
                    if (vid) {
                      return (
                        <video
                          controls
                          src={signedMedia.url}
                          className="w-full max-h-72 rounded-xl bg-black border border-slate-200"
                        />
                      );
                    }
                    if (img) {
                      return (
                        <img
                          src={signedMedia.url}
                          alt={`Submitted work by ${selectedSub.students?.first_name || 'child'}`}
                          className="w-full max-h-72 object-contain rounded-xl bg-white border border-slate-200"
                        />
                      );
                    }
                    return (
                      <a
                        href={signedMedia.url}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="inline-flex min-h-[42px] items-center gap-2 px-4 py-2 rounded-xl bg-white border border-slate-300 text-slate-900 font-bold text-xs no-underline hover:bg-slate-50"
                      >
                        <Icon name="file" size={14} />
                        <span>Open Submitted File ({f.file_name || 'Attachment'})</span>
                      </a>
                    );
                  })()
                ) : (
                  <p className="text-xs text-slate-500 m-0">Parent submitted a note without an attached file.</p>
                )}

                {selectedSub.notes && (
                  <div className="p-2.5 rounded-lg bg-white border border-slate-200 text-xs text-slate-700">
                    <span className="font-bold text-slate-900">Parent note: </span>
                    {selectedSub.notes}
                  </div>
                )}
              </div>
            </div>

            {/* Right column: Rate skills + Comment + Send / Redo */}
            <form onSubmit={handleSaveAndSend} className="lg:col-span-7 space-y-4">
              <div className="space-y-2.5">
                <div className="text-xs font-extrabold text-[#1E3F2B]">
                  Rate Curriculum Skills ({activeSkills.length}) — All skills required before sending
                </div>
                {activeSkills.length === 0 ? (
                  <div className="p-3 rounded-xl bg-amber-50 border border-amber-200 text-xs text-amber-900">
                    No skills are listed under this topic yet. You can still write feedback or ask Admin to add skills to this topic.
                  </div>
                ) : (
                  <div className="space-y-3">
                    {activeSkills.map((sk) => {
                      const chosen = skillRatings[sk.id] || '';
                      return (
                        <fieldset key={sk.id} className="p-3 rounded-xl border border-slate-200 bg-slate-50/70 space-y-2">
                          <legend className="text-xs font-bold text-slate-900 px-1">
                            {sk.title}
                            {sk.eccd_reference && (
                              <span className="ml-2 text-[10.5px] font-semibold text-slate-500">
                                ({sk.eccd_reference})
                              </span>
                            )}
                          </legend>
                          <div className="grid grid-cols-2 sm:grid-cols-4 gap-2">
                            {SKILL_LEVELS.map((lvl) => {
                              const selected = chosen === lvl.code;
                              return (
                                <button
                                  key={lvl.code}
                                  type="button"
                                  aria-pressed={selected}
                                  onClick={() => setSkillRatings((prev) => ({ ...prev, [sk.id]: lvl.code }))}
                                  className={`min-h-[44px] px-2.5 py-2 rounded-xl border text-xs font-extrabold cursor-pointer transition-all flex items-center justify-center gap-1.5 ${
                                    selected
                                      ? `${lvl.badgeClass} ring-2 ring-[#1E3F2B] shadow-xs`
                                      : 'bg-white text-slate-700 border-slate-300 hover:bg-slate-100'
                                  }`}
                                >
                                  <span>{selected ? '✓ ' : ''}{lvl.label}</span>
                                </button>
                              );
                            })}
                          </div>
                        </fieldset>
                      );
                    })}
                  </div>
                )}
              </div>

              <div>
                <label htmlFor="teacher-feedback-comment" className="block text-xs font-extrabold text-slate-800 mb-1">
                  Teacher Comment for Parent
                </label>
                <textarea
                  id="teacher-feedback-comment"
                  rows={3}
                  value={comment}
                  onChange={(e) => setComment(e.target.value)}
                  placeholder="Share encouraging observations or a gentle tip to practice at home..."
                  className="w-full px-3 py-2 rounded-xl border border-slate-300 text-xs text-slate-900"
                />
              </div>

              {redoMode && (
                <div className="p-3.5 rounded-xl bg-rose-50 border border-rose-200 space-y-2">
                  <label htmlFor="teacher-redo-reason" className="block text-xs font-bold text-rose-900">
                    What should the parent redo? *
                  </label>
                  <input
                    id="teacher-redo-reason"
                    type="text"
                    value={redoReason}
                    onChange={(e) => setRedoReason(e.target.value)}
                    placeholder="e.g. Please record a clearer video showing your child saying their full name."
                    className="w-full min-h-[40px] px-3 py-1.5 rounded-xl border border-rose-300 bg-white text-xs"
                  />
                  <div className="flex justify-end gap-2">
                    <button
                      type="button"
                      onClick={() => setRedoMode(false)}
                      className="min-h-[40px] px-3 py-1.5 rounded-xl bg-white border border-slate-300 text-xs font-bold cursor-pointer"
                    >
                      Cancel
                    </button>
                    <button
                      type="button"
                      disabled={submitting}
                      onClick={handleSendRedo}
                      className="min-h-[40px] px-4 py-1.5 rounded-xl bg-rose-600 text-white text-xs font-bold border-none cursor-pointer disabled:opacity-50"
                    >
                      {submitting ? 'Sending...' : 'Confirm Ask to Redo'}
                    </button>
                  </div>
                </div>
              )}

              <div aria-live="polite" className="min-h-[20px]">
                {statusMessage.text && (
                  <p
                    className={`text-xs font-bold m-0 ${
                      statusMessage.type === 'error' ? 'text-rose-700' : 'text-emerald-800'
                    }`}
                  >
                    {statusMessage.text}
                  </p>
                )}
              </div>

              <div className="flex flex-wrap items-center justify-between gap-2 pt-2 border-t border-slate-200">
                {!redoMode && (
                  <button
                    type="button"
                    disabled={submitting}
                    onClick={() => setRedoMode(true)}
                    className="min-h-[44px] px-4 py-2 rounded-xl bg-rose-50 hover:bg-rose-100 text-rose-800 border border-rose-200 font-bold text-xs cursor-pointer"
                  >
                    Ask to Redo
                  </button>
                )}
                <button
                  type="submit"
                  disabled={submitting || (activeSkills.length > 0 && !allSkillsRated)}
                  className="min-h-[44px] px-5 py-2 rounded-xl bg-[#1E3F2B] hover:bg-[#163020] text-white font-bold text-xs border-none cursor-pointer disabled:opacity-50 ml-auto"
                >
                  {submitting
                    ? 'Saving & Sending...'
                    : selectedSub.status === 'checked'
                      ? 'Update Ratings & Feedback'
                      : 'Save & Send to Parent'}
                </button>
              </div>
            </form>
          </div>
        </section>
      )}
    </div>
  );
}
