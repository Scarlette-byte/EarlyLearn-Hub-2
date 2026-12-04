import { useState, useEffect, useCallback } from 'react';
import { supabase } from '../../lib/supabaseClient.js';
import {
  fetchTeacherUnlockedCurricula,
  fetchTeacherOwnedClasses,
  fetchTeacherClassAssignments,
  assignTopicToClassInDb,
  formatFriendlyProgressError,
} from '../../lib/progressFlowService.js';
import { feedback, Loader } from '../ui/index.js';
import Icon from '../Icons.jsx';

export default function TeacherAssignedCurriculumPanel({
  teacherId,
  approvedMaterials = [],
  onAssignmentCreated,
  refreshTrigger = 0,
}) {
  const [curricula, setCurricula] = useState([]);
  const [classes, setClasses] = useState([]);
  const [classAssignments, setClassAssignments] = useState([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [quarterFilter, setQuarterFilter] = useState('all');
  const [assignModal, setAssignModal] = useState(null);

  const loadData = useCallback(async () => {
    if (!teacherId) return;
    setLoading(true);
    setError('');
    try {
      const [guides, ownedClasses, asgs] = await Promise.all([
        fetchTeacherUnlockedCurricula(),
        fetchTeacherOwnedClasses(teacherId),
        fetchTeacherClassAssignments(teacherId),
      ]);
      setCurricula(guides);
      setClasses(ownedClasses);
      setClassAssignments(asgs);
    } catch (err) {
      setError(formatFriendlyProgressError(err, 'Could not load your assigned curriculum guides.'));
    } finally {
      setLoading(false);
    }
  }, [teacherId]);

  useEffect(() => {
    loadData();
  }, [loadData, refreshTrigger]);

  const openAssignModal = (guide, topic) => {
    setAssignModal({
      guide,
      topic,
      classId: classes[0]?.id || '',
      title: topic.title || '',
      weekLabel: topic.week_label || '',
      instructions: topic.suggested_activities || '',
      dueAt: '',
      materialId: '',
      saving: false,
      error: '',
    });
  };

  const handleAssignSubmit = async (e) => {
    e.preventDefault();
    if (!assignModal) return;
    if (!assignModal.classId) {
      setAssignModal((p) => ({ ...p, error: 'Please select a class to assign this topic to.' }));
      return;
    }
    if (!String(assignModal.title || '').trim()) {
      setAssignModal((p) => ({ ...p, error: 'Please enter an activity title.' }));
      return;
    }

    setAssignModal((p) => ({ ...p, saving: true, error: '' }));
    try {
      await assignTopicToClassInDb({
        topicId: assignModal.topic.id,
        classId: assignModal.classId,
        title: assignModal.title.trim(),
        instructions: assignModal.instructions.trim(),
        weekLabel: assignModal.weekLabel.trim(),
        dueAt: assignModal.dueAt ? new Date(`${assignModal.dueAt}T17:00:00`).toISOString() : null,
        materialId: assignModal.materialId || null,
      });
      setAssignModal(null);
      await loadData();
      onAssignmentCreated?.();
      feedback.success('Topic assigned to your class. Approved parents can now view and submit work.');
    } catch (err) {
      setAssignModal((p) => ({
        ...p,
        saving: false,
        error: formatFriendlyProgressError(err, 'Could not assign topic to class.'),
      }));
    }
  };

  return (
    <div className="space-y-4">
      <div className="bg-white p-5 rounded-2xl border border-[#E5DCC9] shadow-xs space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <div className="inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-full bg-[#FAF5EC] border border-[#E5DCC9] text-[#1E3F2B] text-[11px] font-bold">
              <Icon name="book" size={12} />
              <span>MSWDO Unlocked Curriculum (Read-Only)</span>
            </div>
            <h3 className="font-baloo text-lg font-extrabold text-[#1E3F2B] m-0 mt-1">
              Assign Curriculum Topics to Your Class
            </h3>
            <p className="text-xs text-slate-600 m-0">
              Select one topic per week from your MSWDO-assigned guide to publish to parents of your class. Guide content is read-only.
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <label htmlFor="teacher-guide-quarter-filter" className="text-xs font-bold text-slate-700">
              Quarter:
            </label>
            <select
              id="teacher-guide-quarter-filter"
              value={quarterFilter}
              onChange={(e) => setQuarterFilter(e.target.value)}
              className="min-h-[40px] px-3 py-1.5 rounded-xl border border-slate-300 bg-white text-xs font-bold text-slate-800"
            >
              <option value="all">All Quarters</option>
              <option value="1">Quarter 1</option>
              <option value="2">Quarter 2</option>
              <option value="3">Quarter 3</option>
              <option value="4">Quarter 4</option>
            </select>
            <button
              type="button"
              onClick={loadData}
              className="min-h-[40px] px-3 py-1.5 rounded-xl bg-slate-100 hover:bg-slate-200 text-slate-800 font-bold text-xs cursor-pointer border-none"
            >
              Refresh
            </button>
          </div>
        </div>

        {error && (
          <div role="alert" className="p-3 rounded-xl bg-rose-50 border border-rose-200 text-rose-800 text-xs font-semibold">
            {error}
          </div>
        )}

        {loading ? (
          <Loader label="Loading your MSWDO curriculum guides..." />
        ) : curricula.length === 0 ? (
          <div className="p-5 rounded-xl border border-dashed border-slate-300 bg-slate-50 text-xs text-slate-600">
            No MSWDO curriculum guide has been assigned to your account, CDC, or class yet. Please check back once your MSWD Administrator assigns a Quarter.
          </div>
        ) : (
          <div className="space-y-4">
            {curricula.map((guide) => {
              const filteredTopics = (guide.topics || []).filter(
                (t) => quarterFilter === 'all' || Number(t.quarter || 1) === Number(quarterFilter)
              );
              return (
                <div key={guide.id} className="rounded-xl border border-[#E5DCC9] bg-[#FAF5EC]/50 p-4 space-y-3">
                  <div className="flex flex-wrap items-start justify-between gap-2 border-b border-[#E5DCC9] pb-2.5">
                    <div className="min-w-0">
                      <h4 className="font-bold text-sm text-[#1E3F2B] m-0">{guide.title}</h4>
                      <div className="text-[11px] text-slate-600">
                        {guide.level} • SY {guide.school_year} • {filteredTopics.length}{' '}
                        {filteredTopics.length === 1 ? 'topic' : 'topics'} shown
                      </div>
                      {guide.description && (
                        <p className="text-xs text-slate-600 m-0 mt-1">{guide.description}</p>
                      )}
                    </div>
                    {guide.file_path && (
                      <button
                        type="button"
                        onClick={async () => {
                          const { data, error: urlErr } = await supabase.storage
                            .from('teacher-materials')
                            .createSignedUrl(guide.file_path, 300);
                          if (urlErr) {
                            feedback.error({ title: 'Could Not Open Guide', message: urlErr.message });
                            return;
                          }
                          if (data?.signedUrl) window.open(data.signedUrl, '_blank', 'noopener');
                        }}
                        className="min-h-[38px] px-3 py-1.5 rounded-xl bg-[#1E3F2B] text-white font-bold text-xs border-none cursor-pointer shrink-0"
                      >
                        Open Guide File
                      </button>
                    )}
                  </div>

                  {filteredTopics.length === 0 ? (
                    <p className="text-xs text-slate-500 m-0">
                      No topics in this quarter yet.
                    </p>
                  ) : (
                    <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
                      {filteredTopics.map((topic) => (
                        <div
                          key={topic.id}
                          className="p-3.5 rounded-xl bg-white border border-slate-200 flex flex-col justify-between gap-3 text-xs"
                        >
                          <div className="space-y-1.5">
                            <div className="flex flex-wrap items-center gap-1.5">
                              <span className="px-2 py-0.5 rounded-full bg-amber-50 border border-amber-200 text-amber-900 font-bold text-[10.5px]">
                                Q{topic.quarter || 1}
                              </span>
                              {topic.week_label && (
                                <span className="px-2 py-0.5 rounded-full bg-slate-100 text-slate-700 font-bold text-[10.5px]">
                                  {topic.week_label}
                                </span>
                              )}
                              {topic.theme && (
                                <span className="text-[10.5px] font-bold text-slate-500 uppercase truncate">
                                  {topic.theme}
                                </span>
                              )}
                            </div>
                            <div className="font-bold text-sm text-slate-900">{topic.title}</div>
                            {topic.suggested_activities && (
                              <p className="text-[11px] text-slate-600 m-0">
                                Suggested activity: {topic.suggested_activities}
                              </p>
                            )}
                            <div className="pt-1">
                              <div className="text-[10.5px] font-bold text-slate-500 uppercase mb-1">
                                Skills ({(topic.skills || []).length})
                              </div>
                              {(topic.skills || []).length === 0 ? (
                                <span className="text-[11px] text-slate-400 italic">No skills added by Admin yet.</span>
                              ) : (
                                <ul className="space-y-1 list-disc pl-4 m-0 text-[11px] text-slate-700">
                                  {topic.skills.map((sk) => (
                                    <li key={sk.id}>
                                      {sk.title}
                                      {sk.eccd_reference ? ` (${sk.eccd_reference})` : ''}
                                    </li>
                                  ))}
                                </ul>
                              )}
                            </div>
                          </div>

                          <div className="pt-2 border-t border-slate-100 flex items-center justify-end">
                            <button
                              type="button"
                              onClick={() => openAssignModal(guide, topic)}
                              disabled={classes.length === 0}
                              className="min-h-[40px] px-3.5 py-2 rounded-xl bg-[#1E3F2B] hover:bg-[#163020] text-white font-bold text-xs border-none cursor-pointer disabled:opacity-50"
                            >
                              Assign Topic to Class
                            </button>
                          </div>
                        </div>
                      ))}
                    </div>
                  )}
                </div>
              );
            })}
          </div>
        )}
      </div>

      {/* Teacher's Published Class Topic Assignments */}
      <div className="bg-white p-5 rounded-2xl border border-[#E5DCC9] shadow-xs space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <h4 className="font-baloo text-base font-extrabold text-[#1E3F2B] m-0">
              Published Topics to Your Class ({classAssignments.length})
            </h4>
            <p className="text-xs text-slate-500 m-0">
              Weekly topics visible to approved parents under Teacher&apos;s Uploads on their dashboard.
            </p>
          </div>
        </div>

        {classAssignments.length === 0 ? (
          <p className="text-xs text-slate-500 m-0">
            No topics assigned to a class yet. Choose a topic above and click <strong>Assign Topic to Class</strong>.
          </p>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse text-xs">
              <thead>
                <tr className="border-b border-slate-200 text-[11px] text-slate-500 uppercase">
                  <th className="py-2 pr-3 font-bold">Topic &amp; Activity</th>
                  <th className="py-2 px-3 font-bold">Class</th>
                  <th className="py-2 px-3 font-bold">Quarter / Week</th>
                  <th className="py-2 px-3 font-bold">Skills</th>
                  <th className="py-2 pl-3 font-bold">Published</th>
                </tr>
              </thead>
              <tbody>
                {classAssignments.map((a) => (
                  <tr key={a.id} className="border-b border-slate-100 last:border-none">
                    <td className="py-2.5 pr-3">
                      <div className="font-bold text-slate-900">{a.title}</div>
                      {a.instructions && (
                        <div className="text-[11px] text-slate-500 line-clamp-1">{a.instructions}</div>
                      )}
                    </td>
                    <td className="py-2.5 px-3 font-semibold text-slate-700">{a.classes?.name || 'Class'}</td>
                    <td className="py-2.5 px-3">
                      {a.quarter ? `Q${a.quarter}` : ''}{a.week_label ? ` • ${a.week_label}` : ''}
                    </td>
                    <td className="py-2.5 px-3 font-bold text-[#1E3F2B]">
                      {(a.topics?.topic_skills || []).filter((s) => !s.archived_at).length}
                    </td>
                    <td className="py-2.5 pl-3 text-slate-500">
                      {a.created_at ? new Date(a.created_at).toLocaleDateString() : '—'}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>

      {/* Assign Topic to Class Modal */}
      {assignModal && (
        <div
          className="fixed inset-0 bg-black/50 z-50 flex items-center justify-center p-4"
          role="dialog"
          aria-modal="true"
          aria-labelledby="assign-topic-modal-title"
        >
          <div className="bg-white rounded-2xl max-w-lg w-full p-5 sm:p-6 shadow-xl border border-[#E5DCC9] space-y-4 text-xs">
            <div className="flex items-start justify-between gap-2 border-b border-slate-100 pb-3">
              <div>
                <h3 id="assign-topic-modal-title" className="font-baloo text-base font-extrabold text-[#1E3F2B] m-0">
                  Assign Topic to Class
                </h3>
                <p className="text-xs text-slate-500 m-0 mt-0.5">
                  Guide: {assignModal.guide?.title} • Topic: <strong>{assignModal.topic?.title}</strong>
                </p>
              </div>
              <button
                type="button"
                onClick={() => setAssignModal(null)}
                className="min-h-[36px] min-w-[36px] rounded-lg bg-slate-100 text-slate-700 font-bold border-none cursor-pointer"
                aria-label="Close modal"
              >
                ✕
              </button>
            </div>

            <form onSubmit={handleAssignSubmit} className="space-y-3">
              <div>
                <label htmlFor="assign-class-select" className="block font-bold text-slate-800 mb-1">
                  Target Class *
                </label>
                <select
                  id="assign-class-select"
                  required
                  value={assignModal.classId}
                  onChange={(e) => setAssignModal((p) => ({ ...p, classId: e.target.value }))}
                  className="w-full min-h-[42px] px-3 py-2 rounded-xl border border-slate-300 bg-white"
                >
                  {classes.map((c) => (
                    <option key={c.id} value={c.id}>
                      {c.name} ({c.level})
                    </option>
                  ))}
                </select>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                <div>
                  <label htmlFor="assign-activity-title" className="block font-bold text-slate-800 mb-1">
                    Activity Title *
                  </label>
                  <input
                    id="assign-activity-title"
                    type="text"
                    required
                    value={assignModal.title}
                    onChange={(e) => setAssignModal((p) => ({ ...p, title: e.target.value }))}
                    className="w-full min-h-[42px] px-3 py-2 rounded-xl border border-slate-300"
                  />
                </div>
                <div>
                  <label htmlFor="assign-week-label" className="block font-bold text-slate-800 mb-1">
                    Week Label
                  </label>
                  <input
                    id="assign-week-label"
                    type="text"
                    value={assignModal.weekLabel}
                    onChange={(e) => setAssignModal((p) => ({ ...p, weekLabel: e.target.value }))}
                    placeholder="e.g. Week 1"
                    className="w-full min-h-[42px] px-3 py-2 rounded-xl border border-slate-300"
                  />
                </div>
              </div>

              <div>
                <label htmlFor="assign-instructions" className="block font-bold text-slate-800 mb-1">
                  Parent Activity Instructions
                </label>
                <textarea
                  id="assign-instructions"
                  rows={3}
                  value={assignModal.instructions}
                  onChange={(e) => setAssignModal((p) => ({ ...p, instructions: e.target.value }))}
                  placeholder="Describe what the parent and child will do together and what photo or video to upload."
                  className="w-full px-3 py-2 rounded-xl border border-slate-300"
                />
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                <div>
                  <label htmlFor="assign-due-date" className="block font-bold text-slate-800 mb-1">
                    Due Date (Optional)
                  </label>
                  <input
                    id="assign-due-date"
                    type="date"
                    value={assignModal.dueAt}
                    onChange={(e) => setAssignModal((p) => ({ ...p, dueAt: e.target.value }))}
                    className="w-full min-h-[42px] px-3 py-2 rounded-xl border border-slate-300"
                  />
                </div>
                <div>
                  <label htmlFor="assign-material-link" className="block font-bold text-slate-800 mb-1">
                    Attach Approved Lesson (Optional)
                  </label>
                  <select
                    id="assign-material-link"
                    value={assignModal.materialId}
                    onChange={(e) => setAssignModal((p) => ({ ...p, materialId: e.target.value }))}
                    className="w-full min-h-[42px] px-3 py-2 rounded-xl border border-slate-300 bg-white"
                  >
                    <option value="">None</option>
                    {approvedMaterials.map((m) => (
                      <option key={m.id} value={m.id}>
                        {m.title}
                      </option>
                    ))}
                  </select>
                </div>
              </div>

              {assignModal.error && (
                <div role="alert" className="p-2.5 rounded-xl bg-rose-50 border border-rose-200 text-rose-700 font-semibold">
                  {assignModal.error}
                </div>
              )}

              <div className="flex justify-end gap-2 pt-2">
                <button
                  type="button"
                  onClick={() => setAssignModal(null)}
                  className="min-h-[42px] px-4 py-2 rounded-xl bg-slate-100 text-slate-700 font-bold border-none cursor-pointer"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={assignModal.saving}
                  className="min-h-[42px] px-5 py-2 rounded-xl bg-[#1E3F2B] text-white font-bold border-none cursor-pointer disabled:opacity-50"
                >
                  {assignModal.saving ? 'Publishing...' : 'Publish Topic to Class'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
}
