import { useState, useEffect, useCallback } from 'react';
import {
  fetchTopicsWithSkills,
  createTopicWithDetails,
  updateTopicDetails,
  addTopicSkill,
  updateTopicSkill,
  reorderTopicSkills,
  removeOrArchiveTopicSkill,
} from '../../lib/progressFlowService.js';
import { preK1Curriculum, preK2Curriculum } from '../../lib/curriculumData.js';
import { feedback, Loader } from '../ui/index.js';

export default function CurriculumTopicsSkillsModal({ guide, onClose, onChanged }) {
  const [topics, setTopics] = useState([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [selectedQuarter, setSelectedQuarter] = useState(1);
  const [seeding, setSeeding] = useState(false);

  // Add new topic form state
  const [newTopicOpen, setNewTopicOpen] = useState(false);
  const [newTopicForm, setNewTopicForm] = useState({
    quarter: 1,
    theme: '',
    weekLabel: '',
    title: '',
    suggestedActivities: '',
    saving: false,
  });

  // Edit existing topic inline state
  const [editingTopic, setEditingTopic] = useState(null);

  // Per-topic new skill drafts: { [topicId]: { title, eccdReference, saving } }
  const [newSkillDrafts, setNewSkillDrafts] = useState({});
  // Editing existing skill: { id, topicId, title, eccdReference, saving }
  const [editingSkill, setEditingSkill] = useState(null);
  const [busySkillId, setBusySkillId] = useState(null);

  const loadTopics = useCallback(async () => {
    if (!guide?.id) return;
    setLoading(true);
    setError('');
    try {
      const list = await fetchTopicsWithSkills(guide.id);
      setTopics(list);
    } catch (err) {
      setError(err.message || 'Could not load topics and skills.');
    } finally {
      setLoading(false);
    }
  }, [guide?.id]);

  useEffect(() => {
    loadTopics();
  }, [loadTopics]);

  useEffect(() => {
    const onKey = (e) => {
      if (e.key === 'Escape') onClose?.();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onClose]);

  const handleSeedFromTemplate = async (quarterNum = null) => {
    if (!guide?.id || seeding) return;
    const isPreK2 = String(guide.level || '').toLowerCase().includes('2');
    const source = isPreK2 ? preK2Curriculum : preK1Curriculum;
    const quartersToSeed = quarterNum
      ? source.filter((q) => Number(q.quarterNumber) === Number(quarterNum))
      : source;

    const existingKeys = new Set(
      topics.map((t) => `${Number(t.quarter)}::${String(t.title || '').trim().toLowerCase()}`)
    );

    const toCreate = [];
    let orderCursor = topics.length;
    quartersToSeed.forEach((q) => {
      (q.weeks || []).forEach((w) => {
        const key = `${Number(q.quarterNumber)}::${String(w.subTheme || '').trim().toLowerCase()}`;
        if (!existingKeys.has(key) && w.subTheme) {
          existingKeys.add(key);
          toCreate.push({
            curriculumId: guide.id,
            title: w.subTheme,
            quarter: q.quarterNumber,
            theme: q.theme || q.suggestedContent || '',
            weekLabel: w.week || '',
            suggestedActivities: w.suggestedActivities || '',
            sortOrder: orderCursor++,
          });
        }
      });
    });

    if (toCreate.length === 0) {
      feedback.info(quarterNum ? `Quarter ${quarterNum} topics are already present.` : 'All template topics are already in this guide.');
      return;
    }

    setSeeding(true);
    setError('');
    try {
      for (const item of toCreate) {
        await createTopicWithDetails(item);
      }
      await loadTopics();
      onChanged?.();
      feedback.success(`Added ${toCreate.length} topic${toCreate.length === 1 ? '' : 's'} from ${isPreK2 ? 'Pre-K2' : 'Pre-K1'} guide template.`);
    } catch (err) {
      setError(err.message || 'Could not seed curriculum topics.');
    } finally {
      setSeeding(false);
    }
  };

  const handleCreateTopic = async (e) => {
    e.preventDefault();
    if (!newTopicForm.title.trim()) {
      setError('Topic title is required.');
      return;
    }
    setNewTopicForm((p) => ({ ...p, saving: true }));
    setError('');
    try {
      await createTopicWithDetails({
        curriculumId: guide.id,
        title: newTopicForm.title,
        quarter: newTopicForm.quarter,
        theme: newTopicForm.theme,
        weekLabel: newTopicForm.weekLabel,
        suggestedActivities: newTopicForm.suggestedActivities,
        sortOrder: topics.filter((t) => Number(t.quarter) === Number(newTopicForm.quarter)).length,
      });
      setSelectedQuarter(Number(newTopicForm.quarter) || 1);
      setNewTopicForm({
        quarter: Number(newTopicForm.quarter) || 1,
        theme: '',
        weekLabel: '',
        title: '',
        suggestedActivities: '',
        saving: false,
      });
      setNewTopicOpen(false);
      await loadTopics();
      onChanged?.();
      feedback.success('Topic added to curriculum guide.');
    } catch (err) {
      setError(err.message || 'Could not add topic.');
      setNewTopicForm((p) => ({ ...p, saving: false }));
    }
  };

  const handleSaveTopicEdit = async (e) => {
    e.preventDefault();
    if (!editingTopic?.title?.trim()) {
      setError('Topic title is required.');
      return;
    }
    setEditingTopic((p) => ({ ...p, saving: true }));
    setError('');
    try {
      await updateTopicDetails(editingTopic.id, {
        title: editingTopic.title,
        quarter: editingTopic.quarter,
        theme: editingTopic.theme,
        weekLabel: editingTopic.weekLabel,
        suggestedActivities: editingTopic.suggestedActivities,
      });
      setEditingTopic(null);
      await loadTopics();
      onChanged?.();
      feedback.success('Topic details saved.');
    } catch (err) {
      setError(err.message || 'Could not update topic.');
      setEditingTopic((p) => ({ ...p, saving: false }));
    }
  };

  const handleAddSkill = async (topic) => {
    const draft = newSkillDrafts[topic.id] || { title: '', eccdReference: '' };
    if (!String(draft.title || '').trim()) {
      setError('Please enter a skill description before adding.');
      return;
    }
    setNewSkillDrafts((p) => ({ ...p, [topic.id]: { ...draft, saving: true } }));
    setError('');
    try {
      await addTopicSkill({
        topicId: topic.id,
        title: draft.title,
        eccdReference: draft.eccdReference,
        sortOrder: (topic.skills || []).length,
      });
      setNewSkillDrafts((p) => ({ ...p, [topic.id]: { title: '', eccdReference: '', saving: false } }));
      await loadTopics();
      onChanged?.();
      feedback.success('Skill added.');
    } catch (err) {
      setError(err.message || 'Could not add skill.');
      setNewSkillDrafts((p) => ({ ...p, [topic.id]: { ...draft, saving: false } }));
    }
  };

  const handleSaveSkillEdit = async (e) => {
    e.preventDefault();
    if (!editingSkill?.title?.trim()) {
      setError('Skill description cannot be empty.');
      return;
    }
    setEditingSkill((p) => ({ ...p, saving: true }));
    setError('');
    try {
      await updateTopicSkill(editingSkill.id, {
        title: editingSkill.title,
        eccdReference: editingSkill.eccdReference,
      });
      setEditingSkill(null);
      await loadTopics();
      feedback.success('Skill updated.');
    } catch (err) {
      setError(err.message || 'Could not update skill.');
      setEditingSkill((p) => ({ ...p, saving: false }));
    }
  };

  const handleMoveSkill = async (topic, index, delta) => {
    const list = [...(topic.skills || [])];
    const targetIdx = index + delta;
    if (targetIdx < 0 || targetIdx >= list.length) return;
    const [moved] = list.splice(index, 1);
    list.splice(targetIdx, 0, moved);
    setBusySkillId(moved.id);
    setError('');
    try {
      await reorderTopicSkills(list.map((s) => s.id));
      await loadTopics();
    } catch (err) {
      setError(err.message || 'Could not reorder skills.');
    } finally {
      setBusySkillId(null);
    }
  };

  const handleRemoveSkill = async (skill) => {
    setBusySkillId(skill.id);
    setError('');
    try {
      const outcome = await removeOrArchiveTopicSkill(skill.id);
      await loadTopics();
      onChanged?.();
      feedback.success(
        outcome === 'archived'
          ? 'Skill archived (existing child ratings are preserved safely).'
          : 'Skill removed from topic.'
      );
    } catch (err) {
      setError(err.message || 'Could not remove skill.');
    } finally {
      setBusySkillId(null);
    }
  };

  const quarterTopics = topics.filter((t) => Number(t.quarter || 1) === Number(selectedQuarter));

  return (
    <div
      className="fixed inset-0 bg-black/50 z-50 flex items-center justify-center p-3 sm:p-5"
      role="dialog"
      aria-modal="true"
      aria-labelledby="topics-skills-modal-title"
    >
      <div className="bg-white rounded-2xl max-w-4xl w-full max-h-[90vh] flex flex-col shadow-xl overflow-hidden border border-[#E5DCC9]">
        {/* Header */}
        <div className="px-5 py-4 border-b border-slate-200 bg-[#FAF5EC] flex flex-wrap items-start justify-between gap-3">
          <div className="min-w-0">
            <h2 id="topics-skills-modal-title" className="font-baloo text-lg font-extrabold text-[#1E3F2B] m-0">
              Topics &amp; ECCD Skills — {guide.title}
            </h2>
            <p className="text-xs text-slate-600 m-0 mt-0.5">
              {guide.level} • SY {guide.school_year} • Manage Quarter → Theme → Week → Topic and observable skills teachers will rate.
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="min-h-[44px] min-w-[44px] px-3 py-2 rounded-xl bg-white border border-slate-300 text-slate-700 font-bold text-xs cursor-pointer hover:bg-slate-50"
          >
            Close
          </button>
        </div>

        {/* Quarter tabs & actions */}
        <div className="px-5 py-3 border-b border-slate-200 flex flex-wrap items-center justify-between gap-2 bg-white">
          <div className="flex flex-wrap items-center gap-1.5" role="tablist" aria-label="Curriculum Quarters">
            {[1, 2, 3, 4].map((q) => {
              const count = topics.filter((t) => Number(t.quarter || 1) === q).length;
              const active = Number(selectedQuarter) === q;
              return (
                <button
                  key={q}
                  type="button"
                  role="tab"
                  aria-selected={active}
                  onClick={() => setSelectedQuarter(q)}
                  className={`min-h-[40px] px-3.5 py-1.5 rounded-xl text-xs font-extrabold border cursor-pointer transition-colors ${
                    active
                      ? 'bg-[#1E3F2B] text-white border-[#1E3F2B]'
                      : 'bg-slate-50 text-slate-700 border-slate-200 hover:bg-slate-100'
                  }`}
                >
                  Quarter {q} ({count})
                </button>
              );
            })}
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              disabled={seeding}
              onClick={() => handleSeedFromTemplate(selectedQuarter)}
              className="min-h-[40px] px-3 py-1.5 rounded-xl bg-amber-50 border border-amber-300 text-amber-950 font-bold text-xs cursor-pointer hover:bg-amber-100 disabled:opacity-60"
            >
              {seeding ? 'Importing...' : `Import Q${selectedQuarter} Topics`}
            </button>
            <button
              type="button"
              onClick={() => {
                setNewTopicForm((p) => ({ ...p, quarter: selectedQuarter }));
                setNewTopicOpen((v) => !v);
              }}
              className="min-h-[40px] px-3.5 py-1.5 rounded-xl bg-brand-forest text-white font-bold text-xs border-none cursor-pointer"
            >
              {newTopicOpen ? 'Cancel New Topic' : '+ Add Topic'}
            </button>
          </div>
        </div>

        {/* Scrollable body */}
        <div className="p-5 overflow-y-auto space-y-4 flex-1 text-xs">
          {error && (
            <div role="alert" className="p-3 rounded-xl bg-rose-50 border border-rose-200 text-rose-800 font-semibold">
              {error}
            </div>
          )}

          {newTopicOpen && (
            <form onSubmit={handleCreateTopic} className="p-4 rounded-xl border border-emerald-300 bg-emerald-50/40 space-y-3">
              <h3 className="font-bold text-sm text-[#1E3F2B] m-0">Add New Curriculum Topic</h3>
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5">
                <div>
                  <label htmlFor="new-topic-quarter" className="block font-bold mb-1">Quarter</label>
                  <select
                    id="new-topic-quarter"
                    value={newTopicForm.quarter}
                    onChange={(e) => setNewTopicForm((p) => ({ ...p, quarter: Number(e.target.value) }))}
                    className="w-full min-h-[40px] px-3 py-1.5 rounded-xl border border-slate-300 bg-white"
                  >
                    {[1, 2, 3, 4].map((q) => (
                      <option key={q} value={q}>Quarter {q}</option>
                    ))}
                  </select>
                </div>
                <div>
                  <label htmlFor="new-topic-week" className="block font-bold mb-1">Week Label</label>
                  <input
                    id="new-topic-week"
                    type="text"
                    value={newTopicForm.weekLabel}
                    onChange={(e) => setNewTopicForm((p) => ({ ...p, weekLabel: e.target.value }))}
                    placeholder="e.g. Week 1"
                    className="w-full min-h-[40px] px-3 py-1.5 rounded-xl border border-slate-300 bg-white"
                  />
                </div>
                <div>
                  <label htmlFor="new-topic-theme" className="block font-bold mb-1">Theme</label>
                  <input
                    id="new-topic-theme"
                    type="text"
                    value={newTopicForm.theme}
                    onChange={(e) => setNewTopicForm((p) => ({ ...p, theme: e.target.value }))}
                    placeholder="e.g. TELL ME ABOUT YOURSELF"
                    className="w-full min-h-[40px] px-3 py-1.5 rounded-xl border border-slate-300 bg-white"
                  />
                </div>
              </div>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                <div>
                  <label htmlFor="new-topic-title" className="block font-bold mb-1">Topic Title *</label>
                  <input
                    id="new-topic-title"
                    type="text"
                    required
                    value={newTopicForm.title}
                    onChange={(e) => setNewTopicForm((p) => ({ ...p, title: e.target.value }))}
                    placeholder="e.g. I HAVE A NAME"
                    className="w-full min-h-[40px] px-3 py-1.5 rounded-xl border border-slate-300 bg-white"
                  />
                </div>
                <div>
                  <label htmlFor="new-topic-activities" className="block font-bold mb-1">Suggested Activities</label>
                  <input
                    id="new-topic-activities"
                    type="text"
                    value={newTopicForm.suggestedActivities}
                    onChange={(e) => setNewTopicForm((p) => ({ ...p, suggestedActivities: e.target.value }))}
                    placeholder="e.g. Name tags, Name chanting song, Hello circle"
                    className="w-full min-h-[40px] px-3 py-1.5 rounded-xl border border-slate-300 bg-white"
                  />
                </div>
              </div>
              <div className="flex justify-end gap-2">
                <button
                  type="submit"
                  disabled={newTopicForm.saving}
                  className="min-h-[40px] px-4 py-2 rounded-xl bg-brand-forest text-white font-bold border-none cursor-pointer"
                >
                  {newTopicForm.saving ? 'Saving...' : 'Save Topic'}
                </button>
              </div>
            </form>
          )}

          {loading ? (
            <Loader label="Loading topics and skills..." />
          ) : quarterTopics.length === 0 ? (
            <div className="p-6 rounded-xl border border-dashed border-slate-300 bg-slate-50 text-center space-y-2">
              <p className="font-bold text-slate-700 m-0">No topics saved for Quarter {selectedQuarter} yet.</p>
              <p className="text-slate-500 m-0">
                Click <strong>Import Q{selectedQuarter} Topics</strong> to load official ECCD weeks for {guide.level}, or click <strong>+ Add Topic</strong> to create one.
              </p>
            </div>
          ) : (
            <div className="space-y-3">
              {quarterTopics.map((topic) => {
                const draft = newSkillDrafts[topic.id] || { title: '', eccdReference: '', saving: false };
                const isEditingThisTopic = editingTopic?.id === topic.id;
                return (
                  <div key={topic.id} className="rounded-xl border border-[#E5DCC9] bg-[#FFFDF8] p-4 space-y-3">
                    {isEditingThisTopic ? (
                      <form onSubmit={handleSaveTopicEdit} className="space-y-2.5 bg-white p-3 rounded-xl border border-slate-200">
                        <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
                          <div>
                            <label htmlFor={`edit-q-${topic.id}`} className="block font-bold mb-1">Quarter</label>
                            <select
                              id={`edit-q-${topic.id}`}
                              value={editingTopic.quarter}
                              onChange={(e) => setEditingTopic((p) => ({ ...p, quarter: Number(e.target.value) }))}
                              className="w-full min-h-[38px] px-2.5 rounded-lg border border-slate-300"
                            >
                              {[1, 2, 3, 4].map((q) => (
                                <option key={q} value={q}>Quarter {q}</option>
                              ))}
                            </select>
                          </div>
                          <div>
                            <label htmlFor={`edit-wk-${topic.id}`} className="block font-bold mb-1">Week Label</label>
                            <input
                              id={`edit-wk-${topic.id}`}
                              type="text"
                              value={editingTopic.weekLabel}
                              onChange={(e) => setEditingTopic((p) => ({ ...p, weekLabel: e.target.value }))}
                              className="w-full min-h-[38px] px-2.5 rounded-lg border border-slate-300"
                            />
                          </div>
                          <div>
                            <label htmlFor={`edit-th-${topic.id}`} className="block font-bold mb-1">Theme</label>
                            <input
                              id={`edit-th-${topic.id}`}
                              type="text"
                              value={editingTopic.theme}
                              onChange={(e) => setEditingTopic((p) => ({ ...p, theme: e.target.value }))}
                              className="w-full min-h-[38px] px-2.5 rounded-lg border border-slate-300"
                            />
                          </div>
                        </div>
                        <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                          <div>
                            <label htmlFor={`edit-ti-${topic.id}`} className="block font-bold mb-1">Topic Title *</label>
                            <input
                              id={`edit-ti-${topic.id}`}
                              type="text"
                              required
                              value={editingTopic.title}
                              onChange={(e) => setEditingTopic((p) => ({ ...p, title: e.target.value }))}
                              className="w-full min-h-[38px] px-2.5 rounded-lg border border-slate-300"
                            />
                          </div>
                          <div>
                            <label htmlFor={`edit-ac-${topic.id}`} className="block font-bold mb-1">Suggested Activities</label>
                            <input
                              id={`edit-ac-${topic.id}`}
                              type="text"
                              value={editingTopic.suggestedActivities}
                              onChange={(e) => setEditingTopic((p) => ({ ...p, suggestedActivities: e.target.value }))}
                              className="w-full min-h-[38px] px-2.5 rounded-lg border border-slate-300"
                            />
                          </div>
                        </div>
                        <div className="flex justify-end gap-2">
                          <button
                            type="button"
                            onClick={() => setEditingTopic(null)}
                            className="min-h-[36px] px-3 py-1 rounded-lg bg-white border border-slate-300 font-semibold cursor-pointer"
                          >
                            Cancel
                          </button>
                          <button
                            type="submit"
                            disabled={editingTopic.saving}
                            className="min-h-[36px] px-3 py-1 rounded-lg bg-brand-forest text-white font-bold border-none cursor-pointer"
                          >
                            {editingTopic.saving ? 'Saving...' : 'Save Topic'}
                          </button>
                        </div>
                      </form>
                    ) : (
                      <div className="flex flex-wrap items-start justify-between gap-2">
                        <div>
                          <div className="flex flex-wrap items-center gap-1.5">
                            {topic.week_label && (
                              <span className="px-2 py-0.5 rounded-full bg-[#EFE7D6] text-[#1E3F2B] font-extrabold text-[11px]">
                                {topic.week_label}
                              </span>
                            )}
                            {topic.theme && (
                              <span className="text-[11px] font-bold text-slate-500 uppercase">
                                {topic.theme}
                              </span>
                            )}
                          </div>
                          <h3 className="font-bold text-sm text-slate-900 m-0 mt-1">{topic.title}</h3>
                          {topic.suggested_activities && (
                            <p className="text-[11px] text-slate-600 m-0 mt-0.5">
                              Suggested activities: {topic.suggested_activities}
                            </p>
                          )}
                        </div>
                        <button
                          type="button"
                          onClick={() =>
                            setEditingTopic({
                              id: topic.id,
                              quarter: topic.quarter || 1,
                              theme: topic.theme || '',
                              weekLabel: topic.week_label || '',
                              title: topic.title || '',
                              suggestedActivities: topic.suggested_activities || '',
                              saving: false,
                            })
                          }
                          className="min-h-[36px] px-3 py-1 rounded-lg bg-white border border-slate-300 text-slate-700 font-bold cursor-pointer hover:bg-slate-50"
                        >
                          Edit Topic
                        </button>
                      </div>
                    )}

                    {/* Skills list */}
                    <div className="pt-2 border-t border-[#ECE2CE] space-y-2">
                      <div className="font-extrabold text-[11px] uppercase tracking-wide text-slate-600">
                        Observable Skills ({(topic.skills || []).length})
                      </div>

                      {(topic.skills || []).length === 0 ? (
                        <p className="text-[11px] text-amber-800 bg-amber-50 border border-amber-200 rounded-lg px-2.5 py-2 m-0">
                          No skills defined yet. Add at least 1 skill below so teachers can rate this topic.
                        </p>
                      ) : (
                        <ul className="space-y-1.5 list-none p-0 m-0">
                          {(topic.skills || []).map((sk, idx) => {
                            const isEdSkill = editingSkill?.id === sk.id;
                            return (
                              <li
                                key={sk.id}
                                className="p-2.5 rounded-xl bg-white border border-slate-200 flex flex-wrap items-center justify-between gap-2"
                              >
                                {isEdSkill ? (
                                  <form onSubmit={handleSaveSkillEdit} className="w-full flex flex-wrap items-center gap-2">
                                    <input
                                      type="text"
                                      required
                                      aria-label="Edit skill title"
                                      value={editingSkill.title}
                                      onChange={(e) => setEditingSkill((p) => ({ ...p, title: e.target.value }))}
                                      className="flex-1 min-w-[180px] min-h-[36px] px-2.5 rounded-lg border border-slate-300"
                                    />
                                    <input
                                      type="text"
                                      aria-label="Edit DepEd ECCD reference"
                                      value={editingSkill.eccdReference}
                                      onChange={(e) => setEditingSkill((p) => ({ ...p, eccdReference: e.target.value }))}
                                      placeholder="ECCD reference (optional)"
                                      className="w-48 min-h-[36px] px-2.5 rounded-lg border border-slate-300"
                                    />
                                    <button
                                      type="submit"
                                      disabled={editingSkill.saving}
                                      className="min-h-[36px] px-3 rounded-lg bg-brand-forest text-white font-bold border-none cursor-pointer"
                                    >
                                      Save
                                    </button>
                                    <button
                                      type="button"
                                      onClick={() => setEditingSkill(null)}
                                      className="min-h-[36px] px-2.5 rounded-lg bg-white border border-slate-300 font-semibold cursor-pointer"
                                    >
                                      Cancel
                                    </button>
                                  </form>
                                ) : (
                                  <>
                                    <div className="min-w-0 flex-1">
                                      <span className="font-bold text-slate-900">{idx + 1}. {sk.title}</span>
                                      {sk.eccd_reference && (
                                        <span className="ml-2 inline-block px-2 py-0.5 rounded-md bg-slate-100 text-slate-600 text-[10px] font-semibold">
                                          {sk.eccd_reference}
                                        </span>
                                      )}
                                    </div>
                                    <div className="flex items-center gap-1 shrink-0">
                                      <button
                                        type="button"
                                        disabled={idx === 0 || busySkillId === sk.id}
                                        onClick={() => handleMoveSkill(topic, idx, -1)}
                                        aria-label={`Move skill ${sk.title} up`}
                                        className="min-h-[34px] min-w-[34px] px-2 rounded-lg bg-slate-50 border border-slate-200 font-bold cursor-pointer disabled:opacity-40"
                                      >
                                        ↑
                                      </button>
                                      <button
                                        type="button"
                                        disabled={idx === topic.skills.length - 1 || busySkillId === sk.id}
                                        onClick={() => handleMoveSkill(topic, idx, 1)}
                                        aria-label={`Move skill ${sk.title} down`}
                                        className="min-h-[34px] min-w-[34px] px-2 rounded-lg bg-slate-50 border border-slate-200 font-bold cursor-pointer disabled:opacity-40"
                                      >
                                        ↓
                                      </button>
                                      <button
                                        type="button"
                                        onClick={() =>
                                          setEditingSkill({
                                            id: sk.id,
                                            topicId: topic.id,
                                            title: sk.title,
                                            eccdReference: sk.eccd_reference || '',
                                            saving: false,
                                          })
                                        }
                                        className="min-h-[34px] px-2.5 rounded-lg bg-white border border-slate-200 font-semibold cursor-pointer"
                                      >
                                        Edit
                                      </button>
                                      <button
                                        type="button"
                                        disabled={busySkillId === sk.id}
                                        onClick={() => handleRemoveSkill(sk)}
                                        className="min-h-[34px] px-2.5 rounded-lg bg-rose-50 border border-rose-200 text-rose-700 font-semibold cursor-pointer disabled:opacity-40"
                                      >
                                        {busySkillId === sk.id ? '...' : 'Remove'}
                                      </button>
                                    </div>
                                  </>
                                )}
                              </li>
                            );
                          })}
                        </ul>
                      )}

                      {/* Inline add skill row */}
                      <div className="flex flex-wrap items-end gap-2 pt-1">
                        <div className="flex-1 min-w-[200px]">
                          <label htmlFor={`add-skill-title-${topic.id}`} className="block text-[11px] font-bold text-slate-600 mb-0.5">
                            Add Skill to &ldquo;{topic.title}&rdquo;
                          </label>
                          <input
                            id={`add-skill-title-${topic.id}`}
                            type="text"
                            value={draft.title}
                            onChange={(e) =>
                              setNewSkillDrafts((p) => ({ ...p, [topic.id]: { ...draft, title: e.target.value } }))
                            }
                            placeholder='e.g. Knows his own name'
                            className="w-full min-h-[38px] px-3 py-1.5 rounded-xl border border-slate-300 bg-white"
                          />
                        </div>
                        <div className="w-full sm:w-52">
                          <label htmlFor={`add-skill-ref-${topic.id}`} className="block text-[11px] font-bold text-slate-600 mb-0.5">
                            DepEd ECCD Reference (Optional)
                          </label>
                          <input
                            id={`add-skill-ref-${topic.id}`}
                            type="text"
                            value={draft.eccdReference}
                            onChange={(e) =>
                              setNewSkillDrafts((p) => ({ ...p, [topic.id]: { ...draft, eccdReference: e.target.value } }))
                            }
                            placeholder="e.g. ECCD Self-Help / Lang"
                            className="w-full min-h-[38px] px-3 py-1.5 rounded-xl border border-slate-300 bg-white"
                          />
                        </div>
                        <button
                          type="button"
                          disabled={draft.saving}
                          onClick={() => handleAddSkill(topic)}
                          className="min-h-[38px] px-3.5 py-1.5 rounded-xl bg-[#1E3F2B] text-white font-bold border-none cursor-pointer disabled:opacity-60"
                        >
                          {draft.saving ? 'Adding...' : '+ Add Skill'}
                        </button>
                      </div>
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
